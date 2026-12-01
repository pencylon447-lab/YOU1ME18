-- YOU&ME — Supabase schema and security setup
-- Run this whole file in Supabase Dashboard > SQL Editor as the project owner.

create extension if not exists pgcrypto;

create table if not exists public.authorized_emails (
  email text primary key check (email = lower(email))
);
insert into public.authorized_emails(email) values
  ('pencylon447@gmail.com'), ('rehanv447@gmail.com')
on conflict (email) do nothing;

create table if not exists public.chat_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  joined_at timestamptz not null default now()
);
create table if not exists public.shared_session (
  id integer primary key check (id = 1),
  active boolean not null default false,
  ended_at timestamptz
);
insert into public.shared_session(id, active) values (1, false) on conflict (id) do nothing;
create table if not exists public.session_presence (
  user_id uuid primary key references public.chat_members(user_id) on delete cascade,
  last_seen_at timestamptz not null default now()
);
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.chat_members(user_id),
  recipient_id uuid not null references public.chat_members(user_id),
  body text not null check (char_length(body) between 1 and 4000),
  created_at timestamptz not null default now(),
  sender_expires_at timestamptz not null default (now() + interval '60 seconds'),
  read_at timestamptz,
  receiver_expires_at timestamptz
);
create index if not exists messages_created_at_idx on public.messages(created_at);
create index if not exists messages_sender_expiry_idx on public.messages(sender_expires_at);
create index if not exists messages_receiver_expiry_idx on public.messages(receiver_expires_at);

-- Only the two addresses listed above can ever create an Auth account.
create or replace function public.register_allowed_member()
returns trigger language plpgsql security definer set search_path = '' as $$
declare normalized_email text;
begin
  normalized_email := lower(coalesce(new.email, ''));
  if not exists (select 1 from public.authorized_emails where email = normalized_email) then
    raise exception 'This email is not invited to YOU&ME.' using errcode = '42501';
  end if;
  insert into public.chat_members(user_id, email) values (new.id, normalized_email)
    on conflict (user_id) do update set email = excluded.email;
  return new;
end;
$$;
drop trigger if exists you_me_auth_member on auth.users;
create trigger you_me_auth_member after insert or update of email on auth.users
for each row execute function public.register_allowed_member();

alter table public.authorized_emails enable row level security;
alter table public.chat_members enable row level security;
alter table public.shared_session enable row level security;
alter table public.session_presence enable row level security;
alter table public.messages enable row level security;

-- Keep sensitive tables inaccessible through direct REST writes; all mutations use RPCs below.
revoke all on public.authorized_emails, public.chat_members, public.session_presence, public.messages from anon, authenticated;
revoke all on public.shared_session from anon, authenticated;
grant select on public.shared_session to authenticated;
create policy "Members can inspect the shared session" on public.shared_session for select to authenticated
using (exists (select 1 from public.chat_members where user_id = auth.uid()));

create or replace function public.begin_shared_session()
returns boolean language plpgsql security definer set search_path = '' as $$
declare present_count integer;
begin
  if not exists (select 1 from public.chat_members where user_id = auth.uid()) then
    raise exception 'This account is not an invited member.' using errcode = '42501';
  end if;
  insert into public.session_presence(user_id, last_seen_at) values (auth.uid(), now())
    on conflict (user_id) do update set last_seen_at = excluded.last_seen_at;
  delete from public.session_presence where last_seen_at < now() - interval '90 seconds';
  select count(*) into present_count from public.session_presence
    where last_seen_at >= now() - interval '90 seconds';
  if present_count = 2 then
    update public.shared_session set active = true, ended_at = null where id = 1;
  end if;
  return (select active from public.shared_session where id = 1);
end;
$$;

create or replace function public.send_message(message_body text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare peer_id uuid; new_id uuid;
begin
  if not exists (select 1 from public.shared_session where id = 1 and active) then
    raise exception 'The shared session is not active. Both people must be signed in.';
  end if;
  if char_length(trim(message_body)) not between 1 and 4000 then
    raise exception 'Messages must contain between 1 and 4000 characters.';
  end if;
  select user_id into peer_id from public.chat_members where user_id <> auth.uid() limit 1;
  if peer_id is null or not exists (select 1 from public.chat_members where user_id = auth.uid()) then
    raise exception 'Only the two invited accounts can send messages.' using errcode = '42501';
  end if;
  insert into public.messages(sender_id, recipient_id, body)
  values (auth.uid(), peer_id, trim(message_body)) returning id into new_id;
  return new_id;
end;
$$;

create or replace function public.mark_message_read(message_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.shared_session where id = 1 and active) then
    raise exception 'The shared session is not active.';
  end if;
  update public.messages set read_at = now(), receiver_expires_at = now() + interval '120 seconds'
  where id = message_id and recipient_id = auth.uid() and read_at is null;
end;
$$;

create or replace function public.end_shared_session()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.chat_members where user_id = auth.uid()) then
    raise exception 'Only an invited member can end this session.' using errcode = '42501';
  end if;
  delete from public.messages;
  delete from public.session_presence;
  update public.shared_session set active = false, ended_at = now() where id = 1;
end;
$$;

-- Called by a scheduled database job. Unread receiver copies remain until opened;
-- once read, the message is physically deleted after both user-specific lifetimes end.
create or replace function public.delete_expired_messages()
returns integer language plpgsql security definer set search_path = '' as $$
declare removed integer;
begin
  delete from public.messages
  where sender_expires_at <= now() and receiver_expires_at is not null and receiver_expires_at <= now();
  get diagnostics removed = row_count;
  return removed;
end;
$$;

revoke all on function public.begin_shared_session() from public, anon;
revoke all on function public.send_message(text) from public, anon;
revoke all on function public.mark_message_read(uuid) from public, anon;
revoke all on function public.end_shared_session() from public, anon;
revoke all on function public.delete_expired_messages() from public, anon, authenticated;
grant execute on function public.begin_shared_session() to authenticated;
grant execute on function public.send_message(text) to authenticated;
grant execute on function public.mark_message_read(uuid) to authenticated;
grant execute on function public.end_shared_session() to authenticated;

-- Supabase Realtime is used for chat and session-end notifications.
do $$ begin
  alter publication supabase_realtime add table public.messages;
exception when duplicate_object then null;
when undefined_object then raise notice 'Enable Realtime publication and add public.messages manually.';
end $$;
do $$ begin
  alter publication supabase_realtime add table public.shared_session;
exception when duplicate_object then null;
when undefined_object then raise notice 'Enable Realtime publication and add public.shared_session manually.';
end $$;

-- Enable pg_cron in Database > Extensions if needed, then schedule this one-minute cleanup:
-- select cron.schedule('you-me-expired-message-cleanup', '* * * * *', 'select public.delete_expired_messages()');
