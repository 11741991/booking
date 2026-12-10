-- Расписание занятий: справочник статусов, предметы, ученики, график работы преподавателей,
-- обычные занятия в той же таблице, что и пробные уроки (общая проверка пересечений), серии повторов

-- ===== Справочник статусов (подписи и цвета — в базе) =====
create table public.lesson_statuses (
  code   text primary key,
  label  text not null,
  bg     text not null,  -- фон карточки
  line   text not null,  -- полоса слева и иконка
  fg     text not null,  -- текст
  icon   text not null,  -- clock | check | cross | ban | star
  sort   int  not null default 0
);
insert into public.lesson_statuses (code, label, bg, line, fg, icon, sort) values
  ('scheduled', 'Запланировано', '#E5F1FB', '#0071C2', '#003B95', 'clock', 1),
  ('done',      'Пришёл',        '#E2F4E8', '#2B9A5A', '#14532D', 'check', 2),
  ('no_show',   'Не пришёл',     '#FCE6E6', '#D64545', '#7F1D1D', 'cross', 3),
  ('cancelled', 'Отменено',      '#EEF0F3', '#9AA3AE', '#5B6572', 'ban',   4),
  ('trial',     'Пробное',       '#FFF3CC', '#FEBB02', '#5C4300', 'star',  5);
alter table public.lesson_statuses enable row level security;
create policy lesson_statuses_select on public.lesson_statuses for select using ((select public.me_id()) is not null);
create policy lesson_statuses_update on public.lesson_statuses for update using ((select public.has_role('admin')));

-- ===== Предметы =====
create table public.subjects (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique,
  lang       text unique check (lang in ('en', 'zh')), -- связь с языком пробного урока
  is_active  boolean not null default true,
  sort       int not null default 100,
  created_at timestamptz not null default now()
);
insert into public.subjects (name, lang, sort) values
  ('Английский язык', 'en', 1),
  ('Китайский язык', 'zh', 2),
  ('Математика', null, 3),
  ('Физика', null, 4),
  ('Химия', null, 5);
alter table public.subjects enable row level security;
create policy subjects_select on public.subjects for select using ((select public.me_id()) is not null);
create policy subjects_insert on public.subjects for insert with check ((select public.is_manager()));
create policy subjects_update on public.subjects for update using ((select public.is_manager()));

-- ===== Ученики =====
create table public.students (
  id           uuid primary key default gen_random_uuid(),
  name         text not null check (trim(name) <> ''),
  phone        text,
  parent_phone text,
  comment      text,
  contact_id   uuid references public.crm_contacts(id) on delete set null,
  created_by   uuid references public.users(id),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index students_name_idx on public.students (lower(name));
create index students_phone_idx on public.students (phone);
create index students_parent_phone_idx on public.students (parent_phone);
create trigger students_updated_at before update on public.students
  for each row execute function public.set_updated_at();
alter table public.students enable row level security;
create policy students_select on public.students for select using ((select public.is_manager()) or (select public.has_role('teacher')));

-- ===== График работы преподавателя =====
-- нет строк — работает по общим часам из настроек каждый день; есть строки — только в указанные дни и часы
create table public.teacher_hours (
  teacher_id uuid not null references public.users(id) on delete cascade,
  weekday    smallint not null check (weekday between 1 and 7),
  start_time time not null,
  end_time   time not null,
  primary key (teacher_id, weekday),
  check (end_time > start_time)
);
alter table public.teacher_hours enable row level security;
create policy teacher_hours_select on public.teacher_hours for select using ((select public.me_id()) is not null);

-- ===== Серии повторов =====
create table public.lesson_series (
  id          uuid primary key default gen_random_uuid(),
  teacher_id  uuid not null references public.users(id),
  student_id  uuid references public.students(id) on delete set null,
  subject_id  uuid references public.subjects(id) on delete set null,
  weekday     smallint not null,
  start_time  time not null,
  minutes     int not null,
  valid_from  date not null,
  valid_until date not null,
  created_by  uuid references public.users(id),
  created_at  timestamptz not null default now()
);
alter table public.lesson_series enable row level security;
create policy lesson_series_select on public.lesson_series for select
  using ((select public.is_manager()) or teacher_id = (select public.me_id()));

-- ===== Занятия: расширяем таблицу уроков =====
alter table public.lessons
  add column kind       text not null default 'trial' check (kind in ('trial', 'regular')),
  add column student_id uuid references public.students(id) on delete set null,
  add column subject_id uuid references public.subjects(id) on delete set null,
  add column series_id  uuid references public.lesson_series(id) on delete set null,
  alter column parent_phone drop not null,
  alter column student_grade drop not null,
  alter column language drop not null,
  alter column english_level drop not null;
-- поля пробного урока по-прежнему обязательны, но только для пробных
alter table public.lessons add constraint lessons_trial_fields check (
  kind <> 'trial'
  or (parent_phone is not null and student_grade is not null and language is not null and english_level is not null)
);
create index lessons_series_idx on public.lessons (series_id) where series_id is not null;
create index lessons_student_idx on public.lessons (student_id) where student_id is not null;

-- предмет пробного урока — по его языку
update public.lessons l set subject_id = s.id from public.subjects s where l.subject_id is null and s.lang = l.language;
create or replace function public.lessons_fill_subject() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.subject_id is null and new.language is not null then
    select s.id into new.subject_id from public.subjects s where s.lang = new.language;
  end if;
  return new;
end $$;
create trigger lessons_fill_subject before insert on public.lessons
  for each row execute function public.lessons_fill_subject();

-- ===== Окошки для пробных уроков: учитываем личный график преподавателя =====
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
    select d, n, m, sm,
           ((d + make_interval(mins => m)) at time zone 'Asia/Almaty')      as st,
           ((d + make_interval(mins => m + sm)) at time zone 'Asia/Almaty') as en
    from days, generate_series(sh * 60, eh * 60 - sm, sm) m
  ),
  teachers as (
    select u.id, u.name,
           exists (select 1 from public.teacher_hours h where h.teacher_id = u.id) as own_hours
    from public.users u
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
           (b.id is null and l.id is null and (
              not t.own_hours
              or exists (
                select 1 from public.teacher_hours h
                where h.teacher_id = t.id and h.weekday = extract(isodow from sl.d)::smallint
                  and extract(epoch from h.start_time) / 60 <= sl.m
                  and extract(epoch from h.end_time) / 60 >= sl.m + sl.sm
              )
           )) as free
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

-- ===== Данные календаря за период =====
create or replace function public.class_calendar(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  me  uuid := public.me_id();
  mgr boolean := public.is_manager();
  s   timestamptz := p_from::timestamp at time zone 'Asia/Almaty';
  e   timestamptz := (p_to + 1)::timestamp at time zone 'Asia/Almaty';
begin
  if me is null or not (mgr or public.has_role('teacher')) then raise exception 'NO_RIGHTS'; end if;
  if p_to < p_from or p_to - p_from > 62 then raise exception 'BAD_RANGE'; end if;
  return jsonb_build_object(
    'lessons', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', l.id, 'kind', l.kind, 'status', l.status,
        'teacher_id', l.teacher_id, 'starts_at', l.starts_at, 'ends_at', l.ends_at,
        'student_id', l.student_id, 'student', coalesce(st.name, l.student_name),
        'phone', coalesce(st.phone, l.parent_phone, st.parent_phone),
        'parent_phone', coalesce(st.parent_phone, l.parent_phone),
        'subject_id', l.subject_id, 'comment', l.comment, 'series_id', l.series_id
      ) order by l.starts_at)
      from public.lessons l
      left join public.students st on st.id = l.student_id
      where l.starts_at < e and l.ends_at > s and (mgr or l.teacher_id = me)
    ), '[]'::jsonb),
    'blocks', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', x.id, 'teacher_id', x.teacher_id, 'starts_at', x.st, 'ends_at', x.en, 'reason', x.reason, 'comment', x.comment
      ))
      from (
        select b.id, b.teacher_id, greatest(b.starts_at, s) as st, least(b.ends_at, e) as en, b.reason, b.comment
        from public.lesson_blocks b
        where b.kind = 'once' and b.starts_at < e and b.ends_at > s
          and (mgr or b.teacher_id is null or b.teacher_id = me)
        union all
        select b.id, b.teacher_id,
               (d::date + b.start_time) at time zone 'Asia/Almaty',
               (d::date + b.end_time) at time zone 'Asia/Almaty',
               b.reason, b.comment
        from public.lesson_blocks b
        cross join generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') d
        where b.kind = 'recurring'
          and extract(isodow from d)::smallint = any(b.weekdays)
          and d::date >= b.valid_from and (b.valid_until is null or d::date <= b.valid_until)
          and (mgr or b.teacher_id is null or b.teacher_id = me)
      ) x
    ), '[]'::jsonb),
    'hours', coalesce((
      select jsonb_agg(jsonb_build_object(
        'teacher_id', h.teacher_id, 'weekday', h.weekday,
        'start', (extract(epoch from h.start_time) / 60)::int, 'end', (extract(epoch from h.end_time) / 60)::int
      ))
      from public.teacher_hours h where mgr or h.teacher_id = me
    ), '[]'::jsonb)
  );
end $$;

-- с кем пересекается время: «Имя|10:00–11:00»
create or replace function public.lesson_conflict_text(p_teacher uuid, p_start timestamptz, p_end timestamptz, p_except uuid)
returns text
language sql stable security definer set search_path = public as $$
  select coalesce((
    select x.student_name || '|' || to_char(x.starts_at at time zone 'Asia/Almaty', 'HH24:MI') || '–'
           || to_char(x.ends_at at time zone 'Asia/Almaty', 'HH24:MI')
    from public.lessons x
    where x.teacher_id = p_teacher and x.status <> 'cancelled'
      and (p_except is null or x.id <> p_except)
      and x.starts_at < p_end and x.ends_at > p_start
    order by x.starts_at limit 1
  ), '|')
$$;

-- ===== Создать занятие (разово или каждую неделю до даты) =====
create or replace function public.class_create(
  p_teacher uuid,
  p_start timestamptz,
  p_minutes int,
  p_student uuid,
  p_subject uuid,
  p_comment text default null,
  p_repeat_until date default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me       uuid := public.me_id();
  st       public.students;
  d0       date := (p_start at time zone 'Asia/Almaty')::date;
  v_series uuid;
  v_start  timestamptz := p_start;
  v_id     uuid;
  v_first  uuid;
  n        int := 0;
  tries    int := 0;
  skipped  jsonb := '[]'::jsonb;
begin
  if me is null or not public.can_manage_lessons(p_teacher) then raise exception 'NO_RIGHTS'; end if;
  if not exists (select 1 from public.users u where u.id = p_teacher and u.is_active and 'teacher' = any(u.roles)) then
    raise exception 'BAD_TEACHER';
  end if;
  if p_start is null or p_minutes is null or p_minutes < 15 or p_minutes > 480 then raise exception 'BAD_DURATION'; end if;
  select * into st from public.students where id = p_student;
  if not found then raise exception 'STUDENT_REQUIRED'; end if;
  if p_subject is null or not exists (select 1 from public.subjects where id = p_subject) then raise exception 'SUBJECT_REQUIRED'; end if;

  if p_repeat_until is not null then
    if p_repeat_until < d0 or p_repeat_until > d0 + 366 then raise exception 'BAD_REPEAT'; end if;
    insert into public.lesson_series (teacher_id, student_id, subject_id, weekday, start_time, minutes, valid_from, valid_until, created_by)
    values (p_teacher, st.id, p_subject, extract(isodow from d0)::smallint, (p_start at time zone 'Asia/Almaty')::time,
            p_minutes, d0, p_repeat_until, me)
    returning id into v_series;
  end if;

  loop
    tries := tries + 1;
    begin
      insert into public.lessons
        (kind, teacher_id, booked_by, starts_at, ends_at, student_id, student_name, parent_phone, subject_id, comment, series_id)
      values
        ('regular', p_teacher, me, v_start, v_start + make_interval(mins => p_minutes), st.id, st.name,
         coalesce(st.parent_phone, st.phone), p_subject, nullif(trim(p_comment), ''), v_series)
      returning id into v_id;
      n := n + 1;
      if v_first is null then v_first := v_id; end if;
    exception when exclusion_violation then
      if tries = 1 then
        raise exception 'SLOT_TAKEN:%', public.lesson_conflict_text(p_teacher, v_start, v_start + make_interval(mins => p_minutes), null);
      end if;
      skipped := skipped || to_jsonb(to_char(v_start at time zone 'Asia/Almaty', 'DD.MM'));
    end;
    exit when p_repeat_until is null;
    v_start := v_start + interval '7 days';
    exit when (v_start at time zone 'Asia/Almaty')::date > p_repeat_until or tries >= 54;
  end loop;
  return jsonb_build_object('id', v_first, 'created', n, 'skipped', skipped);
end $$;

-- ===== Перенести занятие / изменить длительность =====
create or replace function public.class_move(p_id uuid, p_teacher uuid, p_start timestamptz, p_minutes int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := public.me_id();
  l  public.lessons;
begin
  select * into l from public.lessons where id = p_id for update;
  if not found or me is null then raise exception 'NO_RIGHTS'; end if;
  if not (public.can_manage_lessons(l.teacher_id) and public.can_manage_lessons(p_teacher)) then raise exception 'NO_RIGHTS'; end if;
  if p_teacher <> l.teacher_id
     and not exists (select 1 from public.users u where u.id = p_teacher and u.is_active and 'teacher' = any(u.roles)) then
    raise exception 'BAD_TEACHER';
  end if;
  if p_start is null or p_minutes is null or p_minutes < 15 or p_minutes > 480 then raise exception 'BAD_DURATION'; end if;
  if l.status = 'cancelled' then raise exception 'LESSON_CANCELLED'; end if;

  update public.lessons
  set teacher_id = p_teacher, starts_at = p_start, ends_at = p_start + make_interval(mins => p_minutes)
  where id = p_id;
  return jsonb_build_object('id', p_id);
exception when exclusion_violation then
  raise exception 'SLOT_TAKEN:%', public.lesson_conflict_text(p_teacher, p_start, p_start + make_interval(mins => p_minutes), p_id);
end $$;

-- ===== Изменить ученика, предмет, комментарий =====
create or replace function public.class_update(p_id uuid, p_student uuid, p_subject uuid, p_comment text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := public.me_id();
  l  public.lessons;
  st public.students;
begin
  select * into l from public.lessons where id = p_id for update;
  if not found or me is null or not public.can_manage_lessons(l.teacher_id) then raise exception 'NO_RIGHTS'; end if;
  if p_subject is null or not exists (select 1 from public.subjects where id = p_subject) then raise exception 'SUBJECT_REQUIRED'; end if;

  if l.kind = 'regular' then
    select * into st from public.students where id = p_student;
    if not found then raise exception 'STUDENT_REQUIRED'; end if;
    update public.lessons
    set student_id = st.id, student_name = st.name, parent_phone = coalesce(st.parent_phone, st.phone),
        subject_id = p_subject, comment = nullif(trim(p_comment), '')
    where id = p_id;
  else
    -- у пробного урока ученик задаётся в его карточке
    update public.lessons set subject_id = p_subject, comment = nullif(trim(p_comment), '') where id = p_id;
  end if;
  return jsonb_build_object('id', p_id);
end $$;

-- ===== Сменить статус =====
create or replace function public.class_set_status(p_id uuid, p_status text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := public.me_id();
  l  public.lessons;
begin
  select * into l from public.lessons where id = p_id for update;
  if not found or me is null then raise exception 'NO_RIGHTS'; end if;
  if p_status not in ('scheduled', 'done', 'no_show', 'cancelled') then raise exception 'BAD_STATUS'; end if;

  -- у пробных уроков свои правила (итог только после начала урока)
  if l.kind = 'trial' then
    perform public.set_lesson_status(p_id, p_status, null);
    return jsonb_build_object('id', p_id);
  end if;

  if not public.can_manage_lessons(l.teacher_id) then raise exception 'NO_RIGHTS'; end if;
  if p_status in ('done', 'no_show')
     and (l.starts_at at time zone 'Asia/Almaty')::date > (now() at time zone 'Asia/Almaty')::date then
    raise exception 'TOO_EARLY_DAY';
  end if;
  update public.lessons set status = p_status, status_at = now(), status_by = me where id = p_id;
  return jsonb_build_object('id', p_id);
exception when exclusion_violation then
  raise exception 'SLOT_TAKEN:%', public.lesson_conflict_text(l.teacher_id, l.starts_at, l.ends_at, p_id);
end $$;

-- ===== Отменить это и все следующие занятия серии =====
create or replace function public.class_cancel_series(p_id uuid) returns int
language plpgsql security definer set search_path = public as $$
declare
  me uuid := public.me_id();
  l  public.lessons;
  n  int;
begin
  select * into l from public.lessons where id = p_id;
  if not found or me is null or not public.can_manage_lessons(l.teacher_id) then raise exception 'NO_RIGHTS'; end if;
  if l.series_id is null then raise exception 'NO_SERIES'; end if;
  update public.lessons
  set status = 'cancelled', status_at = now(), status_by = me
  where series_id = l.series_id and status = 'scheduled' and starts_at >= l.starts_at;
  get diagnostics n = row_count;
  update public.lesson_series
  set valid_until = least(valid_until, (l.starts_at at time zone 'Asia/Almaty')::date)
  where id = l.series_id;
  return n;
end $$;

-- ===== Удалить ошибочное занятие (только РОП и админ, пробные не удаляются) =====
create or replace function public.class_delete(p_id uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare l public.lessons;
begin
  select * into l from public.lessons where id = p_id;
  if not found or not public.is_manager() then raise exception 'NO_RIGHTS'; end if;
  if l.kind <> 'regular' then raise exception 'TRIAL_KEEP'; end if;
  delete from public.lessons where id = p_id;
  return true;
end $$;

-- ===== Ученики: поиск и создание =====
create or replace function public.student_search(p_q text)
returns table (id uuid, name text, phone text, parent_phone text)
language sql stable security definer set search_path = public as $$
  with q as (
    select translate(lower(trim(coalesce(p_q, ''))), 'ё%_', 'е') as t,
           regexp_replace(coalesce(p_q, ''), '\D', '', 'g') as d
  )
  select s.id, s.name, s.phone, s.parent_phone
  from public.students s, q
  where (public.is_manager() or public.has_role('teacher'))
    and (
      q.t = ''
      or translate(lower(s.name), 'ё', 'е') like '%' || q.t || '%'
      or (length(q.d) >= 3 and (
            regexp_replace(coalesce(s.phone, ''), '\D', '', 'g') like '%' || q.d || '%'
         or regexp_replace(coalesce(s.parent_phone, ''), '\D', '', 'g') like '%' || q.d || '%'))
    )
  order by (q.t <> '' and translate(lower(s.name), 'ё', 'е') like q.t || '%') desc, s.name
  limit 20
$$;

create or replace function public.student_create(p_name text, p_phone text default null, p_parent_phone text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := public.me_id();
  nm text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g');
  ph text := nullif(trim(coalesce(p_phone, '')), '');
  pp text := nullif(trim(coalesce(p_parent_phone, '')), '');
  s  public.students;
begin
  if me is null or not (public.is_manager() or public.has_role('teacher')) then raise exception 'NO_RIGHTS'; end if;
  if nm = '' then raise exception 'NAME_REQUIRED'; end if;
  -- тот же ученик с тем же телефоном уже есть — берём его
  select * into s from public.students x
  where translate(lower(x.name), 'ё', 'е') = translate(lower(nm), 'ё', 'е')
    and (coalesce(ph, pp) is not null)
    and (x.phone in (ph, pp) or x.parent_phone in (ph, pp))
  limit 1;
  if not found then
    insert into public.students (name, phone, parent_phone, created_by) values (nm, ph, pp, me) returning * into s;
  end if;
  return jsonb_build_object('id', s.id, 'name', s.name, 'phone', s.phone, 'parent_phone', s.parent_phone);
end $$;

-- ===== График работы преподавателя: [{weekday, start, end}] в минутах; пустой список — общий график =====
create or replace function public.teacher_hours_set(p_teacher uuid, p_rows jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if public.me_id() is null or not public.can_manage_lessons(p_teacher) then raise exception 'NO_RIGHTS'; end if;
  delete from public.teacher_hours where teacher_id = p_teacher;
  insert into public.teacher_hours (teacher_id, weekday, start_time, end_time)
  select p_teacher, (r->>'weekday')::smallint,
         make_interval(mins => (r->>'start')::int)::time,
         case when (r->>'end')::int >= 1440 then time '24:00' else make_interval(mins => (r->>'end')::int)::time end
  from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) r;
  get diagnostics n = row_count;
  return n;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'class_calendar(date, date)',
    'lesson_conflict_text(uuid, timestamptz, timestamptz, uuid)',
    'class_create(uuid, timestamptz, int, uuid, uuid, text, date)',
    'class_move(uuid, uuid, timestamptz, int)',
    'class_update(uuid, uuid, uuid, text)',
    'class_set_status(uuid, text)',
    'class_cancel_series(uuid)',
    'class_delete(uuid)',
    'student_search(text)',
    'student_create(text, text, text)',
    'teacher_hours_set(uuid, jsonb)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
