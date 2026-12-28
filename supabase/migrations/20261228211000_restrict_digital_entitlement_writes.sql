-- Prevent authenticated customers from creating or modifying their own purchase entitlements.
-- Trusted server-side operations use the Supabase service role, which bypasses RLS.
create policy "Restrict digital entitlement inserts to trusted roles"
on public.nexovira_records
as restrictive
for insert
to authenticated
with check (
  collection_path <> 'digitalEntitlements'
  or private.nexovira_has_role(array['super_admin', 'platform_admin'])
);

create policy "Restrict digital entitlement updates to trusted roles"
on public.nexovira_records
as restrictive
for update
to authenticated
using (
  collection_path <> 'digitalEntitlements'
  or private.nexovira_has_role(array['super_admin', 'platform_admin'])
)
with check (
  collection_path <> 'digitalEntitlements'
  or private.nexovira_has_role(array['super_admin', 'platform_admin'])
);

create policy "Restrict digital entitlement deletes to trusted roles"
on public.nexovira_records
as restrictive
for delete
to authenticated
using (
  collection_path <> 'digitalEntitlements'
  or private.nexovira_has_role(array['super_admin', 'platform_admin'])
);
