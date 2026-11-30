
create table public.ns_workspaces (
 id uuid primary key default gen_random_uuid(),
 slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{2,49}$'),
 display_name text not null check (length(display_name) between 1 and 100),
 status text not null default 'active' check (status in ('active','suspended')),
 created_at timestamptz not null default now()
);
create table public.ns_workspace_members (
 workspace_id uuid not null references public.ns_workspaces(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 role text not null check (role in ('owner','manager','creator')),
 approved_at timestamptz,
 created_at timestamptz not null default now(),
 primary key (workspace_id,user_id)
);
create index ns_workspace_members_user_idx on public.ns_workspace_members(user_id,workspace_id);
create table public.ns_profiles (
 user_id uuid primary key references auth.users(id) on delete cascade,
 username text not null check (username ~ '^[a-zA-Z0-9_]{3,30}$'),
 account_type text not null default 'client' check (account_type in ('client','model')),
 display_name text not null default '' check (length(display_name)<=80),
 bio text not null default '' check (length(bio)<=2000),
 avatar_path text,
 cover_path text,
 is_public boolean not null default false,
 moderation_status text not null default 'pending' check (moderation_status in ('pending','approved','rejected')),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create unique index ns_profiles_username_unique on public.ns_profiles(lower(username));
create index ns_profiles_public_idx on public.ns_profiles(is_public,moderation_status) where is_public=true;
create table public.ns_creator_applications (
 user_id uuid primary key references auth.users(id) on delete cascade,
 review_status text not null default 'pending' check (review_status in ('pending','approved','rejected')),
 reviewed_at timestamptz,
 created_at timestamptz not null default now()
);
alter table public.ns_workspaces enable row level security;
alter table public.ns_workspace_members enable row level security;
alter table public.ns_profiles enable row level security;
alter table public.ns_creator_applications enable row level security;
create policy ns_workspaces_visible on public.ns_workspaces for select to anon,authenticated using (status='active');
create policy ns_members_own_read on public.ns_workspace_members for select to authenticated using (user_id=(select auth.uid()));
create policy ns_profiles_select on public.ns_profiles for select to anon,authenticated using ((is_public and moderation_status='approved') or (select auth.uid())=user_id);
create policy ns_profiles_insert on public.ns_profiles for insert to authenticated with check ((select auth.uid())=user_id and moderation_status='pending');
create policy ns_profiles_update on public.ns_profiles for update to authenticated using ((select auth.uid())=user_id) with check ((select auth.uid())=user_id and moderation_status='pending');
create policy ns_creator_application_read on public.ns_creator_applications for select to authenticated using ((select auth.uid())=user_id);
revoke all on public.ns_creator_applications from anon,authenticated;
grant select on public.ns_creator_applications to authenticated;
grant select on public.ns_workspaces to anon,authenticated;
grant select on public.ns_workspace_members to authenticated;
grant select,insert,update on public.ns_profiles to authenticated;
grant select on public.ns_profiles to anon;
insert into public.ns_workspaces(slug,display_name) values('kissedbyevie','Kissed by Evie') on conflict(slug) do nothing;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('ns-profile-media','ns-profile-media',false,5242880,array['image/jpeg','image/png','image/webp'])
on conflict(id) do nothing;
create policy ns_profile_objects_read on storage.objects for select to authenticated
using (bucket_id='ns-profile-media' and (storage.foldername(name))[1]=(select auth.uid())::text);
create policy ns_profile_objects_insert on storage.objects for insert to authenticated
with check (bucket_id='ns-profile-media' and (storage.foldername(name))[1]=(select auth.uid())::text);
create policy ns_profile_objects_delete on storage.objects for delete to authenticated
using (bucket_id='ns-profile-media' and (storage.foldername(name))[1]=(select auth.uid())::text);
