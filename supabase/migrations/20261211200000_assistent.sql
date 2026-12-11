-- Stemmeassistenten: hukommelse ("husk at …") og forbrug (så prisen kan ses under ⚙️).
create table if not exists public.assistant_memory (
  id uuid primary key default gen_random_uuid(),
  text text not null check (char_length(text) between 1 and 500),
  created_by text,
  created_at timestamptz not null default now()
);
alter table public.assistant_memory enable row level security;
create policy "allowed users all assistant_memory" on public.assistant_memory for all to authenticated
  using (public.is_allowed_user()) with check (public.is_allowed_user());

-- Ét række pr. svar fra modellen (tokens fra OpenAI's usage). Prisen regnes i browseren.
create table if not exists public.assistant_usage (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  model text,
  device text,
  text_in int not null default 0,
  text_cached int not null default 0,
  audio_in int not null default 0,
  audio_cached int not null default 0,
  text_out int not null default 0,
  audio_out int not null default 0
);
alter table public.assistant_usage enable row level security;
create policy "allowed users all assistant_usage" on public.assistant_usage for all to authenticated
  using (public.is_allowed_user()) with check (public.is_allowed_user());
create index if not exists assistant_usage_at on public.assistant_usage (at);
