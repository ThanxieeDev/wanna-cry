-- WANNA-CRY dashboard administration features
-- Existing workspace and workspace_members tables are preserved.
create table if not exists public.workspace_activity_logs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  actor_user_id uuid references auth.users(id) on delete set null,
  action text not null check (char_length(action) between 1 and 120),
  target_type text,
  target_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists workspace_activity_logs_workspace_created_idx
  on public.workspace_activity_logs (workspace_id, created_at desc);
create index if not exists workspace_activity_logs_actor_created_idx
  on public.workspace_activity_logs (actor_user_id, created_at desc);
alter table public.workspace_activity_logs enable row level security;
drop policy if exists workspace_activity_read_admins on public.workspace_activity_logs;
create policy workspace_activity_read_admins
  on public.workspace_activity_logs for select to authenticated
  using (public.has_workspace_role(workspace_id, array['owner','admin']::text[]));
-- Inserts are performed only by the bot API using the server-side service role.
revoke all on public.workspace_activity_logs from anon, authenticated;
grant select on public.workspace_activity_logs to authenticated;
