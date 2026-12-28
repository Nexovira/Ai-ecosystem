-- Keep one SELECT policy on role records while preserving Super Admin-only mutations.
drop policy if exists "Super admins can read all roles" on public.nexovira_user_roles;
drop policy if exists "Super admins can manage roles" on public.nexovira_user_roles;
drop policy if exists "Users can read their own role" on public.nexovira_user_roles;
create policy "Users and super admins can read roles" on public.nexovira_user_roles
for select to authenticated
using (user_id = (select auth.uid()) or private.nexovira_has_role(array['super_admin']));
create policy "Super admins can insert roles" on public.nexovira_user_roles
for insert to authenticated
with check (private.nexovira_has_role(array['super_admin']));
create policy "Super admins can update roles" on public.nexovira_user_roles
for update to authenticated
using (private.nexovira_has_role(array['super_admin']))
with check (private.nexovira_has_role(array['super_admin']));
create policy "Super admins can delete roles" on public.nexovira_user_roles
for delete to authenticated
using (private.nexovira_has_role(array['super_admin']));
