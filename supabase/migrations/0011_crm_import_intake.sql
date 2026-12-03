-- CRM: перенос данных из amoCRM и приём заявок с сайта

alter table public.crm_events add column if not exists amo_id bigint unique;
alter table public.crm_tasks  add column if not exists amo_id bigint unique;

insert into public.crm_fields (key, label, type, options, sort) values
  ('hunter',      'Хантер',                      'text', null, 130),
  ('closer',      'Клоузер',                     'text', null, 140),
  ('amo_manager', 'Ответственный менеджер (amo)', 'text', null, 150)
on conflict (key) do nothing;

-- ===== Перенос из amoCRM (пачками; только админ) =====
-- p = { overwrite?: bool, contacts: [...], deals: [...], notes: [...], tasks: [...] }
create or replace function public.crm_import_batch(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  n_contacts int := 0; n_deals int := 0; n_new int := 0; n_notes int := 0; n_tasks int := 0;
  overwrite boolean := coalesce((p->>'overwrite')::boolean, false);
begin
  if not public.has_role('admin') then raise exception 'NO_RIGHTS'; end if;
  perform set_config('app.crm_import', '1', true);

  insert into public.crm_contacts (amo_id, name, phone, phone2, email, created_at)
  select distinct on ((c->>'amo_id')::bigint)
         (c->>'amo_id')::bigint, left(coalesce(c->>'name', ''), 200),
         nullif(c->>'phone', ''), nullif(c->>'phone2', ''), nullif(c->>'email', ''),
         coalesce((c->>'created_at')::timestamptz, now())
  from jsonb_array_elements(coalesce(p->'contacts', '[]'::jsonb)) c
  where c->>'amo_id' is not null
  on conflict (amo_id) do update
    set name = excluded.name, phone = excluded.phone, phone2 = excluded.phone2, email = excluded.email
    where overwrite;
  get diagnostics n_contacts = row_count;

  with src as (
    select distinct on ((d->>'amo_id')::bigint)
           (d->>'amo_id')::bigint as amo_id, st.pipeline_id, st.id as stage_id,
           left(coalesce(nullif(d->>'title', ''), ct.name, 'Сделка'), 300) as title,
           ct.id as contact_id, u.id as responsible_id,
           nullif((d->>'budget')::numeric, 0) as budget,
           coalesce(d->'fields', '{}'::jsonb) as fields, coalesce(d->'source', '{}'::jsonb) as source,
           coalesce((d->>'created_at')::timestamptz, now()) as created_at,
           coalesce((d->>'updated_at')::timestamptz, now()) as updated_at,
           (d->>'closed_at')::timestamptz as closed_at
    from jsonb_array_elements(coalesce(p->'deals', '[]'::jsonb)) d
    join public.crm_pipelines pl on pl.amo_id = (d->>'pipeline_amo')::bigint
    join lateral (
      select s.id, s.pipeline_id from public.crm_stages s
      where s.pipeline_id = pl.id
      order by (s.amo_id is not distinct from (d->>'stage_amo')::bigint) desc, s.sort
      limit 1
    ) st on true
    left join public.crm_contacts ct on ct.amo_id = (d->>'contact_amo')::bigint
    left join lateral (
      select x.id from public.users x
      where x.is_active and nullif(d->>'hunter', '') is not null and lower(x.name) = lower(d->>'hunter')
      order by x.created_at limit 1
    ) u on true
  ), ins as (
    insert into public.crm_deals (amo_id, pipeline_id, stage_id, title, contact_id, responsible_id, budget,
                                  fields, source, created_at, updated_at, stage_changed_at, closed_at)
    select amo_id, pipeline_id, stage_id, title, contact_id, responsible_id, budget,
           fields, source, created_at, updated_at, updated_at, closed_at
    from src
    on conflict (amo_id) do update
      set stage_id = excluded.stage_id, title = excluded.title, contact_id = excluded.contact_id,
          responsible_id = coalesce(public.crm_deals.responsible_id, excluded.responsible_id),
          budget = excluded.budget, fields = public.crm_deals.fields || excluded.fields, source = excluded.source
      where overwrite
    returning id, amo_id, created_at, (xmax = 0) as is_new
  ), ev as (
    insert into public.crm_events (deal_id, kind, body, meta, created_at)
    select id, 'import', 'Сделка перенесена из amoCRM', jsonb_build_object('amo_id', amo_id), created_at
    from ins where is_new
    returning 1
  )
  select (select count(*) from ins), (select count(*) from ev) into n_deals, n_new;

  insert into public.crm_events (amo_id, deal_id, kind, body, meta, created_at)
  select distinct on ((n->>'amo_id')::bigint)
         (n->>'amo_id')::bigint, dl.id, 'note', left(n->>'body', 8000),
         case when nullif(n->>'author', '') is not null then jsonb_build_object('author', n->>'author') end,
         coalesce((n->>'created_at')::timestamptz, now())
  from jsonb_array_elements(coalesce(p->'notes', '[]'::jsonb)) n
  join public.crm_deals dl on dl.amo_id = (n->>'deal_amo')::bigint
  where nullif(trim(n->>'body'), '') is not null
  on conflict (amo_id) do nothing;
  get diagnostics n_notes = row_count;

  -- задачи переносим только по сделкам, у которых определился ответственный
  insert into public.crm_tasks (amo_id, deal_id, assignee_id, title, due_at, created_at)
  select distinct on ((t->>'amo_id')::bigint)
         (t->>'amo_id')::bigint, dl.id, dl.responsible_id,
         left(coalesce(nullif(trim(t->>'title'), ''), 'Связаться с клиентом'), 500),
         coalesce((t->>'due_at')::timestamptz, now()), coalesce((t->>'created_at')::timestamptz, now())
  from jsonb_array_elements(coalesce(p->'tasks', '[]'::jsonb)) t
  join public.crm_deals dl on dl.amo_id = (t->>'deal_amo')::bigint
  where dl.responsible_id is not null and dl.closed_at is null and dl.deleted_at is null
  on conflict (amo_id) do nothing;
  get diagnostics n_tasks = row_count;

  return jsonb_build_object('contacts', n_contacts, 'deals', n_deals, 'new_deals', n_new, 'notes', n_notes, 'tasks', n_tasks);
end $$;

-- После переноса: привязать уже существующие встречи к сделкам по номеру сделки в amo
create or replace function public.crm_import_finish() returns jsonb
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.has_role('admin') then raise exception 'NO_RIGHTS'; end if;
  perform set_config('app.crm_import', '1', true);
  update public.bookings b set deal_id = d.id
  from public.crm_deals d
  where b.deal_id is null and b.amo_lead_id is not null and d.amo_id = b.amo_lead_id;
  get diagnostics n = row_count;
  return jsonb_build_object(
    'bookings_linked', n,
    'deals', (select count(*) from public.crm_deals where amo_id is not null),
    'contacts', (select count(*) from public.crm_contacts where amo_id is not null),
    'notes', (select count(*) from public.crm_events where amo_id is not null),
    'tasks', (select count(*) from public.crm_tasks where amo_id is not null));
end $$;

revoke all on function public.crm_import_batch(jsonb) from public, anon;
revoke all on function public.crm_import_finish() from public, anon;
grant execute on function public.crm_import_batch(jsonb) to authenticated;
grant execute on function public.crm_import_finish() to authenticated;

-- ===== Заявка с сайта → сделка на этапе «Новая заявка» =====
-- Вызывается без входа (как и сама форма на сайте), поэтому всё проверяем здесь.
create or replace function public.crm_intake_lead(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_phone text := nullif(trim(p->>'phone'), '');
  v_name  text := left(coalesce(nullif(trim(p->>'name'), ''), 'Заявка с сайта'), 120);
  v_pipeline public.crm_pipelines;
  v_stage uuid;
  v_contact uuid;
  v_deal uuid;
  v_source jsonb := '{}'::jsonb;
  v_fields jsonb := '{}'::jsonb;
  v_body text;
  k text;
begin
  if v_phone is null or v_phone !~ '^\+\d{10,15}$' then raise exception 'BAD_PHONE'; end if;
  if pg_column_size(p) > 20000 then raise exception 'TOO_BIG'; end if;
  -- защита от заливки мусором
  if (select count(*) from public.crm_events where kind = 'lead' and created_at > now() - interval '1 hour') > 400 then
    raise exception 'TOO_MANY';
  end if;

  select * into v_pipeline from public.crm_pipelines
  where amo_id = case when p->>'pipeline' = 'grants' then 11346966 else 11290918 end;
  if not found then
    select * into v_pipeline from public.crm_pipelines where not is_archived order by sort limit 1;
  end if;
  select id into v_stage from public.crm_stages
  where pipeline_id = v_pipeline.id and kind = 'open' order by (role = 'new') desc nulls last, sort limit 1;

  foreach k in array array['form', 'page', 'referrer', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] loop
    if nullif(trim(p->>k), '') is not null then v_source := v_source || jsonb_build_object(k, left(p->>k, 500)); end if;
  end loop;
  foreach k in array array['grade', 'city', 'child_name', 'applicant_from', 'consult_lang'] loop
    if nullif(trim(p->>k), '') is not null then v_fields := v_fields || jsonb_build_object(k, left(p->>k, 200)); end if;
  end loop;

  v_body := 'Заявка с сайта' || coalesce(' · ' || nullif(v_source->>'form', ''), '')
    || coalesce(E'\n' || nullif(left(trim(p->>'comment'), 2000), ''), '');

  select id into v_contact from public.crm_contacts where phone = v_phone or phone2 = v_phone order by created_at limit 1;
  if v_contact is null then
    insert into public.crm_contacts (name, phone, email)
    values (v_name, v_phone, nullif(left(trim(p->>'email'), 200), '')) returning id into v_contact;
  end if;

  -- повторная заявка по открытой сделке — не плодим дубль, а пишем в ленту
  select d.id into v_deal from public.crm_deals d
  join public.crm_stages s on s.id = d.stage_id
  where d.contact_id = v_contact and d.deleted_at is null and s.kind = 'open'
  order by d.created_at desc limit 1;

  if v_deal is not null then
    insert into public.crm_events (deal_id, kind, body, meta)
    values (v_deal, 'lead', 'Повторная з' || substr(v_body, 2), jsonb_build_object('source', v_source));
    return v_deal;
  end if;

  perform set_config('app.crm_import', '1', true);  -- без события «Сделка создана»: ниже своё
  insert into public.crm_deals (stage_id, pipeline_id, title, contact_id, fields, source)
  values (v_stage, v_pipeline.id, v_name, v_contact, v_fields, v_source) returning id into v_deal;
  perform set_config('app.crm_import', '', true);
  insert into public.crm_events (deal_id, kind, body, meta)
  values (v_deal, 'lead', v_body, jsonb_build_object('source', v_source));
  return v_deal;
end $$;

grant execute on function public.crm_intake_lead(jsonb) to anon, authenticated;

notify pgrst, 'reload schema';
