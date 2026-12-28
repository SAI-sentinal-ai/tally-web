-- Tally sync schema. Run once in the Supabase SQL Editor (safe to re-run).
--
-- Every write gets a `rev` from one sequence; devices pull rows with rev > the
-- last rev they saw. A trigger drops updates older than the stored row, so the
-- most recent edit (by `updated`, ms since epoch) wins and retries are harmless.

create sequence if not exists public.tally_sync_rev;

create table if not exists public.tally_sheets (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  text text not null default '',
  created bigint not null,
  updated bigint not null,
  deleted boolean not null default false,
  rev bigint not null default nextval('public.tally_sync_rev')
);
create index if not exists tally_sheets_user_rev on public.tally_sheets (user_id, rev);

create table if not exists public.tally_globals (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  text text not null default '',
  updated bigint not null,
  rev bigint not null default nextval('public.tally_sync_rev')
);

create or replace function public.tally_sync_before_write() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if new.updated < old.updated then
      return null; -- an older edit arrived late: keep the newer one
    end if;
    new.user_id := old.user_id;
  end if;
  new.rev := nextval('public.tally_sync_rev');
  return new;
end
$$;

drop trigger if exists tally_sheets_before_write on public.tally_sheets;
create trigger tally_sheets_before_write before insert or update on public.tally_sheets
  for each row execute function public.tally_sync_before_write();

drop trigger if exists tally_globals_before_write on public.tally_globals;
create trigger tally_globals_before_write before insert or update on public.tally_globals
  for each row execute function public.tally_sync_before_write();

-- Each user sees and writes only their own rows. No delete policy: deletes are soft.
alter table public.tally_sheets enable row level security;
alter table public.tally_globals enable row level security;

drop policy if exists "tally own sheets read" on public.tally_sheets;
drop policy if exists "tally own sheets insert" on public.tally_sheets;
drop policy if exists "tally own sheets update" on public.tally_sheets;
create policy "tally own sheets read" on public.tally_sheets for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "tally own sheets insert" on public.tally_sheets for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "tally own sheets update" on public.tally_sheets for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "tally own globals read" on public.tally_globals;
drop policy if exists "tally own globals insert" on public.tally_globals;
drop policy if exists "tally own globals update" on public.tally_globals;
create policy "tally own globals read" on public.tally_globals for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "tally own globals insert" on public.tally_globals for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "tally own globals update" on public.tally_globals for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

revoke all on public.tally_sheets, public.tally_globals from anon;
grant select, insert, update on public.tally_sheets, public.tally_globals to authenticated;
grant usage on sequence public.tally_sync_rev to authenticated;
