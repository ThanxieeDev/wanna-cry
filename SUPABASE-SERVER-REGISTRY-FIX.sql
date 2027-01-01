-- WANNA-CRY THANXIEE: repair the existing multi-server registry table.
-- Run this once in Supabase Dashboard -> SQL Editor.
alter table public.bot_servers
  add column if not exists base_url text;

-- Refresh PostgREST's schema cache so the bot can use the new column immediately.
notify pgrst, 'reload schema';
