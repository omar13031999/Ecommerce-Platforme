-- Time spent on the platform by each member (mainly the confirmers).
-- The browser calls presence_ping() about once a minute while the tab is visible
-- and the user is active. A ping less than 10 minutes after the previous one
-- extends the open session (short phone calls do not split it); otherwise a new
-- session starts. Rows are only reachable through the SECURITY DEFINER functions.
create table if not exists public.user_presence_sessions (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  started_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create index if not exists user_presence_sessions_user_seen_idx on public.user_presence_sessions (user_id, last_seen_at desc);
create index if not exists user_presence_sessions_started_idx on public.user_presence_sessions (started_at);

alter table public.user_presence_sessions enable row level security;
revoke all on table public.user_presence_sessions from public, anon, authenticated;

create or replace function public.presence_ping()
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  sid bigint;
begin
  if uid is null then
    return;
  end if;
  select id into sid from public.user_presence_sessions
   where user_id = uid and last_seen_at > now() - interval '10 minutes'
   order by last_seen_at desc limit 1
   for update;
  if sid is null then
    insert into public.user_presence_sessions (user_id) values (uid);
  else
    update public.user_presence_sessions set last_seen_at = now() where id = sid;
  end if;
end
$$;

revoke execute on function public.presence_ping() from public, anon;
grant execute on function public.presence_ping() to authenticated;

-- Sessions touching one local (Africa/Algiers) day, for the team activity page.
create or replace function public.team_presence(p_day date)
returns table (user_id uuid, started_at timestamptz, last_seen_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
begin
  if not public.has_permission('team.view') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
  select s.user_id, s.started_at, s.last_seen_at
    from public.user_presence_sessions s
   where s.started_at < (p_day + 1)::timestamp at time zone 'Africa/Algiers'
     and s.last_seen_at >= p_day::timestamp at time zone 'Africa/Algiers'
   order by s.user_id, s.started_at;
end
$$;

revoke execute on function public.team_presence(date) from public, anon;
grant execute on function public.team_presence(date) to authenticated;
