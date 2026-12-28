-- Version-controlled copy of the Supabase migration applied to project
-- zjbjkjryybvgyxjxmful on 2026-12-28.
create table if not exists public.nexovira_user_roles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('super_admin','platform_admin','content_manager','catalog_manager','academy_manager','finance_manager','support_agent','marketing_manager','analyst')),
  granted_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.nexovira_role_invites (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  role text not null check (role in ('super_admin','platform_admin','content_manager','catalog_manager','academy_manager','finance_manager','support_agent','marketing_manager','analyst')),
  invited_by uuid not null references auth.users(id) on delete restrict,
  status text not null default 'pending' check (status in ('pending','accepted','revoked','expired')),
  expires_at timestamptz not null default (now() + interval '7 days'),
  accepted_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists nexovira_role_invites_one_pending_email on public.nexovira_role_invites (lower(email)) where status = 'pending';
create schema if not exists private;
create or replace function private.nexovira_has_role(required_roles text[])
returns boolean language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.nexovira_user_roles r where r.user_id = (select auth.uid()) and r.role = any(required_roles)); $$;
revoke all on function private.nexovira_has_role(text[]) from public, anon;
grant usage on schema private to authenticated;
grant execute on function private.nexovira_has_role(text[]) to authenticated;
alter table public.nexovira_user_roles enable row level security;
alter table public.nexovira_role_invites enable row level security;
drop policy if exists "Users can read their own role" on public.nexovira_user_roles;
create policy "Users can read their own role" on public.nexovira_user_roles for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "Super admins can read all roles" on public.nexovira_user_roles;
create policy "Super admins can read all roles" on public.nexovira_user_roles for select to authenticated using (private.nexovira_has_role(array['super_admin']));
drop policy if exists "Super admins can manage roles" on public.nexovira_user_roles;
create policy "Super admins can manage roles" on public.nexovira_user_roles for all to authenticated using (private.nexovira_has_role(array['super_admin'])) with check (private.nexovira_has_role(array['super_admin']));
drop policy if exists "Super admins can manage invitations" on public.nexovira_role_invites;
create policy "Super admins can manage invitations" on public.nexovira_role_invites for all to authenticated using (private.nexovira_has_role(array['super_admin'])) with check (private.nexovira_has_role(array['super_admin']));
revoke all on function public.nexovira_has_role(text[]) from public, anon, authenticated;
create or replace function public.nexovira_accept_role_invitation()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare invitation public.nexovira_role_invites%rowtype;
begin
  if new.email is null then return new; end if;
  select * into invitation from public.nexovira_role_invites
  where lower(email) = lower(new.email) and status = 'pending' and expires_at > now()
  order by created_at desc limit 1 for update;
  if found then
    insert into public.nexovira_user_roles (user_id, role, granted_by)
    values (new.id, invitation.role, invitation.invited_by)
    on conflict (user_id) do update set role = excluded.role, granted_by = excluded.granted_by, updated_at = now();
    update public.nexovira_role_invites set status = 'accepted', accepted_user_id = new.id, updated_at = now() where id = invitation.id;
  end if;
  return new;
end;
$$;
revoke all on function public.nexovira_accept_role_invitation() from public, anon, authenticated;
drop trigger if exists on_auth_user_created_accept_nexovira_invite on auth.users;
create trigger on_auth_user_created_accept_nexovira_invite after insert on auth.users for each row execute function public.nexovira_accept_role_invitation();
do $$
declare first_user_id uuid;
begin
  if not exists (select 1 from public.nexovira_user_roles where role = 'super_admin') then
    select id into first_user_id from auth.users where is_anonymous is not true order by created_at asc limit 1;
    if first_user_id is not null then
      insert into public.nexovira_user_roles (user_id, role, granted_by) values (first_user_id, 'super_admin', first_user_id)
      on conflict (user_id) do update set role = 'super_admin', updated_at = now();
    end if;
  end if;
end $$;
grant select on public.nexovira_user_roles to authenticated;
grant select, insert, update, delete on public.nexovira_role_invites to authenticated;
