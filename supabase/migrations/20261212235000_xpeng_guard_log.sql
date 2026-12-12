-- Log over prisvagtens START/STOP (enode action 'guard'), til ladestatistikken på Xpeng-siden.
create table if not exists public.xpeng_guard_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  action text not null check (action in ('START', 'STOP')),
  price numeric(6,3),
  limit_kr numeric(5,2)
);
alter table public.xpeng_guard_log enable row level security;
create policy "allowed users read xpeng_guard_log" on public.xpeng_guard_log for select to authenticated using (public.is_allowed_user());
create index if not exists xpeng_guard_log_at on public.xpeng_guard_log (at);
