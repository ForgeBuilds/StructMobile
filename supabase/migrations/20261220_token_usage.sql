-- Token usage synced across Struct devices (one row per recorded reply).
-- Run this in the Supabase SQL editor (the app only has the anon key).

create table if not exists public.token_usage (
  id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  at timestamptz not null default now(),
  input integer not null default 0,
  output integer not null default 0,
  model text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists token_usage_user_at_idx
  on public.token_usage (user_id, at desc);

alter table public.token_usage enable row level security;

drop policy if exists "token_usage own rows" on public.token_usage;
create policy "token_usage own rows"
  on public.token_usage
  for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
