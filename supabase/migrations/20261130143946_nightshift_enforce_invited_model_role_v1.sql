drop policy if exists ns_profiles_insert on public.ns_profiles;
create policy ns_profiles_insert on public.ns_profiles for insert to authenticated
with check (
 (select auth.uid())=user_id
 and moderation_status='pending'
 and account_type='client'
 and is_public=false
);
drop policy if exists ns_profiles_update on public.ns_profiles;
create policy ns_profiles_update on public.ns_profiles for update to authenticated
using ((select auth.uid())=user_id)
with check (
 (select auth.uid())=user_id
 and moderation_status='pending'
 and is_public=false
 and (
    account_type='client'
    or (account_type='model' and exists(
       select 1 from public.ns_creator_applications a
       where a.user_id=(select auth.uid()) and a.review_status='approved'
    ))
 )
);
comment on table public.ns_profiles is 'Profiles are private on creation. Model designation requires a server-approved creator application. Editing returns public profiles to pending moderation.';
