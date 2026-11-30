create table public.ns_model_invites (
 id uuid primary key default gen_random_uuid(),
 token_hash text not null unique check(token_hash ~ '^[0-9a-f]{64}$'),
 workspace_id uuid not null references public.ns_workspaces(id) on delete cascade,
 approved_by uuid not null references auth.users(id),
 approved_telegram_handle text check(approved_telegram_handle is null or length(approved_telegram_handle)<=80),
 expires_at timestamptz not null default (now() + interval '7 days'),
 redeemed_by uuid references auth.users(id),
 redeemed_at timestamptz,
 revoked_at timestamptz,
 created_at timestamptz not null default now(),
 check ((redeemed_at is null and redeemed_by is null) or (redeemed_at is not null and redeemed_by is not null))
);
create index ns_model_invites_workspace_idx on public.ns_model_invites(workspace_id,created_at desc);
create index ns_model_invites_expiry_idx on public.ns_model_invites(expires_at) where redeemed_at is null and revoked_at is null;
alter table public.ns_model_invites enable row level security;
revoke all on public.ns_model_invites from public,anon,authenticated;
comment on table public.ns_model_invites is 'Server-only, single-use time-limited approved model signup invitations. Plaintext tokens never stored.';

create or replace function public.ns_redeem_model_invite(p_token_hash text, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path=''
as $fn$
declare v_invite public.ns_model_invites%rowtype; v_profile public.ns_profiles%rowtype;
begin
 if p_token_hash !~ '^[0-9a-f]{64}$' or p_user_id is null then
   return jsonb_build_object('status','invalid');
 end if;
 select * into v_invite from public.ns_model_invites
 where token_hash=p_token_hash for update;
 if not found or v_invite.expires_at<=now() or v_invite.revoked_at is not null then
   return jsonb_build_object('status','invalid');
 end if;
 if v_invite.redeemed_by is not null then
   if v_invite.redeemed_by=p_user_id then return jsonb_build_object('status','already_redeemed'); end if;
   return jsonb_build_object('status','invalid');
 end if;
 select * into v_profile from public.ns_profiles where user_id=p_user_id for update;
 if not found then return jsonb_build_object('status','account_required'); end if;
 if v_profile.account_type <> 'client' or v_profile.moderation_status='rejected' then
   return jsonb_build_object('status','ineligible');
 end if;
 update public.ns_profiles
 set account_type='model',is_public=false,moderation_status='pending',updated_at=now()
 where user_id=p_user_id;
 insert into public.ns_creator_applications(user_id,review_status,reviewed_at)
 values(p_user_id,'approved',now())
 on conflict(user_id) do update set review_status='approved',reviewed_at=now();
 update public.ns_model_invites
 set redeemed_by=p_user_id,redeemed_at=now()
 where id=v_invite.id;
 return jsonb_build_object('status','redeemed','workspace_id',v_invite.workspace_id);
end
$fn$;
revoke all on function public.ns_redeem_model_invite(text,uuid) from public,anon,authenticated;
grant execute on function public.ns_redeem_model_invite(text,uuid) to service_role;
