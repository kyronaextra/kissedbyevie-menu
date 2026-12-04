-- Runs against a scratch database after usdc_stub.sql and the ledger migration.
-- Proves amount dust, exact matching, idempotency, and the append-only books.

do $test$
declare
  buyer uuid := '11111111-1111-4111-8111-111111111111';
  pay_to text := '0x1111111111111111111111111111111111111111';
  payer text := '0x2222222222222222222222222222222222222222';
  first jsonb;
  second jsonb;
  paid jsonb;
  replay jsonb;
  stolen jsonb;
  wrong jsonb;
  low jsonb;
  late_invoice jsonb;
  late_paid jsonb;
  mainnet jsonb;
  expires_before timestamptz;
  expires_after timestamptz;
  payment_count integer;
  entry_count integer;
  net numeric;
  prev text;
  row record;
  material text;
  expected text;
  seen text := '';
  delivery_count integer;
  age timestamptz;
begin
  insert into auth.users (id) values (buyer);

  first := public.evie_usdc_create_invoice(jsonb_build_object(
    'request_id', '8d8a6a2e-3c1b-4f4e-9c1a-6b5d4e3f2a10',
    'usd_cents', 15000,
    'tip_cents', 0,
    'items', jsonb_build_array(jsonb_build_object('id','vip1','name','VIP 1 Month','qty',1,'unit_cents',15000)),
    'contact_platform', 'telegram',
    'contact_handle', 'evie_fan',
    'telegram_handle', 'evie_fan',
    'notes', '',
    'pay_to', pay_to,
    'adult_confirmed', true,
    'sales_final_accepted', true
  ));
  if first->>'ok' is distinct from 'true' then
    raise exception 'create failed %', first;
  end if;
  if (first->>'amount_base')::numeric <= 15000::numeric * 10000
    or (first->>'amount_base')::numeric > 15000::numeric * 10000 + 999 then
    raise exception 'amount is not usd cents plus unique dust: %', first->>'amount_base';
  end if;
  if first->>'chain_id' is distinct from '84532' then
    raise exception 'chain drifted';
  end if;

  second := public.evie_usdc_create_invoice(jsonb_build_object(
    'request_id', '8d8a6a2e-3c1b-4f4e-9c1a-6b5d4e3f2a11',
    'usd_cents', 15000,
    'tip_cents', 0,
    'items', jsonb_build_array(jsonb_build_object('id','vip1','name','VIP 1 Month','qty',1,'unit_cents',15000)),
    'contact_platform', 'telegram',
    'contact_handle', 'other_fan',
    'telegram_handle', 'other_fan',
    'notes', '',
    'pay_to', pay_to,
    'adult_confirmed', true,
    'sales_final_accepted', true
  ));
  if second->>'amount_base' = first->>'amount_base' then
    raise exception 'two open invoices share an amount';
  end if;

  paid := public.evie_record_usdc_payment(jsonb_build_object(
    'invoice_id', first->>'invoice_id',
    'chain_id', 84532,
    'tx_hash', '0x' || repeat('ab', 32),
    'log_index', 4,
    'from_address', payer,
    'to_address', pay_to,
    'token', '0x036cbd53842c5426634e7929541ec2318f3dcf7e',
    'amount_base', first->>'amount_base',
    'block_number', 100,
    'block_timestamp', now(),
    'confirmations', 2,
    'user_id', buyer
  ));
  if paid->>'status' is distinct from 'paid' or paid->>'idempotent' is distinct from 'false' then
    raise exception 'payment was not recorded %', paid;
  end if;
  if (paid->'membership'->>'granted')::boolean is not true then
    raise exception 'membership was not granted %', paid->'membership';
  end if;
  select age_verified_at into age from public.evie_memberships where user_id = buyer;
  if age is not null then
    raise exception 'age review must stay unset';
  end if;
  select expires_at into expires_before from public.evie_memberships where user_id = buyer;
  select count(*) into delivery_count from public.evie_customer_deliveries where user_id = buyer and kind = 'access';
  if delivery_count <> 1 then
    raise exception 'expected one access delivery, got %', delivery_count;
  end if;

  replay := public.evie_record_usdc_payment(jsonb_build_object(
    'invoice_id', first->>'invoice_id',
    'chain_id', 84532,
    'tx_hash', '0x' || repeat('ab', 32),
    'log_index', 4,
    'from_address', payer,
    'to_address', pay_to,
    'token', '0x036cbd53842c5426634e7929541ec2318f3dcf7e',
    'amount_base', first->>'amount_base',
    'block_number', 100,
    'block_timestamp', now(),
    'confirmations', 2,
    'user_id', buyer
  ));
  if replay->>'idempotent' is distinct from 'true' or replay->>'payment_id' is distinct from paid->>'payment_id' then
    raise exception 'replay was not idempotent %', replay;
  end if;
  select expires_at into expires_after from public.evie_memberships where user_id = buyer;
  if expires_after is distinct from expires_before then
    raise exception 'replay extended membership';
  end if;
  select count(*) into payment_count from ledger.payments;
  if payment_count <> 1 then
    raise exception 'replay inserted another payment';
  end if;

  stolen := public.evie_record_usdc_payment(jsonb_build_object(
    'invoice_id', second->>'invoice_id',
    'chain_id', 84532,
    'tx_hash', '0x' || repeat('ab', 32),
    'log_index', 4,
    'from_address', payer,
    'to_address', pay_to,
    'token', '0x036cbd53842c5426634e7929541ec2318f3dcf7e',
    'amount_base', second->>'amount_base',
    'block_number', 100,
    'block_timestamp', now(),
    'confirmations', 2
  ));
  if stolen->>'reason' is distinct from 'tx_already_used' then
    raise exception 'same log paid a second invoice %', stolen;
  end if;

  wrong := public.evie_record_usdc_payment(jsonb_build_object(
    'invoice_id', second->>'invoice_id',
    'chain_id', 84532,
    'tx_hash', '0x' || repeat('cd', 32),
    'log_index', 0,
    'from_address', payer,
    'to_address', pay_to,
    'token', '0x036cbd53842c5426634e7929541ec2318f3dcf7e',
    'amount_base', ((second->>'amount_base')::numeric + 1)::text,
    'block_number', 101,
    'block_timestamp', now(),
    'confirmations', 2
  ));
  if wrong->>'reason' is distinct from 'wrong_amount' then
    raise exception 'wrong amount was accepted %', wrong;
  end if;

  low := public.evie_record_usdc_payment(jsonb_build_object(
    'invoice_id', second->>'invoice_id',
    'chain_id', 84532,
    'tx_hash', '0x' || repeat('ef', 32),
    'log_index', 0,
    'from_address', payer,
    'to_address', pay_to,
    'token', '0x036cbd53842c5426634e7929541ec2318f3dcf7e',
    'amount_base', second->>'amount_base',
    'block_number', 102,
    'block_timestamp', now(),
    'confirmations', 1
  ));
  if low->>'reason' is distinct from 'low_confirmations' then
    raise exception 'one confirmation was accepted %', low;
  end if;
  select count(*) into payment_count from ledger.payments;
  if payment_count <> 1 then
    raise exception 'rejected payments were stored';
  end if;

  mainnet := public.evie_record_usdc_payment(jsonb_build_object(
    'invoice_id', second->>'invoice_id',
    'chain_id', 84532,
    'tx_hash', '0x' || repeat('11', 32),
    'log_index', 0,
    'from_address', payer,
    'to_address', pay_to,
    'token', '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
    'amount_base', second->>'amount_base',
    'block_number', 103,
    'block_timestamp', now(),
    'confirmations', 2
  ));
  if mainnet->>'reason' is distinct from 'mainnet_refused' then
    raise exception 'mainnet token was not refused %', mainnet;
  end if;

  select count(*) into entry_count from ledger.entries;
  select coalesce(sum(case when direction = 'debit' then amount_base else -amount_base end), 0)
    into net from ledger.entries;
  if entry_count <> 2 or net <> 0 then
    raise exception 'books are not a balanced pair: % %', entry_count, net;
  end if;
  for row in
    select prev_hash, entry_hash, account, direction, trim(amount_base::text) as amount_base, asset_code, ref
    from ledger.entries
    order by id
  loop
    material := concat_ws('|', coalesce(seen, ''), row.account, row.direction, row.amount_base, row.asset_code, row.ref);
    expected := encode(extensions.digest(convert_to(material, 'UTF8'), 'sha256'), 'hex');
    if row.prev_hash is distinct from seen or row.entry_hash is distinct from expected then
      raise exception 'hash chain broke for %', row.ref;
    end if;
    if row.account = 'assets:usdc:payout' and row.direction is distinct from 'debit' then
      raise exception 'payout account was not debited';
    end if;
    if row.account = 'income:content-sales' and row.direction is distinct from 'credit' then
      raise exception 'sales account was not credited';
    end if;
    seen := row.entry_hash;
  end loop;

  begin
    update ledger.entries set amount_base = amount_base + 1;
    raise exception 'entry update was allowed';
  exception when others then
    if sqlerrm = 'entry update was allowed' then
      raise;
    end if;
  end;

  late_invoice := public.evie_usdc_create_invoice(jsonb_build_object(
    'request_id', '8d8a6a2e-3c1b-4f4e-9c1a-6b5d4e3f2a12',
    'usd_cents', 3500,
    'tip_cents', 0,
    'items', jsonb_build_array(jsonb_build_object('id','bg','name','B/G Dropbox','qty',1,'unit_cents',3500)),
    'contact_platform', 'x',
    'contact_handle', 'late_fan',
    'x_handle', 'late_fan',
    'notes', '',
    'pay_to', pay_to,
    'adult_confirmed', true,
    'sales_final_accepted', true
  ));
  update ledger.invoices set expires_at = now() - interval '1 minute' where id = (late_invoice->>'invoice_id')::uuid;
  late_paid := public.evie_record_usdc_payment(jsonb_build_object(
    'invoice_id', late_invoice->>'invoice_id',
    'chain_id', 84532,
    'tx_hash', '0x' || repeat('22', 32),
    'log_index', 0,
    'from_address', payer,
    'to_address', pay_to,
    'token', '0x036cbd53842c5426634e7929541ec2318f3dcf7e',
    'amount_base', late_invoice->>'amount_base',
    'block_number', 110,
    'block_timestamp', now(),
    'confirmations', 2
  ));
  if late_paid->>'status' is distinct from 'late' then
    raise exception 'late transfer was treated as paid %', late_paid;
  end if;
  if exists (select 1 from ledger.entitlements where invoice_id = (late_invoice->>'invoice_id')::uuid) then
    raise exception 'late transfer granted access';
  end if;
  if not exists (
    select 1 from ledger.entries
    where account = 'liabilities:unapplied-usdc' and direction = 'credit'
      and amount_base = (late_invoice->>'amount_base')::numeric
  ) then
    raise exception 'late transfer was not booked as a liability';
  end if;
end
$test$;

do $rls$
declare
  visible integer;
begin
  create role evie_reader nologin;
  grant usage on schema ledger to evie_reader;
  grant select, insert on all tables in schema ledger to evie_reader;
  set role evie_reader;
  select count(*) into visible from ledger.invoices;
  if visible <> 0 then
    raise exception 'RLS exposed invoices';
  end if;
  begin
    insert into ledger.invoices (order_request_id, asset_id, usd_cents, amount_base, pay_to, token_address, access_token_hash, expires_at)
    values ('00000000-0000-4000-8000-000000000000', 1, 1, 10001, '0x1111111111111111111111111111111111111111', '0x036cbd53842c5426634e7929541ec2318f3dcf7e', 'x', now());
    raise exception 'RLS allowed an insert';
  exception when insufficient_privilege or check_violation or not_null_violation or foreign_key_violation then
    null;
  when others then
    if sqlerrm = 'RLS allowed an insert' then
      raise;
    end if;
  end;
  reset role;

  create role evie_anon nologin;
  set role evie_anon;
  begin
    perform public.evie_usdc_list_open();
    raise exception 'anon executed the ledger function';
  exception when insufficient_privilege then
    null;
  end;
  reset role;
end
$rls$;
