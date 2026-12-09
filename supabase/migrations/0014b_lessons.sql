-- Пробные уроки: расписание преподавателей, запись, карточка урока

insert into public.settings (key, value) values
  ('lesson_start_hour', '10'),
  ('lesson_end_hour', '20'),
  ('lesson_slot_minutes', '30'),
  ('lesson_minutes', '30')
on conflict (key) do nothing;

-- какие языки ведёт преподаватель: 'en', 'zh'; пусто = любой
alter table public.users add column if not exists teach_langs text[] not null default '{}';

-- ===== Закрытия окошек преподавателей =====
create table public.lesson_blocks (
  id          uuid primary key default gen_random_uuid(),
  teacher_id  uuid references public.users(id) on delete cascade, -- null = все преподаватели
  kind        text not null check (kind in ('once', 'recurring')),
  starts_at   timestamptz,
  ends_at     timestamptz,
  weekdays    smallint[],
  start_time  time,
  end_time    time,
  valid_from  date,
  valid_until date,
  reason      public.block_reason not null,
  comment     text,
  created_by  uuid references public.users(id),
  created_at  timestamptz not null default now(),
  constraint lesson_blocks_shape check (
    (kind = 'once' and starts_at is not null and ends_at > starts_at)
    or (kind = 'recurring' and coalesce(array_length(weekdays, 1), 0) > 0
        and end_time > start_time and valid_from is not null)
  ),
  constraint lesson_blocks_other_comment check (reason <> 'other' or coalesce(trim(comment), '') <> '')
);
create index lesson_blocks_teacher_idx on public.lesson_blocks (teacher_id);
create index lesson_blocks_once_idx on public.lesson_blocks (starts_at, ends_at) where kind = 'once';

create or replace function public.lesson_block_covers(b public.lesson_blocks, s timestamptz, e timestamptz)
returns boolean
language plpgsql stable set search_path = public as $$
declare
  ls timestamp := s at time zone 'Asia/Almaty';
  le timestamp := e at time zone 'Asia/Almaty';
  le_time time;
begin
  if b.kind = 'once' then
    return b.starts_at < e and b.ends_at > s;
  end if;
  if not (extract(isodow from ls)::smallint = any(b.weekdays)) then return false; end if;
  if ls::date < b.valid_from then return false; end if;
  if b.valid_until is not null and ls::date > b.valid_until then return false; end if;
  le_time := case when le::date > ls::date then time '24:00' else le::time end;
  return b.start_time < le_time and b.end_time > ls::time;
end $$;

-- своё расписание меняет преподаватель; любое — РОП и админ
create or replace function public.can_manage_lessons(p_teacher uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_role('admin') or public.has_role('rop')
      or (p_teacher is not null and p_teacher = (public.current_app_user()).id and public.has_role('teacher'))
$$;

alter table public.lesson_blocks enable row level security;
create policy lesson_blocks_select on public.lesson_blocks for select using ((select public.me_id()) is not null);
create policy lesson_blocks_insert on public.lesson_blocks for insert with check (public.can_manage_lessons(teacher_id));
create policy lesson_blocks_delete on public.lesson_blocks for delete using (public.can_manage_lessons(teacher_id));

-- ===== Пробные уроки =====
create table public.lessons (
  id            uuid primary key default gen_random_uuid(),
  teacher_id    uuid not null references public.users(id),
  booked_by     uuid not null references public.users(id),
  starts_at     timestamptz not null,
  ends_at       timestamptz not null,
  student_name  text not null,
  parent_phone  text not null,
  student_grade text not null,
  language      text not null check (language in ('en', 'zh')),
  english_level text not null check (english_level in ('A1', 'A2', 'B1', 'B2', 'C1', 'C2')),
  comment       text,
  status        text not null default 'scheduled' check (status in ('scheduled', 'done', 'no_show', 'cancelled')),
  result_note   text,
  status_at     timestamptz,
  status_by     uuid references public.users(id),
  deal_id       uuid references public.crm_deals(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint lessons_time check (ends_at > starts_at),
  constraint lessons_no_overlap exclude using gist (
    teacher_id with =, tstzrange(starts_at, ends_at) with &&
  ) where (status <> 'cancelled')
);
create index lessons_starts_idx on public.lessons (starts_at);
create index lessons_teacher_idx on public.lessons (teacher_id, starts_at);
create index lessons_booker_idx on public.lessons (booked_by, starts_at);
create trigger lessons_updated_at before update on public.lessons
  for each row execute function public.set_updated_at();

alter table public.lessons enable row level security;
-- РОП и админ видят все уроки; преподаватель — свои; записавший — свои записи
create policy lessons_select on public.lessons for select using (
  (select public.is_manager())
  or teacher_id = (select public.me_id())
  or booked_by = (select public.me_id())
);

-- закрытие не должно накрывать уже назначенный урок
create or replace function public.lesson_blocks_before() returns trigger
language plpgsql security definer set search_path = public as $$
declare l record;
begin
  new.created_by := public.me_id();
  select x.student_name, x.starts_at into l
  from public.lessons x
  where x.status = 'scheduled' and x.ends_at > now()
    and (new.teacher_id is null or x.teacher_id = new.teacher_id)
    and public.lesson_block_covers(new, x.starts_at, x.ends_at)
  order by x.starts_at limit 1;
  if found then
    raise exception 'LESSON_CONFLICT:%|%', l.student_name, to_char(l.starts_at at time zone 'Asia/Almaty', 'DD.MM HH24:MI');
  end if;
  return new;
end $$;
create trigger lesson_blocks_before before insert on public.lesson_blocks
  for each row execute function public.lesson_blocks_before();

-- ===== Сетка: каждое окошко × каждый активный преподаватель =====
create or replace function public.lesson_availability()
returns table (
  slot_start       timestamptz,
  slot_end         timestamptz,
  teacher_id       uuid,
  teacher_name     text,
  block_id         uuid,
  block_kind       text,
  block_teacher_id uuid,
  reason           public.block_reason,
  comment          text,
  lesson_id        uuid,
  lesson_booker_id uuid,
  lesson_booker    text,
  can_book         boolean
)
language sql stable security definer set search_path = public as $$
  with cfg as (
    select coalesce(public.setting_int('lesson_start_hour'), 10) as sh,
           coalesce(public.setting_int('lesson_end_hour'), 20)   as eh,
           coalesce(public.setting_int('lesson_slot_minutes'), 30) as sm,
           greatest(1, coalesce(public.setting_int('lesson_minutes'), 30) / coalesce(public.setting_int('lesson_slot_minutes'), 30)) as n,
           coalesce(public.setting_int('booking_horizon_days'), 7) as hd
  ),
  days as (
    select ((now() at time zone 'Asia/Almaty')::date + g) as d, cfg.*
    from cfg, generate_series(0, cfg.hd - 1) g
  ),
  slots as (
    select d, n,
           ((d + make_interval(mins => m)) at time zone 'Asia/Almaty')      as st,
           ((d + make_interval(mins => m + sm)) at time zone 'Asia/Almaty') as en
    from days, generate_series(sh * 60, eh * 60 - sm, sm) m
  ),
  teachers as (
    select u.id, u.name from public.users u
    where u.is_active and 'teacher' = any(u.roles) and (select public.me_id()) is not null
  ),
  active as (
    select x.id, x.teacher_id, x.booked_by, x.starts_at, x.ends_at, h.name as booker
    from public.lessons x join public.users h on h.id = x.booked_by
    where x.status <> 'cancelled' and x.ends_at > now() - interval '1 day'
  ),
  cells as (
    select sl.d, sl.n, sl.st, sl.en, t.id as tid, t.name as tname,
           b.id as bid, b.kind as bkind, b.teacher_id as bteacher, b.reason as breason, b.comment as bcomment,
           l.id as lid, l.booked_by as lby, l.booker as lbooker,
           (b.id is null and l.id is null) as free
    from slots sl
    cross join teachers t
    left join lateral (
      select * from public.lesson_blocks b
      where (b.teacher_id is null or b.teacher_id = t.id)
        and (b.kind = 'recurring' or (b.starts_at < sl.en and b.ends_at > sl.st))
        and public.lesson_block_covers(b, sl.st, sl.en)
      order by b.teacher_id nulls first, b.created_at limit 1
    ) b on true
    left join lateral (
      select * from active x where x.teacher_id = t.id and x.starts_at < sl.en and x.ends_at > sl.st limit 1
    ) l on true
  )
  select c.st, c.en, c.tid, c.tname, c.bid, c.bkind, c.bteacher, c.breason, c.bcomment, c.lid, c.lby, c.lbooker,
         (c.free
           and (c.n < 2 or coalesce(lead(c.free, 1) over w, false))
           and (c.n < 3 or coalesce(lead(c.free, 2) over w, false))
           and (c.n < 4 or coalesce(lead(c.free, 3) over w, false))
         ) as can_book
  from cells c
  window w as (partition by c.tid, c.d order by c.st)
  order by c.st, c.tname
$$;
revoke all on function public.lesson_availability() from public, anon;
grant execute on function public.lesson_availability() to authenticated;

-- ===== Запись на пробный урок: случайный свободный преподаватель нужного языка =====
create or replace function public.create_lesson(
  p_start timestamptz,
  p_student_name text,
  p_parent_phone text,
  p_grade text,
  p_language text,
  p_level text,
  p_comment text default null,
  p_teacher uuid default null,
  p_deal uuid default null
) returns public.lessons
language plpgsql security definer set search_path = public as $$
declare
  me uuid := public.me_id();
  dur int := coalesce(public.setting_int('lesson_minutes'), 30);
  v_teacher uuid;
  l public.lessons;
  i int;
begin
  if me is null or not (public.has_role('hunter') or public.has_role('closer') or public.has_role('rop') or public.has_role('admin')) then
    raise exception 'NO_RIGHTS';
  end if;
  if coalesce(trim(p_student_name), '') = '' or coalesce(trim(p_parent_phone), '') = '' or coalesce(trim(p_grade), '') = ''
     or p_language is null or p_level is null then
    raise exception 'FIELDS_REQUIRED';
  end if;
  if p_start + make_interval(mins => dur) <= now() then raise exception 'SLOT_PAST'; end if;
  if not exists (select 1 from public.lesson_availability() a where a.slot_start = p_start) then
    raise exception 'SLOT_INVALID';
  end if;

  for i in 1..10 loop
    select a.teacher_id into v_teacher
    from public.lesson_availability() a
    join public.users u on u.id = a.teacher_id
    where a.slot_start = p_start and a.can_book
      and (p_teacher is null or a.teacher_id = p_teacher)
      and (cardinality(u.teach_langs) = 0 or p_language = any(u.teach_langs))
    order by random() limit 1;
    if v_teacher is null then raise exception 'NO_FREE_TEACHER'; end if;

    begin
      insert into public.lessons
        (teacher_id, booked_by, starts_at, ends_at, student_name, parent_phone, student_grade, language, english_level, comment, deal_id)
      values
        (v_teacher, me, p_start, p_start + make_interval(mins => dur), trim(p_student_name), trim(p_parent_phone), trim(p_grade),
         p_language, p_level, nullif(trim(p_comment), ''), p_deal)
      returning * into l;
      return l;
    exception when exclusion_violation then
      v_teacher := null; -- окошко только что заняли — пробуем другого преподавателя
    end;
  end loop;
  raise exception 'NO_FREE_TEACHER';
end $$;
revoke all on function public.create_lesson(timestamptz, text, text, text, text, text, text, uuid, uuid) from public, anon;
grant execute on function public.create_lesson(timestamptz, text, text, text, text, text, text, uuid, uuid) to authenticated;

-- ===== Итог урока / отмена =====
create or replace function public.set_lesson_status(p_id uuid, p_status text, p_note text default null) returns public.lessons
language plpgsql security definer set search_path = public as $$
declare
  me uuid := public.me_id();
  mgr boolean := public.is_manager();
  l public.lessons;
begin
  select * into l from public.lessons where id = p_id for update;
  if not found or me is null then raise exception 'NO_RIGHTS'; end if;
  if p_status not in ('scheduled', 'done', 'no_show', 'cancelled') then raise exception 'BAD_STATUS'; end if;

  if p_status in ('done', 'no_show') then
    if not (mgr or l.teacher_id = me) then raise exception 'NO_RIGHTS'; end if;
    if l.status = 'cancelled' then raise exception 'LESSON_CANCELLED'; end if;
    if l.starts_at > now() then raise exception 'TOO_EARLY'; end if;
  elsif p_status = 'cancelled' then
    if not (mgr or l.teacher_id = me or l.booked_by = me) then raise exception 'NO_RIGHTS'; end if;
    if l.status <> 'scheduled' and not mgr then raise exception 'NO_RIGHTS'; end if;
  else
    -- вернуть в «Назначен» может только РОП или админ
    if not mgr then raise exception 'NO_RIGHTS'; end if;
  end if;

  update public.lessons
  set status = p_status, result_note = coalesce(nullif(trim(p_note), ''), result_note), status_at = now(), status_by = me
  where id = p_id
  returning * into l;
  return l;
exception when exclusion_violation then
  raise exception 'SLOT_TAKEN';
end $$;
revoke all on function public.set_lesson_status(uuid, text, text) from public, anon;
grant execute on function public.set_lesson_status(uuid, text, text) to authenticated;

-- ===== Закрытие окошек (права проверяет RLS) =====
create or replace function public.lesson_close_slots(
  p_teacher uuid, p_date date, p_start_minutes int[], p_reason public.block_reason, p_comment text default null
) returns int
language plpgsql set search_path = public as $$
declare
  sm int := coalesce(public.setting_int('lesson_slot_minutes'), 30);
  m int; run_start int := null; run_end int := null; n int := 0;
begin
  for m in select distinct x from unnest(p_start_minutes) x order by x loop
    if run_start is null then
      run_start := m; run_end := m + sm;
    elsif m = run_end then
      run_end := m + sm;
    else
      insert into public.lesson_blocks (teacher_id, kind, starts_at, ends_at, reason, comment)
      values (p_teacher, 'once', (p_date + make_interval(mins => run_start)) at time zone 'Asia/Almaty',
              (p_date + make_interval(mins => run_end)) at time zone 'Asia/Almaty', p_reason, nullif(trim(p_comment), ''));
      n := n + 1; run_start := m; run_end := m + sm;
    end if;
  end loop;
  if run_start is not null then
    insert into public.lesson_blocks (teacher_id, kind, starts_at, ends_at, reason, comment)
    values (p_teacher, 'once', (p_date + make_interval(mins => run_start)) at time zone 'Asia/Almaty',
            (p_date + make_interval(mins => run_end)) at time zone 'Asia/Almaty', p_reason, nullif(trim(p_comment), ''));
    n := n + 1;
  end if;
  return n;
end $$;

create or replace function public.lesson_close_range(
  p_teacher uuid, p_from date, p_to date, p_reason public.block_reason, p_comment text default null
) returns uuid
language plpgsql set search_path = public as $$
declare new_id uuid;
begin
  if p_to < p_from then raise exception 'Дата окончания раньше начала'; end if;
  insert into public.lesson_blocks (teacher_id, kind, starts_at, ends_at, reason, comment)
  values (p_teacher, 'once', p_from::timestamp at time zone 'Asia/Almaty',
          (p_to + 1)::timestamp at time zone 'Asia/Almaty', p_reason, nullif(trim(p_comment), ''))
  returning id into new_id;
  return new_id;
end $$;

create or replace function public.lesson_close_recurring(
  p_teacher uuid, p_weekdays smallint[], p_start time, p_end time, p_from date, p_until date,
  p_reason public.block_reason, p_comment text default null
) returns uuid
language plpgsql set search_path = public as $$
declare new_id uuid;
begin
  insert into public.lesson_blocks (teacher_id, kind, weekdays, start_time, end_time, valid_from, valid_until, reason, comment)
  values (p_teacher, 'recurring', p_weekdays, p_start, p_end, p_from, p_until, p_reason, nullif(trim(p_comment), ''))
  returning id into new_id;
  return new_id;
end $$;

notify pgrst, 'reload schema';
