-- CRM: воронки, этапы, контакты, сделки, лента событий, задачи. Встречи привязываются к сделкам.

create or replace function public.me_id() returns uuid
language sql stable security definer set search_path = public as $$
  select (public.current_app_user()).id
$$;

create or replace function public.is_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select public.has_role('rop') or public.has_role('admin')
$$;

-- ===== Воронки и этапы =====
create table public.crm_pipelines (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  sort        int not null default 0,
  is_archived boolean not null default false,
  amo_id      bigint unique
);

create table public.crm_stages (
  id          uuid primary key default gen_random_uuid(),
  pipeline_id uuid not null references public.crm_pipelines(id) on delete cascade,
  name        text not null,
  color       text not null default '#e5e7eb',
  sort        int not null,
  kind        text not null default 'open' check (kind in ('open', 'won', 'lost')),
  -- смысловая метка этапа для автоматики со встречами
  role        text check (role in ('new', 'meeting_scheduled', 'no_show', 'rescheduled', 'meeting_done')),
  amo_id      bigint
);
create unique index crm_stages_amo_idx on public.crm_stages (pipeline_id, amo_id);
create index crm_stages_pipeline_idx on public.crm_stages (pipeline_id, sort);

-- ===== Контакты =====
create table public.crm_contacts (
  id         uuid primary key default gen_random_uuid(),
  name       text not null default '',
  phone      text,
  phone2     text,
  email      text,
  amo_id     bigint unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index crm_contacts_phone_idx on public.crm_contacts (phone);
create index crm_contacts_phone2_idx on public.crm_contacts (phone2);

-- ===== Сделки =====
create table public.crm_deals (
  id               uuid primary key default gen_random_uuid(),
  pipeline_id      uuid not null references public.crm_pipelines(id),
  stage_id         uuid not null references public.crm_stages(id),
  title            text not null,
  contact_id       uuid references public.crm_contacts(id),
  responsible_id   uuid references public.users(id),
  budget           numeric(14, 2),
  fields           jsonb not null default '{}',
  source           jsonb not null default '{}',
  amo_id           bigint unique,
  created_by       uuid references public.users(id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  stage_changed_at timestamptz not null default now(),
  closed_at        timestamptz,
  deleted_at       timestamptz
);
create index crm_deals_board_idx on public.crm_deals (pipeline_id, stage_id) where deleted_at is null;
create index crm_deals_resp_idx on public.crm_deals (responsible_id) where deleted_at is null;
create index crm_deals_contact_idx on public.crm_deals (contact_id);

-- ===== Лента сделки: примечания и события =====
create table public.crm_events (
  id         uuid primary key default gen_random_uuid(),
  deal_id    uuid not null references public.crm_deals(id) on delete cascade,
  kind       text not null check (kind in ('note', 'created', 'stage', 'responsible', 'booking', 'task', 'import', 'lead')),
  body       text,
  meta       jsonb,
  user_id    uuid references public.users(id),
  created_at timestamptz not null default now()
);
create index crm_events_deal_idx on public.crm_events (deal_id, created_at desc);

-- ===== Задачи =====
create table public.crm_tasks (
  id          uuid primary key default gen_random_uuid(),
  deal_id     uuid references public.crm_deals(id) on delete cascade,
  assignee_id uuid not null references public.users(id),
  title       text not null,
  due_at      timestamptz not null,
  done_at     timestamptz,
  done_by     uuid references public.users(id),
  result      text,
  created_by  uuid references public.users(id),
  created_at  timestamptz not null default now()
);
create index crm_tasks_assignee_idx on public.crm_tasks (assignee_id, due_at) where done_at is null;
create index crm_tasks_deal_idx on public.crm_tasks (deal_id);

-- ===== Дополнительные поля сделки (настраиваемые) =====
create table public.crm_fields (
  key       text primary key,
  label     text not null,
  type      text not null check (type in ('text', 'textarea', 'select', 'date', 'number')),
  options   jsonb,
  sort      int not null default 0,
  is_active boolean not null default true
);

-- Встреча ↔ сделка
alter table public.bookings add column if not exists deal_id uuid references public.crm_deals(id);
create index if not exists bookings_deal_idx on public.bookings (deal_id);

-- ===== Доступ =====
-- РОП и админ видят все сделки. Остальные — свои, неразобранные (без ответственного) и те, по которым у них встреча.
create or replace function public.can_see_deal(d public.crm_deals) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_manager()
      or d.responsible_id = public.me_id()
      or (d.responsible_id is null and public.me_id() is not null)
      or exists (select 1 from public.bookings b
                 where b.deal_id = d.id and b.deleted_at is null
                   and (b.closer_id = public.me_id() or b.hunter_id = public.me_id()))
$$;

alter table public.crm_pipelines enable row level security;
alter table public.crm_stages enable row level security;
alter table public.crm_contacts enable row level security;
alter table public.crm_deals enable row level security;
alter table public.crm_events enable row level security;
alter table public.crm_tasks enable row level security;
alter table public.crm_fields enable row level security;

create policy crm_pipelines_select on public.crm_pipelines for select using ((select public.me_id()) is not null);
create policy crm_pipelines_write on public.crm_pipelines for all
  using ((select public.has_role('admin'))) with check ((select public.has_role('admin')));
create policy crm_stages_select on public.crm_stages for select using ((select public.me_id()) is not null);
create policy crm_stages_write on public.crm_stages for all
  using ((select public.has_role('admin'))) with check ((select public.has_role('admin')));
create policy crm_fields_select on public.crm_fields for select using ((select public.me_id()) is not null);
create policy crm_fields_write on public.crm_fields for all
  using ((select public.has_role('admin'))) with check ((select public.has_role('admin')));

create policy crm_contacts_select on public.crm_contacts for select using ((select public.me_id()) is not null);
create policy crm_contacts_insert on public.crm_contacts for insert with check ((select public.me_id()) is not null);
create policy crm_contacts_update on public.crm_contacts for update using ((select public.me_id()) is not null);

create policy crm_deals_select on public.crm_deals for select using (
  (select public.is_manager())
  or responsible_id = (select public.me_id())
  or (responsible_id is null and (select public.me_id()) is not null)
  or exists (select 1 from public.bookings b
             where b.deal_id = crm_deals.id and b.deleted_at is null
               and (b.closer_id = (select public.me_id()) or b.hunter_id = (select public.me_id())))
);
create policy crm_deals_insert on public.crm_deals for insert with check (
  (select public.is_manager())
  or responsible_id = (select public.me_id())
  or (responsible_id is null and (select public.me_id()) is not null)
);
create policy crm_deals_update on public.crm_deals for update
  using (public.can_see_deal(crm_deals))
  with check (
    (select public.is_manager())
    or responsible_id = (select public.me_id())
    or (responsible_id is null and (select public.me_id()) is not null)
    or exists (select 1 from public.bookings b
               where b.deal_id = crm_deals.id and b.deleted_at is null
                 and (b.closer_id = (select public.me_id()) or b.hunter_id = (select public.me_id())))
  );

create policy crm_events_select on public.crm_events for select
  using (exists (select 1 from public.crm_deals d where d.id = deal_id));
create policy crm_events_insert on public.crm_events for insert
  with check (user_id = (select public.me_id()) and exists (select 1 from public.crm_deals d where d.id = deal_id));

create policy crm_tasks_select on public.crm_tasks for select using (
  (select public.is_manager())
  or assignee_id = (select public.me_id())
  or created_by = (select public.me_id())
  or (deal_id is not null and exists (select 1 from public.crm_deals d where d.id = deal_id))
);
create policy crm_tasks_insert on public.crm_tasks for insert with check (
  created_by = (select public.me_id())
  and (deal_id is null or exists (select 1 from public.crm_deals d where d.id = deal_id))
);
create policy crm_tasks_update on public.crm_tasks for update using (
  (select public.is_manager()) or assignee_id = (select public.me_id()) or created_by = (select public.me_id())
);

-- ===== Триггеры сделки =====
create or replace function public.crm_deals_before() returns trigger
language plpgsql security definer set search_path = public as $$
declare st public.crm_stages;
begin
  select * into st from public.crm_stages where id = new.stage_id;
  if not found then raise exception 'STAGE_NOT_FOUND'; end if;
  new.pipeline_id := st.pipeline_id;

  if tg_op = 'INSERT' then
    new.created_by := coalesce(new.created_by, public.me_id());
    if st.kind <> 'open' then new.closed_at := coalesce(new.closed_at, now()); end if;
    return new;
  end if;

  new.updated_at := now();
  if new.stage_id is distinct from old.stage_id then
    new.stage_changed_at := now();
    new.closed_at := case when st.kind = 'open' then null else now() end;
  end if;
  if new.deleted_at is distinct from old.deleted_at and not public.is_manager()
     and coalesce(current_setting('app.crm_import', true), '') <> '1' then
    raise exception 'NO_RIGHTS';
  end if;
  return new;
end $$;

create trigger crm_deals_before before insert or update on public.crm_deals
  for each row execute function public.crm_deals_before();

create or replace function public.crm_deals_after() returns trigger
language plpgsql security definer set search_path = public as $$
declare a text; b text;
begin
  if coalesce(current_setting('app.crm_import', true), '') = '1' then return new; end if;
  if tg_op = 'INSERT' then
    insert into public.crm_events (deal_id, kind, body, user_id)
    values (new.id, 'created', 'Сделка создана', public.me_id());
    return new;
  end if;
  if new.stage_id is distinct from old.stage_id then
    select name into a from public.crm_stages where id = old.stage_id;
    select name into b from public.crm_stages where id = new.stage_id;
    insert into public.crm_events (deal_id, kind, body, meta, user_id)
    values (new.id, 'stage', a || ' → ' || b, jsonb_build_object('from', old.stage_id, 'to', new.stage_id), public.me_id());
  end if;
  if new.responsible_id is distinct from old.responsible_id then
    select name into a from public.users where id = old.responsible_id;
    select name into b from public.users where id = new.responsible_id;
    insert into public.crm_events (deal_id, kind, body, user_id)
    values (new.id, 'responsible', 'Ответственный: ' || coalesce(a, 'не назначен') || ' → ' || coalesce(b, 'не назначен'), public.me_id());
  end if;
  return new;
end $$;

create trigger crm_deals_after after insert or update on public.crm_deals
  for each row execute function public.crm_deals_after();

create trigger crm_contacts_updated_at before update on public.crm_contacts
  for each row execute function public.set_updated_at();

-- ===== Автоматика: встреча двигает сделку по воронке =====
create or replace function public.bookings_inherit_deal() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.deal_id is null and new.rescheduled_from is not null then
    select deal_id into new.deal_id from public.bookings where id = new.rescheduled_from;
  end if;
  return new;
end $$;

create trigger bookings_inherit_deal before insert on public.bookings
  for each row execute function public.bookings_inherit_deal();

create or replace function public.crm_on_booking() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  d public.crm_deals;
  cur public.crm_stages;
  target public.crm_stages;
  want text;
  ok boolean;
  tz text := coalesce(public.setting_text('timezone'), 'Asia/Almaty');
  closer_name text;
  linked boolean := tg_op = 'INSERT' or new.deal_id is distinct from old.deal_id;
  status_changed boolean := tg_op = 'UPDATE' and new.status is distinct from old.status;
begin
  if new.deal_id is null or new.deleted_at is not null then return new; end if;
  if not linked and not status_changed then return new; end if;
  -- при переносе данных из amoCRM сделки и встречи связываются без автоматики
  if coalesce(current_setting('app.crm_import', true), '') = '1' then return new; end if;

  select * into d from public.crm_deals where id = new.deal_id for update;
  if not found then return new; end if;
  select name into closer_name from public.users where id = new.closer_id;

  -- запись в ленту сделки
  if linked then
    insert into public.crm_events (deal_id, kind, body, meta, user_id)
    values (d.id, 'booking',
      case when new.rescheduled_from is not null then 'Встреча перенесена на ' else 'Назначена встреча на ' end
        || to_char(new.starts_at at time zone tz, 'DD.MM HH24:MI') || ', клоузер ' || coalesce(closer_name, '—'),
      jsonb_build_object('booking_id', new.id), public.me_id());
  elsif new.status in ('done', 'no_show', 'not_counted', 'cancelled') then
    insert into public.crm_events (deal_id, kind, body, meta, user_id)
    values (d.id, 'booking',
      'Встреча ' || to_char(new.starts_at at time zone tz, 'DD.MM HH24:MI') || ': '
        || case new.status when 'done' then 'проведена' when 'no_show' then 'не проведена'
                           when 'not_counted' then 'эксперт не засчитал' else 'отменена' end
        || coalesce('. Квал после встречи: ' || new.qual_after, '')
        || coalesce('. ' || new.note_after, ''),
      jsonb_build_object('booking_id', new.id), public.me_id());
  end if;

  -- движение по воронке
  want := case
    when linked and new.rescheduled_from is not null then null
    when new.status in ('scheduled', 'confirmed') and linked then 'meeting_scheduled'
    when new.status = 'done' then 'meeting_done'
    when new.status = 'no_show' then 'no_show'
    when new.status = 'rescheduled' then 'rescheduled'
    else null end;
  if want is null then return new; end if;

  select * into cur from public.crm_stages where id = d.stage_id;
  if cur.kind <> 'open' then return new; end if;
  select * into target from public.crm_stages where pipeline_id = d.pipeline_id and role = want order by sort limit 1;
  if not found or target.id = cur.id then return new; end if;

  ok := case
    when want = 'meeting_scheduled' then cur.sort < target.sort or coalesce(cur.role, '') in ('no_show', 'rescheduled')
    when want = 'meeting_done' then cur.sort < target.sort
    else cur.sort < target.sort or coalesce(cur.role, '') in ('meeting_scheduled', 'no_show', 'rescheduled')
  end;
  if ok then update public.crm_deals set stage_id = target.id where id = d.id; end if;
  return new;
end $$;

create trigger crm_on_booking after insert or update of status, deal_id on public.bookings
  for each row execute function public.crm_on_booking();

-- Привязать встречу к сделке (хантер своей встречи или РОП)
create or replace function public.crm_link_booking(p_booking uuid, p_deal uuid) returns void
language plpgsql security definer set search_path = public as $$
declare b public.bookings; d public.crm_deals;
begin
  select * into b from public.bookings where id = p_booking;
  select * into d from public.crm_deals where id = p_deal and deleted_at is null;
  if b.id is null or d.id is null then raise exception 'NO_RIGHTS'; end if;
  if not (public.is_manager() or b.hunter_id = public.me_id()) then raise exception 'NO_RIGHTS'; end if;
  if not (public.is_manager() or d.responsible_id = public.me_id() or d.responsible_id is null) then
    raise exception 'NO_RIGHTS';
  end if;
  update public.bookings set deal_id = p_deal where id = p_booking;
  -- неразобранную сделку закрепляем за хантером встречи
  if d.responsible_id is null then
    update public.crm_deals set responsible_id = b.hunter_id where id = p_deal;
  end if;
end $$;

-- ===== Воронки и этапы как в amoCRM =====
with p as (
  insert into public.crm_pipelines (name, sort, amo_id) values
    ('SOARA — ГРАНТЫ', 1, 11346966),
    ('SOARA — сайт', 2, 11290918),
    ('Отдел продаж', 3, 6648074)
  returning id, amo_id
)
insert into public.crm_stages (pipeline_id, name, color, sort, kind, role, amo_id)
select p.id, s.name, s.color, s.sort, s.kind, s.role, s.amo_id
from p join (values
  (11346966, 'Новая заявка',             '#98cbff', 1,  'open', 'new',               88928330),
  (11346966, 'НД',                       '#ff8f92', 2,  'open', null,                88928334),
  (11346966, 'Перезвон',                 '#d6eaff', 3,  'open', null,                88928338),
  (11346966, 'Квал лид',                 '#fffeb2', 4,  'open', null,                88928342),
  (11346966, 'Консультация назначена',   '#ffdc7f', 5,  'open', 'meeting_scheduled', 89546162),
  (11346966, 'Не пришли',                '#ffc8c8', 6,  'open', 'no_show',           90048966),
  (11346966, 'Переназначены',            '#ffeab2', 7,  'open', 'rescheduled',       90048970),
  (11346966, 'Консультация проведена',   '#ffce5a', 8,  'open', 'meeting_done',      88928346),
  (11346966, 'Нужно дожать',             '#ffc8c8', 9,  'open', null,                89546166),
  (11346966, 'Наработки',                '#ebffb1', 10, 'open', null,                88928350),
  (11346966, 'Транш',                    '#87f2c0', 11, 'open', null,                88928354),
  (11346966, 'Успешно реализовано',      '#ccff66', 12, 'won',  null,                142),
  (11346966, 'Закрыто и не реализовано', '#d5d8db', 13, 'lost', null,                143),

  (11290918, 'Новая заявка',             '#99ccff', 1,  'open', 'new',               88531030),
  (11290918, 'НД',                       '#ff8f92', 2,  'open', null,                88626422),
  (11290918, 'Перезвон',                 '#99ccff', 3,  'open', null,                88717026),
  (11290918, 'Взяли в работу',           '#ffff99', 4,  'open', null,                88531034),
  (11290918, 'Консультация проведена',   '#ffcc66', 5,  'open', 'meeting_done',      88531038),
  (11290918, 'Думают / дожим',           '#ebffb1', 6,  'open', null,                88531042),
  (11290918, 'Транш',                    '#87f2c0', 7,  'open', null,                88726594),
  (11290918, 'Договор и оплата',         '#ccff66', 8,  'won',  null,                142),
  (11290918, 'Закрыто и не реализовано', '#d5d8db', 9,  'lost', null,                143),

  (6648074,  'Новая заявка',             '#98cbff', 1,  'open', 'new',               56518886),
  (6648074,  'НД',                       '#ff8f92', 2,  'open', null,                63878258),
  (6648074,  'Перезвон',                 '#99ccff', 3,  'open', null,                82929554),
  (6648074,  'КП отправлено',            '#ffce5a', 4,  'open', null,                56399562),
  (6648074,  'Встреча назначена',        '#ccc8f9', 5,  'open', 'meeting_scheduled', 56676730),
  (6648074,  'Встреча проведена',        '#99ccff', 6,  'open', 'meeting_done',      78825330),
  (6648074,  'Нужно дожать',             '#ccc8f9', 7,  'open', null,                83355754),
  (6648074,  'ЖБ Наработки',             '#ebffb1', 8,  'open', null,                60330250),
  (6648074,  'Траншевая оплата',         '#deff81', 9,  'open', null,                60805918),
  (6648074,  'Успешно реализовано',      '#ccff66', 10, 'won',  null,                142),
  (6648074,  'Закрыто и не реализовано', '#d5d8db', 11, 'lost', null,                143)
) as s(pipeline_amo, name, color, sort, kind, role, amo_id) on s.pipeline_amo = p.amo_id;

-- ===== Поля сделки (те, что реально заполнялись в amo) =====
insert into public.crm_fields (key, label, type, options, sort) values
  ('child_name',     'Имя ребёнка',           'text',     null, 10),
  ('grade',          'Класс обучения',        'select',   '["9 класс","10 класс","11 класс","12 класс","1 курс колледжа","2 курс колледжа","3 курс колледжа","4 курс колледжа","1 курс университета","2 курс университета","3 курс университета","4 курс университета","Окончил школу","Окончил колледж","Окончил ВУЗ"]', 20),
  ('warmth',         'Степень теплоты',       'select',   '["A","B","C"]', 30),
  ('qualification',  'Квалификация',          'select',   '["Супер Квал","Норм","Не Квал"]', 40),
  ('applicant_from', 'Заявка от',             'select',   '["Ребенок","Родитель","Родственник"]', 50),
  ('is_applicant',   'Абитуриент',            'select',   '["Да","Нет"]', 60),
  ('city',           'Город',                 'select',   '["Астана","Алматы","Актау","Караганда","Шымкент","Павлодар","Кокшетау","Кызылорда","Атырау","Семей","Актобе","Усть-Каменогорск","Тараз","Уральск","Петропавловск","Экибастуз","Талдыкорган","Темиртау","Жезказган","Алм. Область","Карагандинская область","Другое"]', 70),
  ('consult_lang',   'Язык консультации',     'select',   '["Казахский","Русский"]', 80),
  ('product',        'Продукт',               'select',   '["Сопровождение","Просто языки","ВШБ","1 язык + сопровод","2 языка + сопровод","NCF+","NCF+SAT","Ментор","Ментор + Сопровод","Ментор + Языки","Ментор + Сопр + Языки","Ментор + Сопр + SAT"]', 90),
  ('client_info',    'Информация о клиенте',  'textarea', null, 100),
  ('lost_reason',    'Причина отказа',        'select',   '["Передумали поступать","Тотальный недозвон","Ребенок против","Родители против","Слишком дорого","Выбрали других","Неверный номер","Не одобрили рассрочку","Дубль","Возврат","Не оставляли заявку","Поступили","7-8 класс","Возраст 30+","Не прошел квалификацию","Квал, но хотят позже оформиться","Самостоятельное поступление","Отзывы","Ушли в игнор","Не устроили условия","Другое"]', 110),
  ('lost_comment',   'Причина закрытия (подробно)', 'text', null, 120);

notify pgrst, 'reload schema';
