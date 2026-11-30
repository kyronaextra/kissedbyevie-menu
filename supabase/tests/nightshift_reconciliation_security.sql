-- Transactional integration checks for NIGHTSHIFT Ko-fi reconciliation.
-- Run with a privileged SQL editor on a NON-PRODUCTION test environment where possible.
-- No test orders, entitlements or payment events are retained.
BEGIN;
DO $check$
DECLARE
 v_user uuid;
 v_workspace uuid;
 v_pack uuid;
 v_ref1 text := 'NS-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,16));
 v_ref2 text := 'NS-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,16));
 v_id1 text := 'ns-test-' || gen_random_uuid()::text;
 v_id2 text := 'ns-test-' || gen_random_uuid()::text;
 v_id3 text := 'ns-test-' || gen_random_uuid()::text;
 v_result jsonb;
 v_count integer;
BEGIN
 SELECT id INTO v_user FROM auth.users LIMIT 1;
 IF v_user IS NULL THEN RAISE EXCEPTION 'Test requires a seeded Auth user'; END IF;
 SELECT id INTO v_workspace FROM public.ns_workspaces WHERE slug = 'kissedbyevie';
 SELECT id INTO v_pack FROM public.ns_resource_packs
 WHERE workspace_id=v_workspace AND amount_cents=1000;
 IF v_workspace IS NULL OR v_pack IS NULL THEN RAISE EXCEPTION 'Test pack or workspace missing'; END IF;
 INSERT INTO public.ns_payment_orders (workspace_id,pack_id,user_id,amount_cents,reference)
 VALUES (v_workspace,v_pack,v_user,1000,v_ref1);
 SELECT public.ns_process_kofi_event(v_id1,v_id1,'Donation',v_ref1,1000,'USD') INTO v_result;
 IF v_result->>'status' <> 'processed' THEN RAISE EXCEPTION 'Valid payment rejected: %',v_result; END IF;
 SELECT COUNT(*) INTO v_count FROM public.ns_entitlements e JOIN public.ns_payment_orders o ON o.id=e.order_id WHERE o.reference=v_ref1;
 IF v_count <> 1 THEN RAISE EXCEPTION 'Expected exactly one entitlement'; END IF;
 SELECT public.ns_process_kofi_event(v_id1,v_id1,'Donation',v_ref1,1000,'USD') INTO v_result;
 IF v_result->>'status' <> 'duplicate' THEN RAISE EXCEPTION 'Replay was not blocked'; END IF;
 INSERT INTO public.ns_payment_orders (workspace_id,pack_id,user_id,amount_cents,reference)
 VALUES(v_workspace,v_pack,v_user,1000,v_ref2);
 SELECT public.ns_process_kofi_event(v_id2,v_id2,'Donation',v_ref2,2000,'USD') INTO v_result;
 IF v_result->>'status' <> 'review' THEN RAISE EXCEPTION 'Wrong amount not held for review'; END IF;
 SELECT public.ns_process_kofi_event(v_id3,v_id3,'Donation','',1000,'USD') INTO v_result;
 IF v_result->>'status' <> 'unmatched' THEN RAISE EXCEPTION 'Missing reference incorrectly credited'; END IF;
 IF has_function_privilege('anon','public.ns_process_kofi_event(text,text,text,text,integer,text)','EXECUTE')
 OR has_function_privilege('authenticated','public.ns_process_kofi_event(text,text,text,text,integer,text)','EXECUTE') THEN
   RAISE EXCEPTION 'Unprivileged role can execute reconciliation RPC';
 END IF;
 IF has_table_privilege('anon','public.ns_pack_secrets','SELECT')
 OR has_table_privilege('authenticated','public.ns_pack_secrets','SELECT') THEN
   RAISE EXCEPTION 'Dropbox links exposed';
 END IF;
 IF has_table_privilege('anon','public.ns_payment_events','SELECT')
 OR has_table_privilege('authenticated','public.ns_payment_events','SELECT') THEN
   RAISE EXCEPTION 'Payment events exposed';
 END IF;
 RAISE NOTICE 'NIGHTSHIFT reconciliation and access checks PASS';
END $check$;
ROLLBACK;
