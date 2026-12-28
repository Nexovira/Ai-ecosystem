-- Supabase-backed replacement for legacy document collections and file storage.
create table if not exists public.nexovira_records (
  id uuid primary key default gen_random_uuid(),
  collection_path text not null check (length(collection_path) between 1 and 500),
  record_id text not null check (length(record_id) between 1 and 250),
  owner_id uuid references auth.users(id) on delete set null,
  is_public boolean not null default false,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(collection_path, record_id)
);
create index if not exists nexovira_records_collection_idx on public.nexovira_records(collection_path);
create index if not exists nexovira_records_owner_idx on public.nexovira_records(owner_id);
create index if not exists nexovira_records_public_idx on public.nexovira_records(collection_path, is_public) where is_public;
alter table public.nexovira_records enable row level security;
grant select on public.nexovira_records to anon, authenticated;
grant insert, update, delete on public.nexovira_records to authenticated;
drop policy if exists "Read authorised Nexovira records" on public.nexovira_records;
create policy "Read authorised Nexovira records" on public.nexovira_records for select to authenticated
using (is_public = true or owner_id = (select auth.uid()) or private.nexovira_has_role(array['super_admin','platform_admin','content_manager','catalog_manager','academy_manager','finance_manager','support_agent','marketing_manager','analyst']));
drop policy if exists "Read public Nexovira records" on public.nexovira_records;
create policy "Read public Nexovira records" on public.nexovira_records for select to anon using (is_public = true);
drop policy if exists "Create authorised Nexovira records" on public.nexovira_records;
create policy "Create authorised Nexovira records" on public.nexovira_records for insert to authenticated
with check ((owner_id = (select auth.uid()) and is_public = false) or private.nexovira_has_role(array['super_admin','platform_admin','content_manager','catalog_manager','academy_manager','finance_manager','support_agent','marketing_manager']));
drop policy if exists "Update authorised Nexovira records" on public.nexovira_records;
create policy "Update authorised Nexovira records" on public.nexovira_records for update to authenticated
using ((owner_id = (select auth.uid()) and is_public = false) or private.nexovira_has_role(array['super_admin','platform_admin','content_manager','catalog_manager','academy_manager','finance_manager','support_agent','marketing_manager']))
with check ((owner_id = (select auth.uid()) and is_public = false) or private.nexovira_has_role(array['super_admin','platform_admin','content_manager','catalog_manager','academy_manager','finance_manager','support_agent','marketing_manager']));
drop policy if exists "Delete authorised Nexovira records" on public.nexovira_records;
create policy "Delete authorised Nexovira records" on public.nexovira_records for delete to authenticated
using ((owner_id = (select auth.uid()) and is_public = false) or private.nexovira_has_role(array['super_admin','platform_admin','content_manager','catalog_manager','academy_manager','finance_manager']));
create or replace function public.nexovira_records_touch_updated_at()
returns trigger language plpgsql set search_path = public as $$
begin new.updated_at = now(); return new; end;
$$;
drop trigger if exists nexovira_records_updated_at on public.nexovira_records;
create trigger nexovira_records_updated_at before update on public.nexovira_records for each row execute function public.nexovira_records_touch_updated_at();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
 ('nexovira-public','nexovira-public',true,10485760,array['image/webp','image/jpeg','image/png','image/gif']),
 ('nexovira-private','nexovira-private',false,157286400,array['application/pdf','application/epub+zip','application/zip','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document','video/mp4','audio/mpeg','text/plain','application/json'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists "Public Nexovira assets are readable" on storage.objects;
create policy "Public Nexovira assets are readable" on storage.objects for select to anon, authenticated using (bucket_id = 'nexovira-public');
drop policy if exists "Nexovira admins upload public assets" on storage.objects;
create policy "Nexovira admins upload public assets" on storage.objects for insert to authenticated with check (bucket_id = 'nexovira-public' and private.nexovira_has_role(array['super_admin','platform_admin','content_manager','catalog_manager','academy_manager']));
drop policy if exists "Nexovira admins update public assets" on storage.objects;
create policy "Nexovira admins update public assets" on storage.objects for update to authenticated using (bucket_id = 'nexovira-public' and private.nexovira_has_role(array['super_admin','platform_admin','content_manager','catalog_manager','academy_manager'])) with check (bucket_id = 'nexovira-public' and private.nexovira_has_role(array['super_admin','platform_admin','content_manager','catalog_manager','academy_manager']));
drop policy if exists "Nexovira admins delete public assets" on storage.objects;
create policy "Nexovira admins delete public assets" on storage.objects for delete to authenticated using (bucket_id = 'nexovira-public' and private.nexovira_has_role(array['super_admin','platform_admin','content_manager','catalog_manager','academy_manager']));
drop policy if exists "Nexovira admins manage private assets" on storage.objects;
create policy "Nexovira admins manage private assets" on storage.objects for all to authenticated using (bucket_id = 'nexovira-private' and private.nexovira_has_role(array['super_admin','platform_admin','content_manager','catalog_manager','academy_manager'])) with check (bucket_id = 'nexovira-private' and private.nexovira_has_role(array['super_admin','platform_admin','content_manager','academy_manager']));
