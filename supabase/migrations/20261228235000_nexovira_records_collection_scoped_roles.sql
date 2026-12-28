-- Enforce collection-specific least-privilege access to the generic Nexovira records store.
drop policy if exists "Read authorised Nexovira records" on public.nexovira_records;
drop policy if exists "Read public Nexovira records" on public.nexovira_records;
drop policy if exists "Create authorised Nexovira records" on public.nexovira_records;
drop policy if exists "Update authorised Nexovira records" on public.nexovira_records;
drop policy if exists "Delete authorised Nexovira records" on public.nexovira_records;

create policy "Read authorised Nexovira records" on public.nexovira_records for select to authenticated
using (
  is_public = true or owner_id = (select auth.uid())
  or private.nexovira_has_role(array['super_admin','platform_admin'])
  or (private.nexovira_has_role(array['content_manager']) and collection_path = any(array['experts','serviceCategories','siteContent','banners','courses','courseCategories','digitalProducts','instructors','lessons']))
  or (private.nexovira_has_role(array['catalog_manager']) and collection_path = any(array['products','categories','productCategories']))
  or (private.nexovira_has_role(array['academy_manager']) and collection_path = any(array['courses','courseCategories','instructors','lessons','scholarshipApplications','scholarshipPayments']))
  or (private.nexovira_has_role(array['finance_manager']) and collection_path = any(array['orders','orderItems','payments','wallets','walletLedger','walletPayouts','transactions','affiliateCommissions','affiliatePayouts']))
  or (private.nexovira_has_role(array['support_agent']) and collection_path = any(array['users','orders','orderItems','projectRequests','expertApplications','affiliateApplications','reviews','notifications']))
  or (private.nexovira_has_role(array['marketing_manager']) and collection_path = any(array['affiliateOffers','eligibleOffers','affiliateCampaigns','banners','marketingCampaigns']))
  or (private.nexovira_has_role(array['analyst']) and collection_path = any(array['analytics','analyticsSnapshots','auditLogs']))
);
create policy "Read public Nexovira records" on public.nexovira_records for select to anon using (is_public = true);

create policy "Create authorised Nexovira records" on public.nexovira_records for insert to authenticated
with check (
  (owner_id = (select auth.uid()) and is_public = false)
  or private.nexovira_has_role(array['super_admin','platform_admin'])
  or (private.nexovira_has_role(array['content_manager']) and collection_path = any(array['experts','serviceCategories','siteContent','banners','courses','courseCategories','digitalProducts','instructors','lessons']))
  or (private.nexovira_has_role(array['catalog_manager']) and collection_path = any(array['products','categories','productCategories']))
  or (private.nexovira_has_role(array['academy_manager']) and collection_path = any(array['courses','courseCategories','instructors','lessons','scholarshipApplications','scholarshipPayments']))
  or (private.nexovira_has_role(array['finance_manager']) and collection_path = any(array['orders','orderItems','payments','wallets','walletLedger','walletPayouts','transactions','affiliateCommissions','affiliatePayouts']))
  or (private.nexovira_has_role(array['marketing_manager']) and collection_path = any(array['affiliateOffers','eligibleOffers','affiliateCampaigns','banners','marketingCampaigns']))
);

create policy "Update authorised Nexovira records" on public.nexovira_records for update to authenticated
using (
  (owner_id = (select auth.uid()) and is_public = false)
  or private.nexovira_has_role(array['super_admin','platform_admin'])
  or (private.nexovira_has_role(array['content_manager']) and collection_path = any(array['experts','serviceCategories','siteContent','banners','courses','courseCategories','digitalProducts','instructors','lessons']))
  or (private.nexovira_has_role(array['catalog_manager']) and collection_path = any(array['products','categories','productCategories']))
  or (private.nexovira_has_role(array['academy_manager']) and collection_path = any(array['courses','courseCategories','instructors','lessons','scholarshipApplications','scholarshipPayments']))
  or (private.nexovira_has_role(array['finance_manager']) and collection_path = any(array['orders','orderItems','payments','wallets','walletLedger','walletPayouts','transactions','affiliateCommissions','affiliatePayouts']))
  or (private.nexovira_has_role(array['marketing_manager']) and collection_path = any(array['affiliateOffers','eligibleOffers','affiliateCampaigns','banners','marketingCampaigns']))
)
with check (
  (owner_id = (select auth.uid()) and is_public = false)
  or private.nexovira_has_role(array['super_admin','platform_admin'])
  or (private.nexovira_has_role(array['content_manager']) and collection_path = any(array['experts','serviceCategories','siteContent','banners','courses','courseCategories','digitalProducts','instructors','lessons']))
  or (private.nexovira_has_role(array['catalog_manager']) and collection_path = any(array['products','categories','productCategories']))
  or (private.nexovira_has_role(array['academy_manager']) and collection_path = any(array['courses','courseCategories','instructors','lessons','scholarshipApplications','scholarshipPayments']))
  or (private.nexovira_has_role(array['finance_manager']) and collection_path = any(array['orders','orderItems','payments','wallets','walletLedger','walletPayouts','transactions','affiliateCommissions','affiliatePayouts']))
  or (private.nexovira_has_role(array['marketing_manager']) and collection_path = any(array['affiliateOffers','eligibleOffers','affiliateCampaigns','banners','marketingCampaigns']))
);

create policy "Delete authorised Nexovira records" on public.nexovira_records for delete to authenticated
using (
  private.nexovira_has_role(array['super_admin','platform_admin'])
  or (private.nexovira_has_role(array['content_manager']) and collection_path = any(array['experts','serviceCategories','siteContent','banners','courses','courseCategories','digitalProducts','instructors','lessons']))
  or (private.nexovira_has_role(array['catalog_manager']) and collection_path = any(array['products','categories','productCategories']))
  or (private.nexovira_has_role(array['academy_manager']) and collection_path = any(array['courses','courseCategories','instructors','lessons']))
  or (owner_id = (select auth.uid()) and is_public = false)
);
