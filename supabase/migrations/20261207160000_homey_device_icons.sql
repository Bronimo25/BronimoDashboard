-- Egne ikoner til Homey-enheder (Smarthome → 🎨 Ikoner). Deles mellem alle skærme.
create table if not exists public.homey_device_icons (
  device_id text primary key,
  emoji text not null,
  updated_by text,
  updated_at timestamptz not null default now()
);
alter table public.homey_device_icons enable row level security;
create policy "allowed users all homey_device_icons" on public.homey_device_icons for all to authenticated using (public.is_allowed_user()) with check (public.is_allowed_user());
alter publication supabase_realtime add table public.homey_device_icons;
