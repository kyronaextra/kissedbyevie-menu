-- Security checks for Telegram-approved model invitation flow.
-- Both transactions end with ROLLBACK. This file must be run by a privileged operator.
BEGIN;
DO $qa$
DECLARE
 v_user uuid;
 v_other uuid;
 v_admin uuid;
 v_token text := md5(gen_random_uuid()::text) || md5(gen_random_uuid()::text);
 v_result jsonb;
BEGIN
 SELECT id INTO v_user FROM auth.users u WHERE NOT EXISTS
  (SELECT 1 FROM public.ns_profiles p WHERE p.user_id=u.id) LIMIT 1;
 SELECT id INTO v_other FROM auth.users WHERE id<>v_user LIMIT 1;
 SELECT id INTO v_admin FROM auth.users WHERE raw_app_meta_data->>'evie_admin'='true' LIMIT 1;
 IF v_user IS NULL OR v_other IS NULL OR v_admin IS NULL THEN
  RAISE EXCEPTION 'Need two Auth users and an admin for integration test';
 END IF;
 INSERT INTO public.ns_profiles(user_id,username,account_type)
 VALUES(v_user,'qa_invite_'||substr(replace(v_user::text,'-',''),1,10),'client');
 INSERT INTO public.ns_model_invites(token_hash,workspace_id,approved_by)
 SELECT v_token,w.id,v_admin FROM public.ns_workspaces w WHERE slug='kissedbyevie';
 SELECT public.ns_redeem_model_invite(v_token,v_user) INTO v_result;
 IF v_result->>'status'<>'redeemed' THEN RAISE EXCEPTION 'Valid invite failed';END IF;
 IF NOT EXISTS(SELECT 1 FROM public.ns_profiles WHERE user_id=v_user AND account_type='model' AND is_public=false)
 THEN RAISE EXCEPTION 'Model profile was not privately activated';END IF;
 SELECT public.ns_redeem_model_invite(v_token,v_user) INTO v_result;
 IF v_result->>'status'<>'already_redeemed' THEN RAISE EXCEPTION 'Same-user retry not idempotent';END IF;
 SELECT public.ns_redeem_model_invite(v_token,v_other) INTO v_result;
 IF v_result->>'status'<>'invalid' THEN RAISE EXCEPTION 'Token replay by different user not blocked';END IF;
 IF has_table_privilege('anon','public.ns_model_invites','SELECT')
 OR has_table_privilege('authenticated','public.ns_model_invites','SELECT')
 OR has_function_privilege('anon','public.ns_redeem_model_invite(text,uuid)','EXECUTE')
 OR has_function_privilege('authenticated','public.ns_redeem_model_invite(text,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'Invite tokens or privileged RPC are exposed';END IF;
 RAISE NOTICE 'PASS: invite single-use, private and protected';
END $qa$;
ROLLBACK;

BEGIN;
INSERT INTO public.ns_profiles(user_id,username,account_type,is_public,moderation_status)
SELECT u.id,'qa_client_'||substr(replace(u.id::text,'-',''),1,10),'client',false,'pending'
FROM auth.users u WHERE NOT EXISTS (SELECT 1 FROM public.ns_profiles p WHERE p.user_id=u.id) LIMIT 1;
SELECT set_config('request.jwt.claim.sub',
 (SELECT user_id::text FROM public.ns_profiles WHERE username LIKE 'qa_client_%' LIMIT 1),true);
SET LOCAL ROLE authenticated;
DO $qa$
DECLARE v_count int; v_denied bool:=false;
BEGIN
 SELECT count(*) INTO v_count FROM public.ns_profiles WHERE user_id=auth.uid();
 IF v_count<>1 THEN RAISE EXCEPTION 'Could not see own profile';END IF;
 BEGIN
  UPDATE public.ns_profiles SET account_type='model' WHERE user_id=auth.uid();
 EXCEPTION WHEN insufficient_privilege THEN v_denied:=true;
 END;
 IF NOT v_denied THEN RAISE EXCEPTION 'Unapproved client self-promoted to model';END IF;
 RAISE NOTICE 'PASS: client cannot self-promote';
END $qa$;
RESET ROLE;
ROLLBACK;