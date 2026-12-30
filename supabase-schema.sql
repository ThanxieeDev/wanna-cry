-- Run in Supabase SQL Editor. The service role key must stay server-side.
create table if not exists public.whatsapp_auth (
  id text primary key,
  ciphertext text not null,
  iv text not null,
  auth_tag text not null,
  updated_at timestamptz not null default now()
);

alter table public.whatsapp_auth enable row level security;

-- No public/anon policies are intentionally created. The backend uses service role.
create index if not exists whatsapp_auth_updated_at_idx
  on public.whatsapp_auth (updated_at);

-- Private object bucket for bot media/assets. The service-role key is backend-only.
insert into storage.buckets (id, name, public, file_size_limit)
values ('thanxiee-assets', 'thanxiee-assets', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = 52428800;

-- Baileys 7 custom auth-store writes: atomically upsert and delete Signal keys.
-- The API supplies already-encrypted rows; this function never sees plaintext auth data.
create or replace function public.write_wanna_cry_auth_rows(p_rows jsonb default '[]'::jsonb, p_delete_ids text[] default array[]::text[])
returns void language plpgsql security definer set search_path = public as $$
begin
  if jsonb_typeof(coalesce(p_rows, '[]'::jsonb)) <> 'array' then
    raise exception 'p_rows must be a JSON array';
  end if;

  insert into public.whatsapp_auth(id, ciphertext, iv, auth_tag)
  select row_data.id, row_data.ciphertext, row_data.iv, row_data.auth_tag
  from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb)) as row_data(
    id text, ciphertext text, iv text, auth_tag text
  )
  where row_data.id is not null and row_data.ciphertext is not null
    and row_data.iv is not null and row_data.auth_tag is not null
  on conflict (id) do update set
    ciphertext = excluded.ciphertext,
    iv = excluded.iv,
    auth_tag = excluded.auth_tag;

  if coalesce(array_length(p_delete_ids, 1), 0) > 0 then
    delete from public.whatsapp_auth where id = any(p_delete_ids);
  end if;
end;
$$;
revoke all on function public.write_wanna_cry_auth_rows(jsonb, text[]) from public, anon, authenticated;
grant execute on function public.write_wanna_cry_auth_rows(jsonb, text[]) to service_role;

create or replace function public.touch_whatsapp_auth_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists whatsapp_auth_touch_updated_at on public.whatsapp_auth;
create trigger whatsapp_auth_touch_updated_at
before update on public.whatsapp_auth
for each row execute function public.touch_whatsapp_auth_updated_at();

-- WANNA CRY VIP security. Passcodes are stored as keyed HMAC hashes only.
create table if not exists public.vip_passcodes (
  code_hash text primary key,
  target_jid text not null,
  expires_at timestamptz not null,
  session_minutes integer not null check (session_minutes between 1 and 525600),
  uses integer not null default 0 check (uses >= 0),
  max_uses integer not null default 1 check (max_uses = 1),
  revoked_at timestamptz,
  created_by text not null,
  created_at timestamptz not null default now()
);

alter table public.vip_passcodes drop constraint if exists vip_passcodes_session_minutes_check;
alter table public.vip_passcodes add constraint vip_passcodes_session_minutes_check check (session_minutes between 1 and 525600);

create table if not exists public.vip_sessions (
  jid text primary key,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.vip_login_attempts (
  jid text primary key,
  window_started_at timestamptz not null default now(),
  attempts integer not null default 0 check (attempts >= 0)
);

alter table public.vip_passcodes enable row level security;
alter table public.vip_sessions enable row level security;
alter table public.vip_login_attempts enable row level security;

create or replace function public.redeem_wanna_cry_vip_code(p_code_hash text, p_target_jid text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_attempts integer;
  v_passcode public.vip_passcodes%rowtype;
begin
  if p_target_jid is null or length(p_target_jid) < 12 or length(p_target_jid) > 40 then
    return false;
  end if;

  insert into public.vip_login_attempts (jid, window_started_at, attempts)
  values (p_target_jid, now(), 0)
  on conflict (jid) do nothing;

  update public.vip_login_attempts
  set window_started_at = case
        when window_started_at < now() - interval '1 hour' then now()
        else window_started_at
      end,
      attempts = case
        when window_started_at < now() - interval '1 hour' then 0
        else attempts
      end
  where jid = p_target_jid;

  select attempts into v_attempts
  from public.vip_login_attempts
  where jid = p_target_jid
  for update;

  if v_attempts >= 5 then
    return false;
  end if;

  update public.vip_login_attempts set attempts = attempts + 1 where jid = p_target_jid;

  select * into v_passcode
  from public.vip_passcodes
  where code_hash = p_code_hash
    and target_jid = p_target_jid
    and expires_at > now()
    and revoked_at is null
    and uses < max_uses
  for update;

  if not found then
    return false;
  end if;

  update public.vip_passcodes set uses = uses + 1 where code_hash = p_code_hash;

  insert into public.vip_sessions (jid, expires_at, updated_at)
  values (p_target_jid, now() + make_interval(mins => v_passcode.session_minutes), now())
  on conflict (jid) do update
    set expires_at = excluded.expires_at,
        updated_at = now();

  update public.vip_login_attempts set attempts = 0, window_started_at = now() where jid = p_target_jid;
  return true;
end;
$$;

revoke all on function public.redeem_wanna_cry_vip_code(text, text) from public, anon, authenticated;
grant execute on function public.redeem_wanna_cry_vip_code(text, text) to service_role;


-- Durable VIP membership register, expiry tracking and once-only notifications.
create table if not exists public.vip_members (
  jid text primary key,
  display_name text,
  status text not null default 'active' check (status in ('active','expired','revoked')),
  joined_at timestamptz not null default now(),
  expires_at timestamptz not null,
  last_notified_3d_at timestamptz,
  expired_notified_at timestamptz,
  three_day_claimed_at timestamptz,
  expiry_claimed_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.vip_members add column if not exists three_day_claimed_at timestamptz;
alter table public.vip_members add column if not exists expiry_claimed_at timestamptz;
alter table public.vip_members enable row level security;
create index if not exists vip_members_expiry_idx on public.vip_members(status, expires_at);

-- Keep the register in sync whenever the one-time passcode is redeemed.
create or replace function public.sync_wanna_cry_vip_member()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.vip_members(jid, status, expires_at, joined_at, updated_at)
  values (new.jid, 'active', new.expires_at, now(), now())
  on conflict (jid) do update set
    status = 'active', expires_at = excluded.expires_at,
    last_notified_3d_at = null, expired_notified_at = null, three_day_claimed_at = null, expiry_claimed_at = null, updated_at = now();
  return new;
end;
$$;
drop trigger if exists vip_session_sync_member on public.vip_sessions;
create trigger vip_session_sync_member after insert or update of expires_at on public.vip_sessions
for each row execute function public.sync_wanna_cry_vip_member();

-- Atomically lease due reminders. Successful sends are marked separately so a crash
-- after claiming a notice can be retried after the 30-minute lease expires.
create or replace function public.claim_wanna_cry_vip_expiry_notifications()
returns table(jid text, expires_at timestamptz, notice_type text)
language plpgsql security definer set search_path = public as $$
begin
  return query
  with due_three_days as (
    update public.vip_members m set three_day_claimed_at = now(), updated_at = now()
    where m.status = 'active' and m.expires_at > now()
      and m.expires_at <= now() + interval '3 days'
      and m.last_notified_3d_at is null
      and (m.three_day_claimed_at is null or m.three_day_claimed_at < now() - interval '30 minutes')
    returning m.jid, m.expires_at, 'three_days'::text as notice_type
  ), due_expired as (
    update public.vip_members m set expiry_claimed_at = now(), updated_at = now()
    where m.status = 'active' and m.expires_at <= now() and m.expired_notified_at is null
      and (m.expiry_claimed_at is null or m.expiry_claimed_at < now() - interval '30 minutes')
    returning m.jid, m.expires_at, 'expired'::text as notice_type
  )
  select * from due_three_days union all select * from due_expired;
end;
$$;
revoke all on function public.claim_wanna_cry_vip_expiry_notifications() from public, anon, authenticated;
grant execute on function public.claim_wanna_cry_vip_expiry_notifications() to service_role;

create or replace function public.complete_wanna_cry_vip_expiry_notification(p_jid text, p_notice_type text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_notice_type = 'three_days' then
    update public.vip_members set last_notified_3d_at = now(), three_day_claimed_at = null, updated_at = now() where jid = p_jid;
  elsif p_notice_type = 'expired' then
    update public.vip_members set status = 'expired', expired_notified_at = now(), expiry_claimed_at = null, updated_at = now() where jid = p_jid;
  end if;
end;
$$;
revoke all on function public.complete_wanna_cry_vip_expiry_notification(text, text) from public, anon, authenticated;
grant execute on function public.complete_wanna_cry_vip_expiry_notification(text, text) to service_role;

-- Backfill any VIP sessions created before the register migration.
insert into public.vip_members(jid, status, expires_at)
select jid, 'active', expires_at
from public.vip_sessions
on conflict (jid) do update set expires_at = excluded.expires_at,
  status = case when excluded.expires_at > now() then 'active' else 'expired' end,
  updated_at = now();

-- If WhatsApp delivery fails, make the notice eligible for the next sweep.
create or replace function public.release_wanna_cry_vip_expiry_notification(p_jid text, p_notice_type text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_notice_type = 'three_days' then
    update public.vip_members set three_day_claimed_at = null, updated_at = now() where jid = p_jid;
  elsif p_notice_type = 'expired' then
    update public.vip_members set expiry_claimed_at = null, updated_at = now() where jid = p_jid;
  end if;
end;
$$;
revoke all on function public.release_wanna_cry_vip_expiry_notification(text, text) from public, anon, authenticated;
grant execute on function public.release_wanna_cry_vip_expiry_notification(text, text) to service_role;

-- Multi-user WhatsApp session registry. Each account gets a stable, isolated auth namespace.
create table if not exists public.bot_sessions (
  session_id text primary key check (session_id ~ '^wa_[a-f0-9]{40}$'),
  phone_number text not null unique check (phone_number ~ '^[0-9]{8,15}$'),
  status text not null default 'pairing' check (status in ('pairing','connecting','online','offline','paused','logged_out','lease_lost','removed')),
  created_at timestamptz not null default now(),
  connected_at timestamptz,
  disconnected_at timestamptz,
  last_seen_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.bot_sessions drop constraint if exists bot_sessions_status_check;
alter table public.bot_sessions add constraint bot_sessions_status_check check (status in ('pairing','connecting','online','offline','paused','logged_out','lease_lost','removed'));
alter table public.bot_sessions enable row level security;
create index if not exists bot_sessions_status_idx on public.bot_sessions(status, updated_at desc);

-- Per-paired-account group policies: moderation settings never leak between sessions.
create table if not exists public.bot_group_settings (
  session_id text not null references public.bot_sessions(session_id) on delete cascade,
  group_jid text not null check (group_jid like '%@g.us'),
  setting_key text not null check (length(setting_key) between 1 and 64),
  setting_value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (session_id, group_jid, setting_key)
);
alter table public.bot_group_settings enable row level security;
create index if not exists bot_group_settings_session_group_idx
  on public.bot_group_settings(session_id, group_jid);

-- Per-paired-account runtime preferences (prefix, mode, autoread, autoreply, etc.).
create table if not exists public.bot_session_settings (
  session_id text not null references public.bot_sessions(session_id) on delete cascade,
  setting_key text not null check (length(setting_key) between 1 and 64),
  setting_value jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (session_id, setting_key)
);
alter table public.bot_session_settings enable row level security;

-- A durable lease prevents the same WhatsApp account from running on two Render instances.
create table if not exists public.bot_session_leases (
  session_id text primary key check (session_id ~ '^wa_[a-f0-9]{40}$'),
  owner_instance_id text not null,
  lease_expires_at timestamptz not null,
  updated_at timestamptz not null default now()
);
alter table public.bot_session_leases enable row level security;

create or replace function public.claim_wanna_cry_session_lease(p_session_id text, p_instance_id text, p_lease_seconds integer default 90)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_claimed boolean := false;
begin
  if p_session_id is null or p_session_id !~ '^wa_[a-f0-9]{40}$' or p_instance_id is null or length(p_instance_id) > 200 or p_lease_seconds < 30 or p_lease_seconds > 300 then
    return false;
  end if;
  insert into public.bot_session_leases(session_id, owner_instance_id, lease_expires_at, updated_at)
  values (p_session_id, p_instance_id, now() + make_interval(secs => p_lease_seconds), now())
  on conflict (session_id) do update set owner_instance_id = excluded.owner_instance_id,
    lease_expires_at = excluded.lease_expires_at, updated_at = now()
  where public.bot_session_leases.lease_expires_at < now()
     or public.bot_session_leases.owner_instance_id = p_instance_id
  returning true into v_claimed;
  return coalesce(v_claimed, false);
end;
$$;

create or replace function public.renew_wanna_cry_session_lease(p_session_id text, p_instance_id text, p_lease_seconds integer default 90)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_renewed boolean := false;
begin
  if p_lease_seconds < 30 or p_lease_seconds > 300 then return false; end if;
  update public.bot_session_leases set lease_expires_at = now() + make_interval(secs => p_lease_seconds), updated_at = now()
  where session_id = p_session_id and owner_instance_id = p_instance_id and lease_expires_at > now()
  returning true into v_renewed;
  return coalesce(v_renewed, false);
end;
$$;

create or replace function public.release_wanna_cry_session_lease(p_session_id text, p_instance_id text)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_released boolean := false;
begin
  delete from public.bot_session_leases where session_id = p_session_id and owner_instance_id = p_instance_id
  returning true into v_released;
  return coalesce(v_released, false);
end;
$$;

revoke all on function public.claim_wanna_cry_session_lease(text,text,integer) from public, anon, authenticated;
revoke all on function public.renew_wanna_cry_session_lease(text,text,integer) from public, anon, authenticated;
revoke all on function public.release_wanna_cry_session_lease(text,text) from public, anon, authenticated;
grant execute on function public.claim_wanna_cry_session_lease(text,text,integer) to service_role;
grant execute on function public.renew_wanna_cry_session_lease(text,text,integer) to service_role;
grant execute on function public.release_wanna_cry_session_lease(text,text) to service_role;

-- Contacts learned from WhatsApp history and contact updates, isolated by paired session.
create table if not exists public.bot_sticker_packs (
  session_id text not null references public.bot_sessions(session_id) on delete cascade,
  pack_id uuid not null default gen_random_uuid(),
  name text not null,
  author text not null default 'THANXIEE DEV',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (session_id, pack_id),
  unique (session_id, name)
);

create table if not exists public.bot_sticker_items (
  session_id text not null,
  item_id uuid not null default gen_random_uuid(),
  pack_id uuid not null,
  storage_path text not null,
  emoji text not null default '🙂',
  sha256 text not null,
  created_at timestamptz not null default now(),
  primary key (session_id, item_id),
  foreign key (session_id, pack_id) references public.bot_sticker_packs(session_id, pack_id) on delete cascade
);

create index if not exists bot_sticker_items_pack_idx on public.bot_sticker_items(session_id, pack_id, created_at);
alter table public.bot_sticker_packs enable row level security;
alter table public.bot_sticker_items enable row level security;

create table if not exists public.bot_contacts (
  session_id text not null references public.bot_sessions(session_id) on delete cascade,
  jid text not null,
  phone_number text,
  lid text,
  full_name text,
  notify text,
  updated_at timestamptz not null default now(),
  primary key (session_id, jid)
);
alter table public.bot_contacts enable row level security;
create index if not exists bot_contacts_name_idx on public.bot_contacts(session_id, full_name);

-- Durable reminders are claimed atomically by the active session lease owner.
create table if not exists public.bot_reminders (
  id bigint generated always as identity primary key,
  session_id text not null references public.bot_sessions(session_id) on delete cascade,
  target_jid text not null,
  reminder_text text not null check (length(reminder_text) between 1 and 1000),
  due_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending','sending','sent','failed','cancelled')),
  created_by text,
  attempts integer not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sent_at timestamptz
);
alter table public.bot_reminders enable row level security;
create index if not exists bot_reminders_due_idx on public.bot_reminders(session_id, status, due_at);

create or replace function public.claim_wanna_cry_due_reminders(p_session_id text, p_limit integer default 10)
returns setof public.bot_reminders language plpgsql security definer set search_path = public as $$
begin
  if p_session_id is null or p_session_id !~ '^wa_[a-f0-9]{40}$' then return; end if;
  return query
  with due as (
    select id from public.bot_reminders
    where session_id = p_session_id and ((status = 'pending' and due_at <= now()) or (status = 'sending' and updated_at < now() - interval '2 minutes'))
    order by due_at asc limit least(greatest(coalesce(p_limit, 10), 1), 50) for update skip locked
  )
  update public.bot_reminders r set status = 'sending', updated_at = now()
  from due where r.id = due.id
  returning r.*;
end;
$$;
revoke all on function public.claim_wanna_cry_due_reminders(text, integer) from public, anon, authenticated;
grant execute on function public.claim_wanna_cry_due_reminders(text, integer) to service_role;

-- Append-only lifecycle history for owner operations and incident review.
create table if not exists public.bot_session_events (
  id bigint generated always as identity primary key,
  session_id text not null,
  phone_number text not null,
  previous_status text,
  new_status text not null,
  occurred_at timestamptz not null default now()
);
alter table public.bot_session_events enable row level security;
create index if not exists bot_session_events_session_time_idx on public.bot_session_events(session_id, occurred_at desc);

create or replace function public.record_wanna_cry_session_event()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into public.bot_session_events(session_id, phone_number, previous_status, new_status)
    values (new.session_id, new.phone_number, null, new.status);
  elsif old.status is distinct from new.status then
    insert into public.bot_session_events(session_id, phone_number, previous_status, new_status)
    values (new.session_id, new.phone_number, old.status, new.status);
  end if;
  return new;
end;
$$;
drop trigger if exists bot_session_status_event on public.bot_sessions;
create trigger bot_session_status_event after insert or update of status on public.bot_sessions
for each row execute function public.record_wanna_cry_session_event();

-- Separate dashboard Chat Centre. The dashboard is deployed independently from the bot.
create table if not exists public.chat_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'THANXIEE User',
  username text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.chat_profiles enable row level security;

create or replace function public.handle_new_chat_profile()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_username text;
begin
  v_username := nullif(lower(regexp_replace(coalesce(new.raw_user_meta_data->>'username',''), '[^a-z0-9_]', '', 'g')), '');
  if v_username is not null and exists (select 1 from public.chat_profiles where username = v_username) then
    v_username := null;
  end if;
  insert into public.chat_profiles(user_id, display_name, username)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data->>'display_name',''), split_part(coalesce(new.email,''),'@',1), 'THANXIEE User'),
    v_username
  ) on conflict (user_id) do nothing;
  return new;
end;
$$;

-- Backfill users who already existed before this trigger was installed.
insert into public.chat_profiles(user_id, display_name, username)
select u.id,
       coalesce(nullif(u.raw_user_meta_data->>'display_name',''), split_part(coalesce(u.email,''),'@',1), 'THANXIEE User'),
       null
from auth.users u
on conflict (user_id) do nothing;
drop trigger if exists on_auth_user_created_chat_profile on auth.users;
create trigger on_auth_user_created_chat_profile after insert on auth.users
for each row execute function public.handle_new_chat_profile();

create table if not exists public.chat_conversations (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'direct' check (kind in ('direct','group')),
  title text,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.chat_members (
  conversation_id uuid not null references public.chat_conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('member','admin')),
  joined_at timestamptz not null default now(),
  primary key (conversation_id,user_id)
);
create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.chat_conversations(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 10000),
  message_type text not null default 'text' check (message_type in ('text','poll','system')),
  reply_to uuid references public.chat_messages(id) on delete set null,
  forwarded_from uuid references public.chat_messages(id) on delete set null,
  mentions uuid[] not null default '{}',
  edited_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists chat_messages_conversation_time_idx on public.chat_messages(conversation_id,created_at);
create table if not exists public.chat_message_receipts (
  message_id uuid not null references public.chat_messages(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'sent' check (status in ('sent','delivered','read')),
  updated_at timestamptz not null default now(),
  primary key (message_id,user_id)
);
create table if not exists public.chat_polls (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null unique references public.chat_messages(id) on delete cascade,
  question text not null check (char_length(question) between 1 and 500),
  options jsonb not null check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) between 2 and 10),
  closes_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists public.chat_poll_votes (
  poll_id uuid not null references public.chat_polls(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  option_index integer not null check (option_index between 0 and 9),
  created_at timestamptz not null default now(),
  primary key (poll_id,user_id)
);

alter table public.chat_conversations enable row level security;
alter table public.chat_members enable row level security;
alter table public.chat_messages enable row level security;
alter table public.chat_message_receipts enable row level security;
alter table public.chat_polls enable row level security;
alter table public.chat_poll_votes enable row level security;
-- No anon/authenticated table policies: all chat operations pass through the bot API,
-- which verifies the Supabase user JWT and enforces conversation membership.

create or replace function public.touch_chat_conversation_updated_at()
returns trigger language plpgsql as $$ begin new.updated_at = now(); return new; end; $$;
drop trigger if exists chat_conversation_touch on public.chat_conversations;
create trigger chat_conversation_touch before update on public.chat_conversations
for each row execute function public.touch_chat_conversation_updated_at();


-- Backfill chat profiles for users who existed before the profile trigger was installed.
insert into public.chat_profiles(user_id, display_name)
select id, coalesce(nullif(raw_user_meta_data->>'display_name',''), split_part(coalesce(email,''),'@',1), 'THANXIEE User')
from auth.users
on conflict (user_id) do nothing;

-- Enable realtime message updates where Supabase Realtime is available.
do $$ begin
  alter publication supabase_realtime add table public.chat_messages;
exception when duplicate_object then null;
when undefined_object then null;
end $$;


-- Link a public pairing request to the signed-in dashboard account after WhatsApp pairing.
alter table public.bot_sessions add column if not exists owner_user_id uuid references auth.users(id) on delete set null;
alter table public.bot_sessions add column if not exists claim_token_hash text;
alter table public.bot_sessions add column if not exists claim_token_expires_at timestamptz;
alter table public.bot_sessions add column if not exists claimed_at timestamptz;
create index if not exists bot_sessions_owner_user_idx on public.bot_sessions(owner_user_id, created_at desc);


-- Multi-host registry: no 100-host cap; up to 500 records are listed per request.
create table if not exists public.bot_servers (
 server_id text primary key,name text not null,region text not null default 'unknown',base_url text,
 status text not null default 'offline' check(status in ('online','offline','busy','unhealthy')),
 session_count integer not null default 0 check(session_count>=0),online_sessions integer not null default 0 check(online_sessions>=0),
 session_capacity integer not null default 1 check(session_capacity between 1 and 500),
 cpu_percent numeric,memory_total_bytes bigint,memory_used_bytes bigint,uptime_seconds bigint,latency_ms numeric,
 last_seen_at timestamptz,last_error text,metadata jsonb not null default '{}'::jsonb,
 created_at timestamptz not null default now(),updated_at timestamptz not null default now()
);
create index if not exists bot_servers_status_seen_idx on public.bot_servers(status,last_seen_at desc);
create index if not exists bot_servers_region_idx on public.bot_servers(region);
alter table public.bot_servers enable row level security;
create table if not exists public.bot_server_events (
 id bigint generated always as identity primary key,server_id text not null,event_type text not null,
 previous_status text,new_status text,region text,session_count integer,details jsonb not null default '{}'::jsonb,
 occurred_at timestamptz not null default now()
);
create index if not exists bot_server_events_server_time_idx on public.bot_server_events(server_id,occurred_at desc);
alter table public.bot_server_events enable row level security;
create or replace function public.log_wanna_cry_server_event()
returns trigger language plpgsql security definer set search_path=public as $$
begin
 if tg_op='INSERT' then
  insert into public.bot_server_events(server_id,event_type,new_status,region,session_count,details)
  values(new.server_id,'registered',new.status,new.region,new.session_count,jsonb_build_object('name',new.name));
 elsif old.status is distinct from new.status or old.region is distinct from new.region or old.session_count is distinct from new.session_count then
  insert into public.bot_server_events(server_id,event_type,previous_status,new_status,region,session_count,details)
  values(new.server_id,'updated',old.status,new.status,new.region,new.session_count,jsonb_build_object('previous_region',old.region,'previous_session_count',old.session_count));
 end if;
 new.updated_at=now();return new;
end;$$;
drop trigger if exists bot_servers_log_events on public.bot_servers;
create trigger bot_servers_log_events before insert or update on public.bot_servers for each row execute function public.log_wanna_cry_server_event();
revoke all on public.bot_servers,public.bot_server_events from public,anon,authenticated;
grant select,insert,update on public.bot_servers to service_role;
grant select,insert on public.bot_server_events to service_role;
grant usage,select on sequence public.bot_server_events_id_seq to service_role;

-- Attribute each paired WhatsApp account to its current host for server dashboards.
alter table public.bot_sessions add column if not exists server_id text;
create index if not exists bot_sessions_server_status_idx on public.bot_sessions(server_id,status);
