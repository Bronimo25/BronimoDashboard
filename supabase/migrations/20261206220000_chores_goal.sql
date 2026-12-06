-- Sparemål: hvert barn kan vælge en belønning, de sparer op til (null = næste belønning).
alter table public.chores_kids
  add column if not exists goal_reward_id uuid references public.chores_rewards(id) on delete set null;
create index if not exists chores_kids_goal_idx on public.chores_kids (goal_reward_id);
