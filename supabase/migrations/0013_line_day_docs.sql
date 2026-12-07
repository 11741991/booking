-- Режим «На линии», заметки дня, шаблоны документов (КП, договор)

-- ===== 1. На линии =====
create table public.work_sessions (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.users(id),
  started_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  ended_at     timestamptz,
  end_reason   text check (end_reason in ('manual', 'timeout'))
);
create unique index work_sessions_open_idx on public.work_sessions (user_id) where ended_at is null;
create index work_sessions_user_idx on public.work_sessions (user_id, started_at);
create index work_sessions_started_idx on public.work_sessions (started_at);

alter table public.work_sessions enable row level security;
create policy work_sessions_select on public.work_sessions for select using (
  user_id = (select public.me_id()) or (select public.is_manager())
);

-- вкладку закрыли и не выключили линию: сессия заканчивается на последней отметке
create or replace function public.line_close_stale(p_user uuid default null) returns void
language sql security definer set search_path = public as $$
  update public.work_sessions
  set ended_at = last_seen_at + interval '1 minute', end_reason = 'timeout'
  where ended_at is null and last_seen_at < now() - interval '4 minutes'
    and (p_user is null or user_id = p_user);
$$;
revoke all on function public.line_close_stale(uuid) from public, anon, authenticated;

create or replace function public.line_state() returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public.me_id(); s public.work_sessions; today_sec numeric;
begin
  if me is null then raise exception 'NO_RIGHTS'; end if;
  perform public.line_close_stale(me);
  select * into s from public.work_sessions where user_id = me and ended_at is null;
  select coalesce(sum(extract(epoch from (coalesce(ended_at, now()) - started_at))), 0) into today_sec
  from public.work_sessions
  where user_id = me
    and started_at >= date_trunc('day', now() at time zone 'Asia/Almaty') at time zone 'Asia/Almaty';
  return jsonb_build_object('on', s.id is not null, 'started_at', s.started_at, 'today_seconds', round(today_sec));
end $$;

create or replace function public.line_on() returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public.me_id();
begin
  if me is null then raise exception 'NO_RIGHTS'; end if;
  perform public.line_close_stale(me);
  insert into public.work_sessions (user_id) values (me)
  on conflict (user_id) where ended_at is null do update set last_seen_at = now();
  return public.line_state();
end $$;

create or replace function public.line_off() returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public.me_id();
begin
  if me is null then raise exception 'NO_RIGHTS'; end if;
  perform public.line_close_stale(me);
  update public.work_sessions set ended_at = now(), last_seen_at = now(), end_reason = 'manual'
  where user_id = me and ended_at is null;
  return public.line_state();
end $$;

-- отметка «я здесь» раз в минуту, пока вкладка открыта; возвращает, на линии ли ещё
create or replace function public.line_ping() returns boolean
language plpgsql security definer set search_path = public as $$
declare me uuid := public.me_id(); n int;
begin
  if me is null then return false; end if;
  perform public.line_close_stale(me);
  update public.work_sessions set last_seen_at = now() where user_id = me and ended_at is null;
  get diagnostics n = row_count;
  return n > 0;
end $$;

-- для отчёта: закрыть все зависшие сессии (вызывается при открытии отчёта)
create or replace function public.line_refresh() returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.me_id() is null then raise exception 'NO_RIGHTS'; end if;
  perform public.line_close_stale(null);
end $$;

revoke all on function public.line_state(), public.line_on(), public.line_off(), public.line_ping(), public.line_refresh() from public, anon;
grant execute on function public.line_state(), public.line_on(), public.line_off(), public.line_ping(), public.line_refresh() to authenticated;

-- ===== 2. Мой день: текст от ИИ кэшируем на день =====
create table public.daily_briefs (
  user_id    uuid not null references public.users(id) on delete cascade,
  day        date not null,
  part       text not null check (part in ('morning', 'evening')),
  body       text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, day, part)
);
alter table public.daily_briefs enable row level security;
create policy daily_briefs_select on public.daily_briefs for select using (user_id = (select public.me_id()));
create policy daily_briefs_insert on public.daily_briefs for insert with check (user_id = (select public.me_id()));

-- ===== 3. Документы: шаблоны и документы сделок =====
create table public.crm_doc_templates (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  kind       text not null default 'other' check (kind in ('kp', 'contract', 'other')),
  body       text not null default '',
  sort       int not null default 0,
  is_active  boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.users(id)
);
alter table public.crm_doc_templates enable row level security;
create policy crm_doc_templates_select on public.crm_doc_templates for select using ((select public.me_id()) is not null);
create policy crm_doc_templates_write on public.crm_doc_templates for all
  using ((select public.is_manager())) with check ((select public.is_manager()));

create sequence if not exists public.crm_doc_number start 1;

create table public.crm_docs (
  id          uuid primary key default gen_random_uuid(),
  number      int not null default nextval('public.crm_doc_number'),
  deal_id     uuid not null references public.crm_deals(id) on delete cascade,
  template_id uuid references public.crm_doc_templates(id) on delete set null,
  kind        text not null default 'other',
  title       text not null,
  body        text not null default '',
  created_by  uuid references public.users(id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index crm_docs_deal_idx on public.crm_docs (deal_id, created_at);
alter table public.crm_docs enable row level security;
-- документ виден тому, кому видна сделка (у сделок свои правила доступа)
create policy crm_docs_select on public.crm_docs for select
  using (exists (select 1 from public.crm_deals d where d.id = deal_id));
create policy crm_docs_insert on public.crm_docs for insert
  with check (created_by = (select public.me_id()) and exists (select 1 from public.crm_deals d where d.id = deal_id));
create policy crm_docs_update on public.crm_docs for update
  using (exists (select 1 from public.crm_deals d where d.id = deal_id));
create policy crm_docs_delete on public.crm_docs for delete
  using (created_by = (select public.me_id()) or (select public.is_manager()));

create trigger crm_docs_updated_at before update on public.crm_docs
  for each row execute function public.set_updated_at();

insert into public.crm_doc_templates (name, kind, sort, is_active, body) values
('Коммерческое предложение', 'kp', 10, true,
$kp$# Коммерческое предложение

**Для:** {{клиент}}
**Дата:** {{дата}}
**Ваш менеджер:** {{менеджер}}

## О чём это предложение

Soara готовит школьников к CSCA — экзамену для поступления в вузы Китая — и сопровождает до зачисления.
Предложение подготовлено для: {{ребёнок}}, {{класс}}.

## Что получает ученик

- Подготовка к экзамену CSCA онлайн, с преподавателем и планом по классам
- Подбор вуза из 100+ вузов-партнёров под цели и уровень ученика
- Подача документов на грант 100% на обучение
- Сопровождение до зачисления

## Что важно знать родителям

- Грант покрывает 100% стоимости обучения
- Проживание в общежитии — примерно 200–300 тыс. ₸ в год
- Занятия проходят только онлайн, из любого города

## Программа и стоимость

**Программа:** {{продукт}}
**Стоимость:** {{сумма}}

## Следующий шаг

Ответьте менеджеру в WhatsApp или по телефону — согласуем удобное время начала занятий.

{{менеджер}}, Soara
$kp$),
('Договор', 'contract', 20, false,
$ct$# Договор № {{номер}}

**Дата:** {{дата}}

Вставьте сюда текст вашего договора. Данные клиента подставятся сами:

- Заказчик: {{клиент}}, телефон {{телефон}}
- Ученик: {{ребёнок}}, {{класс}}
- Программа: {{продукт}}
- Стоимость: {{сумма}}

Когда текст будет готов, включите шаблон — он появится в карточке сделки.
$ct$);

notify pgrst, 'reload schema';
