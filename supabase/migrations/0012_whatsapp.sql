-- WhatsApp (Wazzup): переписка в карточке сделки, входящие создают сделки

alter table public.crm_contacts add column if not exists wa_unread int not null default 0;
alter table public.crm_contacts add column if not exists wa_last_at timestamptz;

create table public.crm_messages (
  id          uuid primary key default gen_random_uuid(),
  wz_id       text unique,                      -- id сообщения в Wazzup
  contact_id  uuid not null references public.crm_contacts(id) on delete cascade,
  chat_id     text not null,                    -- номер без «+»
  direction   text not null check (direction in ('in', 'out')),
  kind        text not null default 'text',
  body        text,
  content_url text,
  status      text,
  author      text,
  user_id     uuid references public.users(id),
  created_at  timestamptz not null default now()
);
create index crm_messages_contact_idx on public.crm_messages (contact_id, created_at);

alter table public.crm_messages enable row level security;
-- переписку видит тот, кто видит хотя бы одну сделку этого контакта
create policy crm_messages_select on public.crm_messages for select using (
  (select public.is_manager())
  or exists (select 1 from public.crm_deals d where d.contact_id = crm_messages.contact_id and d.deleted_at is null)
);

-- секреты интеграций: читаются только функциями
create table public.crm_secrets (key text primary key, value text not null);
alter table public.crm_secrets enable row level security;
insert into public.crm_secrets (key, value)
values ('wazzup_webhook', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
on conflict (key) do nothing;

-- адрес для вебхука отдаём только админу (он передаётся в Wazzup при подключении)
create or replace function public.crm_wa_webhook_secret() returns text
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_role('admin') then raise exception 'NO_RIGHTS'; end if;
  return (select value from public.crm_secrets where key = 'wazzup_webhook');
end $$;
revoke all on function public.crm_wa_webhook_secret() from public, anon;
grant execute on function public.crm_wa_webhook_secret() to authenticated;

-- ===== Входящие события Wazzup =====
create or replace function public.crm_wa_incoming(p_secret text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  m jsonb;
  v_chat text; v_phone text; v_inbound boolean; v_echo boolean;
  v_contact uuid; v_deal uuid; v_pipeline uuid; v_stage uuid; v_name text; v_text text;
  n_msg int := 0; n_new int := 0;
begin
  if p_secret is null or p_secret is distinct from (select value from public.crm_secrets where key = 'wazzup_webhook') then
    raise exception 'NO_RIGHTS';
  end if;
  if pg_column_size(p) > 400000 then raise exception 'TOO_BIG'; end if;

  for m in select * from jsonb_array_elements(coalesce(p->'messages', '[]'::jsonb)) loop
    continue when coalesce(m->>'chatType', '') <> 'whatsapp' or m->>'messageId' is null;
    v_chat := regexp_replace(coalesce(m->>'chatId', ''), '\D', '', 'g');
    continue when v_chat !~ '^\d{10,15}$';
    v_phone := '+' || v_chat;
    v_inbound := coalesce(m->>'status', '') = 'inbound';
    v_echo := coalesce((m->>'isEcho')::boolean, false);
    continue when not v_inbound and not v_echo;
    v_text := left(m->>'text', 8000);

    if coalesce((m->>'isDeleted')::boolean, false) then
      update public.crm_messages set body = '(сообщение удалено)', content_url = null where wz_id = m->>'messageId';
      continue;
    end if;
    if exists (select 1 from public.crm_messages where wz_id = m->>'messageId') then
      update public.crm_messages set body = coalesce(v_text, body) where wz_id = m->>'messageId';
      continue;
    end if;

    select id into v_contact from public.crm_contacts
    where phone = v_phone or phone2 = v_phone order by created_at limit 1;

    -- исходящее с телефона/из amo незнакомому номеру нас не интересует
    continue when v_contact is null and not v_inbound;

    if v_contact is null then
      v_name := left(coalesce(nullif(trim(m->'contact'->>'name'), ''), v_phone), 120);
      insert into public.crm_contacts (name, phone) values (v_name, v_phone) returning id into v_contact;
    end if;

    -- написал клиент без открытой сделки → новая заявка из WhatsApp
    if v_inbound and not exists (
      select 1 from public.crm_deals d join public.crm_stages s on s.id = d.stage_id
      where d.contact_id = v_contact and d.deleted_at is null and s.kind = 'open'
    ) then
      select id into v_pipeline from public.crm_pipelines where amo_id = 11346966;
      if v_pipeline is null then
        select id into v_pipeline from public.crm_pipelines where not is_archived order by sort limit 1;
      end if;
      select id into v_stage from public.crm_stages
      where pipeline_id = v_pipeline and kind = 'open' order by (role = 'new') desc nulls last, sort limit 1;
      select name into v_name from public.crm_contacts where id = v_contact;
      perform set_config('app.crm_import', '1', true);
      insert into public.crm_deals (stage_id, pipeline_id, title, contact_id, source)
      values (v_stage, v_pipeline, v_name, v_contact, jsonb_build_object('form', 'WhatsApp')) returning id into v_deal;
      perform set_config('app.crm_import', '', true);
      insert into public.crm_events (deal_id, kind, body)
      values (v_deal, 'lead', 'Написал в WhatsApp' || coalesce(E'\n' || nullif(left(v_text, 500), ''), ''));
      n_new := n_new + 1;
    end if;

    insert into public.crm_messages (wz_id, contact_id, chat_id, direction, kind, body, content_url, status, author, created_at)
    values (m->>'messageId', v_contact, v_chat, case when v_inbound then 'in' else 'out' end,
            coalesce(nullif(m->>'type', ''), 'text'), v_text, left(m->>'contentUri', 2000),
            m->>'status', left(m->>'authorName', 120),
            coalesce((m->>'dateTime')::timestamptz, now()))
    on conflict (wz_id) do nothing;
    n_msg := n_msg + 1;

    update public.crm_contacts
    set wa_unread = case when v_inbound then wa_unread + 1 else 0 end, wa_last_at = now()
    where id = v_contact;
  end loop;

  for m in select * from jsonb_array_elements(coalesce(p->'statuses', '[]'::jsonb)) loop
    update public.crm_messages
    set status = case when m->>'status' = 'error'
                      then 'error' || coalesce(': ' || nullif(m->'error'->>'error', ''), '')
                      else m->>'status' end
    where wz_id = m->>'messageId' and direction = 'out';
  end loop;

  return jsonb_build_object('messages', n_msg, 'new_deals', n_new);
end $$;
grant execute on function public.crm_wa_incoming(text, jsonb) to anon, authenticated;

-- ===== Исходящее из карточки сделки =====
create or replace function public.crm_wa_log_out(p_contact uuid, p_wz_id text, p_chat text, p_text text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.me_id() is null then raise exception 'NO_RIGHTS'; end if;
  if not (public.is_manager() or exists (
    select 1 from public.crm_deals d where d.contact_id = p_contact and d.deleted_at is null and public.can_see_deal(d)
  )) then raise exception 'NO_RIGHTS'; end if;
  insert into public.crm_messages (wz_id, contact_id, chat_id, direction, kind, body, status, author, user_id)
  values (p_wz_id, p_contact, p_chat, 'out', 'text', left(p_text, 8000), 'sent',
          (select name from public.users where id = public.me_id()), public.me_id())
  on conflict (wz_id) do nothing;
  update public.crm_contacts set wa_unread = 0, wa_last_at = now() where id = p_contact;
end $$;
revoke all on function public.crm_wa_log_out(uuid, text, text, text) from public, anon;
grant execute on function public.crm_wa_log_out(uuid, text, text, text) to authenticated;

create or replace function public.crm_wa_mark_read(p_contact uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.me_id() is null then raise exception 'NO_RIGHTS'; end if;
  if not (public.is_manager() or exists (
    select 1 from public.crm_deals d where d.contact_id = p_contact and d.deleted_at is null and public.can_see_deal(d)
  )) then return; end if;
  update public.crm_contacts set wa_unread = 0 where id = p_contact and wa_unread > 0;
end $$;
revoke all on function public.crm_wa_mark_read(uuid) from public, anon;
grant execute on function public.crm_wa_mark_read(uuid) to authenticated;

notify pgrst, 'reload schema';
