-- Base Sepolia USDC checkout ledger. Testnet only (chain id 84532).
-- This file does not run by itself. Apply it with the Supabase CLI when the
-- owner is ready. Do not put a payout address in this file.
--
-- Amounts are integer base units, numeric(78,0). USDC has 6 decimals, so
-- one cent is 10,000 base units. Each open invoice adds a unique dust of
-- 1..999 base units so a transfer can be matched exactly.
-- The site never holds keys. Payments are wallet-to-wallet ERC-20 transfers.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- USDC orders do not use a Venmo memo or a screenshot. Keep every existing method.
do $$
declare r record;
begin
  for r in
    select c.conname
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'evie_order_requests'
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%payment_method%'
  loop
    execute format('alter table public.evie_order_requests drop constraint %I', r.conname);
  end loop;
end $$;

alter table public.evie_order_requests
  drop constraint if exists evie_order_requests_payment_method_check;

alter table public.evie_order_requests
  add constraint evie_order_requests_payment_method_check
  check (payment_method in (
    'cash_app', 'venmo', 'paypal', 'amazon_egift', 'amazon_gift_card', 'apple_pay', 'usdc_base'
  ));

alter table public.evie_order_requests
  drop constraint if exists evie_order_requests_checkout_handles_check;

alter table public.evie_order_requests
  add constraint evie_order_requests_checkout_handles_check
  check (
    source <> 'checkout'
    or (
      (snapchat_handle is null or snapchat_handle ~ '^[A-Za-z0-9_.@-]{2,80}$')
      and (telegram_handle is null or telegram_handle ~ '^[A-Za-z0-9_.@-]{2,80}$')
      and (x_handle is null or x_handle ~ '^[A-Za-z0-9_.@-]{2,80}$')
      and (
        (
          payment_method <> 'usdc_base'
          and (snapchat_handle is not null or telegram_handle is not null or x_handle is not null)
        )
        or (
          payment_method = 'usdc_base'
          and contact_handle ~ '^[A-Za-z0-9_.@-]{2,80}$'
        )
      )
    )
  );

-- Customer deliveries already exist in production as photo/video rows.
-- Access receipts are JSON objects in the same private bucket. Photo and video
-- rows keep the same path and mime rules.
do $delivery$
begin
  if to_regclass('public.evie_customer_deliveries') is null then
    return;
  end if;
  execute 'alter table public.evie_customer_deliveries add column if not exists invoice_id uuid';
  execute 'alter table public.evie_customer_deliveries drop constraint if exists evie_customer_deliveries_kind_check';
  execute 'alter table public.evie_customer_deliveries drop constraint if exists evie_customer_deliveries_mime_type_check';
  execute 'alter table public.evie_customer_deliveries drop constraint if exists evie_delivery_path';
  execute 'alter table public.evie_customer_deliveries drop constraint if exists evie_delivery_type';
  execute $sql$
    alter table public.evie_customer_deliveries
      add constraint evie_customer_deliveries_kind_check
      check (kind = any (array['photo','video','access']))
  $sql$;
  execute $sql$
    alter table public.evie_customer_deliveries
      add constraint evie_customer_deliveries_mime_type_check
      check (mime_type = any (array['image/jpeg','image/png','image/webp','video/mp4','video/webm','application/json']))
  $sql$;
  execute $sql$
    alter table public.evie_customer_deliveries
      add constraint evie_delivery_type
      check (
        (kind = 'photo' and mime_type like 'image/%')
        or (kind = 'video' and mime_type like 'video/%')
        or (kind = 'access' and mime_type = 'application/json')
      )
  $sql$;
  execute $sql$
    alter table public.evie_customer_deliveries
      add constraint evie_delivery_path
      check (storage_path ~ (('^'::text || (user_id)::text) || '/[0-9a-f-]{36}\.(jpg|jpeg|png|webp|mp4|webm|json)$'::text))
  $sql$;
end
$delivery$;

create schema if not exists ledger;

revoke all on schema ledger from public;
comment on schema ledger is
  'Non-custodial USDC invoices and append-only books. Base Sepolia only until a later migration opens mainnet.';

create table if not exists ledger.assets (
  id bigint generated always as identity primary key,
  code text not null,
  chain_id integer not null,
  contract_address text not null,
  decimals integer not null,
  network text not null,
  created_at timestamptz not null default now(),
  constraint assets_testnet_usdc_only check (
    chain_id = 84532
    and decimals = 6
    and network = 'base-sepolia'
    and contract_address = '0x036cbd53842c5426634e7929541ec2318f3dcf7e'
    and code = 'USDC'
  ),
  constraint assets_chain_contract_unique unique (chain_id, contract_address)
);

insert into ledger.assets (code, chain_id, contract_address, decimals, network)
values ('USDC', 84532, '0x036cbd53842c5426634e7929541ec2318f3dcf7e', 6, 'base-sepolia')
on conflict (chain_id, contract_address) do nothing;

create table if not exists ledger.invoices (
  id uuid primary key default gen_random_uuid(),
  order_request_id uuid not null references public.evie_order_requests (id),
  asset_id bigint not null references ledger.assets (id),
  status text not null default 'open' check (status in ('open', 'paid', 'expired', 'late', 'cancelled')),
  usd_cents integer not null check (usd_cents between 1 and 250000),
  amount_base numeric(78, 0) not null check (amount_base > 0),
  pay_to text not null check (pay_to ~ '^0x[a-f0-9]{40}$' and pay_to <> '0x0000000000000000000000000000000000000000'),
  token_address text not null check (token_address = '0x036cbd53842c5426634e7929541ec2318f3dcf7e'),
  chain_id integer not null default 84532 check (chain_id = 84532),
  payer_address text check (payer_address is null or payer_address ~ '^0x[a-f0-9]{40}$'),
  access_token_hash text not null,
  expires_at timestamptz not null,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  constraint invoices_amount_dust check (
    amount_base > (usd_cents::numeric * 10000)
    and amount_base <= (usd_cents::numeric * 10000) + 999
  )
);

create index if not exists invoices_order_idx on ledger.invoices (order_request_id);
create index if not exists invoices_open_idx on ledger.invoices (expires_at) where status = 'open';
create unique index if not exists invoices_open_amount_uidx
  on ledger.invoices (asset_id, pay_to, amount_base)
  where status = 'open';

create table if not exists ledger.payments (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid references ledger.invoices (id),
  chain_id integer not null check (chain_id = 84532),
  tx_hash text not null check (tx_hash ~ '^0x[a-f0-9]{64}$'),
  log_index integer not null check (log_index >= 0),
  from_address text not null check (from_address ~ '^0x[a-f0-9]{40}$'),
  to_address text not null check (to_address ~ '^0x[a-f0-9]{40}$'),
  token_address text not null check (token_address = '0x036cbd53842c5426634e7929541ec2318f3dcf7e'),
  amount_base numeric(78, 0) not null check (amount_base > 0),
  block_number bigint not null check (block_number >= 0),
  block_timestamp timestamptz not null,
  confirmations integer not null check (confirmations >= 2),
  status text not null check (status in ('confirmed', 'late', 'unmatched')),
  created_at timestamptz not null default now(),
  constraint payments_chain_tx_log_unique unique (chain_id, tx_hash, log_index)
);

create index if not exists payments_invoice_idx on ledger.payments (invoice_id);

create table if not exists ledger.entries (
  id bigint generated always as identity primary key,
  payment_id uuid not null references ledger.payments (id),
  account text not null check (char_length(account) between 3 and 80),
  direction text not null check (direction in ('debit', 'credit')),
  amount_base numeric(78, 0) not null check (amount_base > 0),
  asset_code text not null check (asset_code = 'USDC'),
  ref text not null check (char_length(ref) between 3 and 120),
  prev_hash text not null,
  entry_hash text not null,
  created_at timestamptz not null default now()
);

create index if not exists entries_payment_idx on ledger.entries (payment_id);
create unique index if not exists entries_ref_uidx on ledger.entries (ref);

create table if not exists ledger.wallet_links (
  chain_id integer not null check (chain_id = 84532),
  address text not null check (address ~ '^0x[a-f0-9]{40}$'),
  user_id uuid references auth.users (id) on delete set null,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key (chain_id, address)
);

create index if not exists wallet_links_user_idx on ledger.wallet_links (user_id);

create table if not exists ledger.entitlements (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null unique references ledger.invoices (id),
  order_request_id uuid not null references public.evie_order_requests (id),
  user_id uuid references auth.users (id) on delete set null,
  payer_address text not null check (payer_address ~ '^0x[a-f0-9]{40}$'),
  contact_handle text not null,
  items jsonb not null,
  status text not null check (status in ('granted', 'pending_account')),
  delivery_token_hash text not null,
  membership_tier text check (membership_tier is null or membership_tier = 'daddy'),
  membership_days integer not null default 0 check (membership_days between 0 and 3650),
  membership_granted boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists entitlements_user_idx on ledger.entitlements (user_id);

do $fk$
begin
  if to_regclass('public.evie_customer_deliveries') is null then
    return;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'evie_customer_deliveries_invoice_fkey'
  ) then
    alter table public.evie_customer_deliveries
      add constraint evie_customer_deliveries_invoice_fkey
      foreign key (invoice_id) references ledger.invoices (id);
  end if;
  execute 'create unique index if not exists evie_customer_deliveries_invoice_uidx on public.evie_customer_deliveries (invoice_id) where invoice_id is not null';
end
$fk$;

create or replace function ledger.reject_mutation()
returns trigger
language plpgsql
set search_path = ledger, public, pg_temp
as $fn$
begin
  raise exception 'ledger % is append-only', tg_table_name;
end
$fn$;

drop trigger if exists payments_append_only on ledger.payments;
create trigger payments_append_only
  before update or delete on ledger.payments
  for each row execute function ledger.reject_mutation();

drop trigger if exists entries_append_only on ledger.entries;
create trigger entries_append_only
  before update or delete on ledger.entries
  for each row execute function ledger.reject_mutation();

drop trigger if exists entitlements_no_delete on ledger.entitlements;
create trigger entitlements_no_delete
  before delete on ledger.entitlements
  for each row execute function ledger.reject_mutation();

create or replace function ledger.freeze_invoice_money()
returns trigger
language plpgsql
set search_path = ledger, public, pg_temp
as $fn$
begin
  if new.amount_base is distinct from old.amount_base
    or new.pay_to is distinct from old.pay_to
    or new.chain_id is distinct from old.chain_id
    or new.asset_id is distinct from old.asset_id
    or new.usd_cents is distinct from old.usd_cents
    or new.token_address is distinct from old.token_address
    or new.order_request_id is distinct from old.order_request_id
  then
    raise exception 'invoice amount and payout are immutable';
  end if;
  return new;
end
$fn$;

drop trigger if exists invoices_freeze_money on ledger.invoices;
create trigger invoices_freeze_money
  before update on ledger.invoices
  for each row execute function ledger.freeze_invoice_money();

create or replace function ledger.chain_entry()
returns trigger
language plpgsql
set search_path = ledger, public, extensions, pg_temp
as $fn$
declare
  prev text;
  material text;
begin
  perform pg_advisory_xact_lock(84184532);
  select e.entry_hash into prev
  from ledger.entries e
  order by e.id desc
  limit 1;
  prev := coalesce(prev, '');
  new.prev_hash := prev;
  material := concat_ws(
    '|',
    prev,
    new.account,
    new.direction,
    trim(new.amount_base::text),
    new.asset_code,
    new.ref
  );
  new.entry_hash := encode(extensions.digest(convert_to(material, 'UTF8'), 'sha256'), 'hex');
  return new;
end
$fn$;

drop trigger if exists entries_chain on ledger.entries;
create trigger entries_chain
  before insert on ledger.entries
  for each row execute function ledger.chain_entry();

alter table ledger.assets enable row level security;
alter table ledger.invoices enable row level security;
alter table ledger.payments enable row level security;
alter table ledger.entries enable row level security;
alter table ledger.wallet_links enable row level security;
alter table ledger.entitlements enable row level security;
alter table ledger.assets force row level security;
alter table ledger.invoices force row level security;
alter table ledger.payments force row level security;
alter table ledger.entries force row level security;
alter table ledger.wallet_links force row level security;
alter table ledger.entitlements force row level security;

revoke all on all tables in schema ledger from public;
revoke all on all functions in schema ledger from public;

create or replace function ledger.token_ok(expected text, token text)
returns boolean
language sql
immutable
set search_path = ledger, public, extensions, pg_temp
as $fn$
  select expected is not null
    and token is not null
    and length(token) >= 20
    and expected = encode(extensions.digest(convert_to(token, 'UTF8'), 'sha256'), 'hex');
$fn$;

create or replace function ledger.usdc_display(amount numeric)
returns text
language sql
immutable
set search_path = ledger, public, pg_temp
as $fn$
  select (trunc(amount) / 1000000)::bigint::text
    || '.'
    || lpad((trunc(amount) % 1000000)::bigint::text, 6, '0');
$fn$;

create or replace function ledger.membership_days(items jsonb)
returns integer
language plpgsql
immutable
set search_path = ledger, public, pg_temp
as $fn$
declare
  item jsonb;
  days integer := 0;
  qty integer;
begin
  if items is null or jsonb_typeof(items) <> 'array' then
    return 0;
  end if;
  for item in select value from jsonb_array_elements(items)
  loop
    qty := greatest(coalesce((item->>'qty')::integer, 1), 1);
    if item->>'id' = 'vip1' then
      days := days + (30 * qty);
    elsif item->>'id' = 'vip3' then
      days := days + (90 * qty);
    elsif item->>'name' = '1 Month GFE' then
      days := days + (30 * qty);
    end if;
  end loop;
  if days < 0 then
    return 0;
  end if;
  return least(days, 3650);
end
$fn$;

create or replace function ledger.usdc_receipt(p_payment uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ledger, public, extensions, pg_temp
as $fn$
declare
  p ledger.payments%rowtype;
  i ledger.invoices%rowtype;
  e ledger.entitlements%rowtype;
  member_expires timestamptz;
  age_verified boolean := false;
  delivery_id uuid;
  delivery_path text;
  api_status text;
  order_items jsonb;
begin
  select * into p from ledger.payments where id = p_payment;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  if p.invoice_id is not null then
    select * into i from ledger.invoices where id = p.invoice_id;
    select * into e from ledger.entitlements where invoice_id = p.invoice_id;
    select items into order_items from public.evie_order_requests where id = i.order_request_id;
  end if;
  if e.user_id is not null then
    select expires_at, age_verified_at is not null
      into member_expires, age_verified
    from public.evie_memberships
    where user_id = e.user_id;
  end if;
  if p.invoice_id is not null and to_regclass('public.evie_customer_deliveries') is not null then
    execute 'select id, storage_path from public.evie_customer_deliveries where invoice_id = $1 limit 1'
      into delivery_id, delivery_path
      using p.invoice_id;
  end if;
  api_status := case p.status when 'confirmed' then 'paid' else p.status end;
  return jsonb_build_object(
    'ok', true,
    'status', api_status,
    'payment_id', p.id,
    'invoice_id', p.invoice_id,
    'order_id', i.order_request_id,
    'chain_id', p.chain_id,
    'tx_hash', p.tx_hash,
    'log_index', p.log_index,
    'amount_base', trim(p.amount_base::text),
    'amount_display', ledger.usdc_display(p.amount_base),
    'asset', 'USDC',
    'decimals', 6,
    'pay_to', p.to_address,
    'payer', p.from_address,
    'token', p.token_address,
    'paid_at', coalesce(i.paid_at, p.created_at),
    'testnet', true,
    'network', 'base-sepolia',
    'all_sales_final', true,
    'confirmations', p.confirmations,
    'entitlement_status', e.status,
    'membership', case
      when e.membership_granted then jsonb_build_object(
        'granted', true,
        'tier', 'daddy',
        'days', e.membership_days,
        'expires_at', member_expires,
        'age_verified', coalesce(age_verified, false)
      )
      else jsonb_build_object(
        'granted', false,
        'tier', e.membership_tier,
        'days', coalesce(e.membership_days, 0),
        'age_verified', coalesce(age_verified, false)
      )
    end,
    'delivery_id', delivery_id,
    'delivery_path', delivery_path,
    'user_id', e.user_id,
    'items', coalesce(e.items, order_items),
    'created_at', i.created_at
  );
end
$fn$;

revoke all on function ledger.usdc_receipt(uuid) from public;
revoke all on function ledger.token_ok(text, text) from public;
revoke all on function ledger.usdc_display(numeric) from public;
revoke all on function ledger.membership_days(jsonb) from public;

create or replace function ledger.post_usdc_entries(p_payment uuid, p_amount numeric, p_kind text)
returns void
language plpgsql
security definer
set search_path = ledger, public, extensions, pg_temp
as $fn$
declare
  credit_account text;
  net numeric;
begin
  if p_kind = 'paid' then
    credit_account := 'income:content-sales';
  else
    credit_account := 'liabilities:unapplied-usdc';
  end if;
  insert into ledger.entries (payment_id, account, direction, amount_base, asset_code, ref)
  values
    (p_payment, 'assets:usdc:payout', 'debit', p_amount, 'USDC', 'pay:' || p_payment::text || ':debit'),
    (p_payment, credit_account, 'credit', p_amount, 'USDC', 'pay:' || p_payment::text || ':credit');
  select coalesce(sum(case when direction = 'debit' then amount_base else -amount_base end), 0)
    into net
  from ledger.entries
  where payment_id = p_payment;
  if net <> 0 then
    raise exception 'unbalanced ledger entries';
  end if;
end
$fn$;

revoke all on function ledger.post_usdc_entries(uuid, numeric, text) from public;

create or replace function ledger.grant_usdc_access(p_invoice uuid, p_user uuid)
returns void
language plpgsql
security definer
set search_path = ledger, public, extensions, pg_temp
as $fn$
declare
  e ledger.entitlements%rowtype;
  v_path text;
  v_title text;
begin
  select * into e from ledger.entitlements where invoice_id = p_invoice for update;
  if not found then
    return;
  end if;
  if p_user is not null and e.user_id is null then
    update ledger.entitlements
      set user_id = p_user,
          status = 'granted'
      where id = e.id;
    e.user_id := p_user;
    e.status := 'granted';
  end if;
  if e.user_id is not null and e.membership_days > 0 and not e.membership_granted then
    insert into public.evie_memberships as m (user_id, tier, status, activated_at, expires_at)
    values (
      e.user_id,
      'daddy',
      'active',
      now(),
      now() + make_interval(days => e.membership_days)
    )
    on conflict (user_id) do update set
      tier = 'daddy',
      status = 'active',
      activated_at = coalesce(m.activated_at, now()),
      expires_at = greatest(coalesce(m.expires_at, now()), now()) + make_interval(days => e.membership_days),
      updated_at = now();
    update ledger.entitlements
      set membership_granted = true,
          membership_tier = 'daddy',
          status = 'granted'
      where id = e.id;
  end if;
  if e.user_id is not null and to_regclass('public.evie_customer_deliveries') is not null then
    if not exists (
      select 1 from public.evie_customer_deliveries where invoice_id = p_invoice
    ) then
      v_title := left(btrim(coalesce((select value->>'name' from jsonb_array_elements(e.items) limit 1), 'USDC receipt')), 120);
      if v_title is null or v_title = '' then
        v_title := 'USDC receipt';
      end if;
      v_path := e.user_id::text || '/' || gen_random_uuid()::text || '.json';
      insert into public.evie_customer_deliveries (user_id, storage_path, title, kind, mime_type, status, invoice_id)
      values (e.user_id, v_path, v_title, 'access', 'application/json', 'ready', p_invoice);
    end if;
  end if;
end
$fn$;

revoke all on function ledger.grant_usdc_access(uuid, uuid) from public;

create or replace function public.evie_usdc_create_invoice(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ledger, public, extensions, pg_temp
as $fn$
declare
  v_request uuid;
  v_cents integer;
  v_tip integer;
  v_pay text;
  v_platform text;
  v_handle text;
  v_asset ledger.assets%rowtype;
  v_order uuid;
  v_order_status text;
  v_invoice ledger.invoices%rowtype;
  v_sum integer;
  v_base numeric;
  v_dust integer;
  v_amount numeric;
  v_start integer;
  v_token text;
  v_hash text;
  v_n integer;
  v_recent integer;
  v_constraint text;
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_request');
  end if;
  if coalesce(payload->>'adult_confirmed', '') <> 'true' then
    return jsonb_build_object('ok', false, 'reason', 'age_required');
  end if;
  if coalesce(payload->>'sales_final_accepted', '') <> 'true' then
    return jsonb_build_object('ok', false, 'reason', 'sales_final_required');
  end if;
  if coalesce(payload->>'website', '') <> '' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_request');
  end if;
  begin
    v_request := (payload->>'request_id')::uuid;
    v_cents := (payload->>'usd_cents')::integer;
    v_tip := coalesce((payload->>'tip_cents')::integer, 0);
  exception when others then
    return jsonb_build_object('ok', false, 'reason', 'invalid_request');
  end;
  if v_cents is null or v_cents < 1 or v_cents > 250000 or v_tip < 0 or v_tip > 50000 then
    return jsonb_build_object('ok', false, 'reason', 'invalid_amount');
  end if;
  v_pay := lower(btrim(coalesce(payload->>'pay_to', '')));
  if v_pay !~ '^0x[a-f0-9]{40}$' or v_pay = '0x0000000000000000000000000000000000000000' then
    return jsonb_build_object('ok', false, 'reason', 'payout_not_configured');
  end if;
  v_platform := lower(btrim(coalesce(payload->>'contact_platform', '')));
  v_handle := btrim(coalesce(payload->>'contact_handle', ''));
  if v_platform not in ('telegram', 'snapchat', 'x', 'onlyfans', 'stripchat')
    or v_handle !~ '^[A-Za-z0-9_.@-]{2,80}$' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_contact');
  end if;
  if payload->'items' is null or jsonb_typeof(payload->'items') <> 'array' or jsonb_array_length(payload->'items') < 1 then
    return jsonb_build_object('ok', false, 'reason', 'invalid_items');
  end if;
  select coalesce(sum((item->>'unit_cents')::integer * (item->>'qty')::integer), 0)
    into v_sum
  from jsonb_array_elements(payload->'items') item;
  if v_sum + v_tip <> v_cents then
    return jsonb_build_object('ok', false, 'reason', 'total_mismatch');
  end if;

  select * into v_asset
  from ledger.assets
  where chain_id = 84532
    and contract_address = '0x036cbd53842c5426634e7929541ec2318f3dcf7e';
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'asset_missing');
  end if;

  perform pg_advisory_xact_lock(84184533);
  update ledger.invoices
    set status = 'expired'
    where status = 'open' and expires_at <= now();

  select id, status into v_order, v_order_status
  from public.evie_order_requests
  where request_id = v_request;
  if found then
    select * into v_invoice
    from ledger.invoices
    where order_request_id = v_order
    order by created_at desc
    limit 1;
    if found and v_invoice.status = 'paid' then
      return jsonb_build_object(
        'ok', true,
        'status', 'paid',
        'invoice_id', v_invoice.id,
        'order_id', v_order,
        'reused', true,
        'amount_base', trim(v_invoice.amount_base::text),
        'amount_display', ledger.usdc_display(v_invoice.amount_base),
        'pay_to', v_invoice.pay_to,
        'token', v_invoice.token_address,
        'chain_id', 84532,
        'decimals', 6,
        'expires_at', v_invoice.expires_at,
        'testnet', true
      );
    end if;
    if found and v_invoice.status = 'open' and v_invoice.expires_at > now()
      and v_invoice.usd_cents = v_cents and v_invoice.pay_to = v_pay
      and (select items from public.evie_order_requests where id = v_order) = payload->'items'
    then
      v_token := translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/=', '-_');
      v_hash := encode(extensions.digest(convert_to(v_token, 'UTF8'), 'sha256'), 'hex');
      update ledger.invoices set access_token_hash = v_hash where id = v_invoice.id;
      return jsonb_build_object(
        'ok', true,
        'status', 'open',
        'reused', true,
        'invoice_id', v_invoice.id,
        'order_id', v_order,
        'access_token', v_token,
        'amount_base', trim(v_invoice.amount_base::text),
        'amount_display', ledger.usdc_display(v_invoice.amount_base),
        'usd_cents', v_invoice.usd_cents,
        'pay_to', v_invoice.pay_to,
        'token', v_invoice.token_address,
        'chain_id', 84532,
        'decimals', 6,
        'expires_at', v_invoice.expires_at,
        'testnet', true,
        'network', 'base-sepolia'
      );
    end if;
    if found and v_invoice.status = 'open' then
      update ledger.invoices set status = 'cancelled' where id = v_invoice.id;
    end if;
    update public.evie_order_requests
      set items = payload->'items',
          initial_total_cents = v_cents,
          tip_cents = v_tip,
          contact_platform = v_platform,
          contact_handle = v_handle,
          notes = left(coalesce(payload->>'notes', ''), 500)
      where id = v_order;
  else
    select count(*) into v_recent
    from public.evie_order_requests
    where created_at > now() - interval '15 minutes'
      and (
        contact_handle = v_handle
        or snapchat_handle = v_handle
        or telegram_handle = v_handle
        or x_handle = v_handle
      );
    if v_recent >= 3 then
      return jsonb_build_object('ok', false, 'reason', 'rate_limited');
    end if;
    insert into public.evie_order_requests (
      request_id, contact_platform, contact_handle, snapchat_handle, telegram_handle, x_handle,
      notes, payment_method, items, initial_total_cents, tip_cents, adult_confirmed, source, payment_memo
    ) values (
      v_request,
      v_platform,
      v_handle,
      nullif(payload->>'snapchat_handle', ''),
      nullif(payload->>'telegram_handle', ''),
      nullif(payload->>'x_handle', ''),
      left(coalesce(payload->>'notes', ''), 500),
      'usdc_base',
      payload->'items',
      v_cents,
      v_tip,
      true,
      'checkout',
      null
    )
    returning id into v_order;
  end if;

  v_base := v_cents::numeric * 10000;
  v_start := 1 + floor(random() * 999)::integer;
  for v_n in 0..998 loop
    v_dust := ((v_start - 1 + v_n) % 999) + 1;
    v_amount := v_base + v_dust;
    v_token := translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/=', '-_');
    v_hash := encode(extensions.digest(convert_to(v_token, 'UTF8'), 'sha256'), 'hex');
    begin
      insert into ledger.invoices (
        order_request_id, asset_id, status, usd_cents, amount_base, pay_to, token_address,
        chain_id, access_token_hash, expires_at
      ) values (
        v_order, v_asset.id, 'open', v_cents, v_amount, v_pay, v_asset.contract_address,
        84532, v_hash, now() + interval '15 minutes'
      )
      returning * into v_invoice;
      return jsonb_build_object(
        'ok', true,
        'status', 'open',
        'reused', false,
        'invoice_id', v_invoice.id,
        'order_id', v_order,
        'access_token', v_token,
        'amount_base', trim(v_invoice.amount_base::text),
        'amount_display', ledger.usdc_display(v_invoice.amount_base),
        'usd_cents', v_cents,
        'pay_to', v_pay,
        'token', v_asset.contract_address,
        'chain_id', 84532,
        'decimals', 6,
        'expires_at', v_invoice.expires_at,
        'testnet', true,
        'network', 'base-sepolia'
      );
    exception when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint is distinct from 'invoices_open_amount_uidx' then
        raise;
      end if;
    end;
  end loop;
  return jsonb_build_object('ok', false, 'reason', 'no_unique_amount');
end
$fn$;

create or replace function public.evie_record_usdc_payment(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ledger, public, extensions, pg_temp
as $fn$
declare
  v_invoice_id uuid;
  v_tx text;
  v_log integer;
  v_from text;
  v_to text;
  v_token text;
  v_amount numeric;
  v_block bigint;
  v_time timestamptz;
  v_conf integer;
  v_hint uuid;
  v_invoice ledger.invoices%rowtype;
  v_order public.evie_order_requests%rowtype;
  v_existing ledger.payments%rowtype;
  v_payment uuid;
  v_user uuid;
  v_linked uuid;
  v_days integer;
  v_kind text;
  v_handle text;
begin
  if payload is null or jsonb_typeof(payload) <> 'object' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_request');
  end if;
  if coalesce((payload->>'chain_id')::integer, 0) <> 84532 then
    return jsonb_build_object('ok', false, 'reason', 'wrong_chain');
  end if;
  v_tx := lower(btrim(coalesce(payload->>'tx_hash', '')));
  v_from := lower(btrim(coalesce(payload->>'from_address', '')));
  v_to := lower(btrim(coalesce(payload->>'to_address', '')));
  v_token := lower(btrim(coalesce(payload->>'token', '')));
  if v_tx !~ '^0x[a-f0-9]{64}$' or v_from !~ '^0x[a-f0-9]{40}$' or v_to !~ '^0x[a-f0-9]{40}$' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_request');
  end if;
  if v_token <> '0x036cbd53842c5426634e7929541ec2318f3dcf7e' then
    if v_token = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' then
      return jsonb_build_object('ok', false, 'reason', 'mainnet_refused');
    end if;
    return jsonb_build_object('ok', false, 'reason', 'wrong_token');
  end if;
  if coalesce(payload->>'amount_base', '') !~ '^[0-9]+$' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_amount');
  end if;
  v_amount := (payload->>'amount_base')::numeric;
  v_log := (payload->>'log_index')::integer;
  v_block := (payload->>'block_number')::bigint;
  v_time := (payload->>'block_timestamp')::timestamptz;
  v_conf := (payload->>'confirmations')::integer;
  if v_log is null or v_log < 0 or v_block is null or v_block < 0 or v_time is null then
    return jsonb_build_object('ok', false, 'reason', 'invalid_request');
  end if;
  if v_conf is null or v_conf < 2 then
    return jsonb_build_object('ok', false, 'reason', 'low_confirmations', 'confirmations', coalesce(v_conf, 0));
  end if;
  begin
    if nullif(payload->>'invoice_id', '') is not null then
      v_invoice_id := (payload->>'invoice_id')::uuid;
    end if;
    if nullif(payload->>'user_id', '') is not null then
      v_hint := (payload->>'user_id')::uuid;
    end if;
  exception when invalid_text_representation then
    return jsonb_build_object('ok', false, 'reason', 'invalid_request');
  end;

  select * into v_existing
  from ledger.payments
  where chain_id = 84532 and tx_hash = v_tx and log_index = v_log;
  if found then
    if v_invoice_id is not null and v_existing.invoice_id is distinct from v_invoice_id then
      return jsonb_build_object('ok', false, 'reason', 'tx_already_used');
    end if;
    return ledger.usdc_receipt(v_existing.id) || jsonb_build_object('idempotent', true);
  end if;

  if v_invoice_id is not null then
    select * into v_invoice from ledger.invoices where id = v_invoice_id for update;
    if not found then
      return jsonb_build_object('ok', false, 'reason', 'not_found');
    end if;
    if v_amount <> v_invoice.amount_base then
      return jsonb_build_object('ok', false, 'reason', 'wrong_amount');
    end if;
    if v_to <> v_invoice.pay_to then
      return jsonb_build_object('ok', false, 'reason', 'wrong_recipient');
    end if;
    if v_time + interval '2 minutes' < v_invoice.created_at then
      return jsonb_build_object('ok', false, 'reason', 'too_early');
    end if;
    if v_invoice.status in ('paid', 'late') then
      v_kind := 'unmatched';
    elsif v_time > v_invoice.expires_at then
      v_kind := 'late';
    elsif v_invoice.status in ('open', 'expired') then
      v_kind := 'paid';
    else
      return jsonb_build_object('ok', false, 'reason', 'invoice_closed');
    end if;
    select * into v_order from public.evie_order_requests where id = v_invoice.order_request_id;
  else
    v_kind := 'unmatched';
  end if;

  select user_id into v_linked
  from ledger.wallet_links
  where chain_id = 84532 and address = v_from;
  if v_linked is not null then
    v_user := v_linked;
  else
    v_user := v_hint;
  end if;

  v_payment := gen_random_uuid();
  insert into ledger.payments (
    id, invoice_id, chain_id, tx_hash, log_index, from_address, to_address, token_address,
    amount_base, block_number, block_timestamp, confirmations, status
  ) values (
    v_payment,
    case when v_kind = 'unmatched' and v_invoice.id is null then null else v_invoice.id end,
    84532, v_tx, v_log, v_from, v_to, v_token,
    v_amount, v_block, v_time, v_conf,
    case v_kind when 'paid' then 'confirmed' when 'late' then 'late' else 'unmatched' end
  );
  perform ledger.post_usdc_entries(v_payment, v_amount, v_kind);

  insert into ledger.wallet_links (chain_id, address, user_id)
  values (84532, v_from, v_user)
  on conflict (chain_id, address) do update set
    last_seen_at = now(),
    user_id = coalesce(ledger.wallet_links.user_id, excluded.user_id);

  if v_kind = 'paid' then
    v_days := ledger.membership_days(v_order.items);
    v_handle := coalesce(v_order.contact_handle, v_from);
    insert into ledger.entitlements (
      invoice_id, order_request_id, user_id, payer_address, contact_handle, items, status,
      delivery_token_hash, membership_tier, membership_days, membership_granted
    ) values (
      v_invoice.id,
      v_invoice.order_request_id,
      v_user,
      v_from,
      v_handle,
      v_order.items,
      case when v_user is null then 'pending_account' else 'granted' end,
      v_invoice.access_token_hash,
      case when v_days > 0 then 'daddy' else null end,
      v_days,
      false
    );
    update ledger.invoices
      set status = 'paid',
          paid_at = v_time,
          payer_address = v_from
      where id = v_invoice.id;
    update public.evie_order_requests
      set status = 'payment_confirmed'
      where id = v_invoice.order_request_id
        and status in ('pending', 'needs_info', 'confirmed');
    perform ledger.grant_usdc_access(v_invoice.id, v_user);
  elsif v_kind = 'late' and v_invoice.id is not null and v_invoice.status <> 'paid' then
    update ledger.invoices
      set status = 'late',
          payer_address = v_from
      where id = v_invoice.id;
  end if;

  return ledger.usdc_receipt(v_payment) || jsonb_build_object('idempotent', false);
exception when unique_violation then
  select * into v_existing
  from ledger.payments
  where chain_id = 84532 and tx_hash = v_tx and log_index = v_log;
  if found then
    if v_invoice_id is not null and v_existing.invoice_id is distinct from v_invoice_id then
      return jsonb_build_object('ok', false, 'reason', 'tx_already_used');
    end if;
    return ledger.usdc_receipt(v_existing.id) || jsonb_build_object('idempotent', true);
  end if;
  raise;
end
$fn$;

create or replace function public.evie_usdc_receipt(p_invoice uuid, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ledger, public, extensions, pg_temp
as $fn$
declare
  i ledger.invoices%rowtype;
  p ledger.payments%rowtype;
begin
  if p_invoice is null or p_token is null then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  select * into i from ledger.invoices where id = p_invoice;
  if not found or not ledger.token_ok(i.access_token_hash, p_token) then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  select * into p
  from ledger.payments
  where invoice_id = i.id and status = 'confirmed'
  order by created_at
  limit 1;
  if found then
    return ledger.usdc_receipt(p.id) || jsonb_build_object('idempotent', true);
  end if;
  return jsonb_build_object(
    'ok', true,
    'status', case when i.expires_at <= now() and i.status = 'open' then 'expired' else i.status end,
    'invoice_id', i.id,
    'order_id', i.order_request_id,
    'amount_base', trim(i.amount_base::text),
    'amount_display', ledger.usdc_display(i.amount_base),
    'usd_cents', i.usd_cents,
    'pay_to', i.pay_to,
    'token', i.token_address,
    'chain_id', 84532,
    'decimals', 6,
    'expires_at', i.expires_at,
    'created_at', i.created_at,
    'items', (select items from public.evie_order_requests where id = i.order_request_id),
    'testnet', true,
    'network', 'base-sepolia',
    'all_sales_final', true
  );
end
$fn$;

create or replace function public.evie_claim_usdc_access(p_invoice uuid, p_token text, p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = ledger, public, extensions, pg_temp
as $fn$
declare
  i ledger.invoices%rowtype;
  e ledger.entitlements%rowtype;
  p ledger.payments%rowtype;
begin
  if p_invoice is null or p_user is null or not ledger.token_ok(
    (select access_token_hash from ledger.invoices where id = p_invoice),
    p_token
  ) then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  select * into i from ledger.invoices where id = p_invoice for update;
  if i.status <> 'paid' then
    return jsonb_build_object('ok', false, 'reason', 'not_paid');
  end if;
  select * into e from ledger.entitlements where invoice_id = i.id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  if e.user_id is not null and e.user_id <> p_user then
    return jsonb_build_object('ok', false, 'reason', 'already_claimed');
  end if;
  update ledger.wallet_links
    set user_id = p_user,
        last_seen_at = now()
    where chain_id = 84532
      and address = e.payer_address
      and user_id is null;
  perform ledger.grant_usdc_access(i.id, p_user);
  select * into p from ledger.payments where invoice_id = i.id and status = 'confirmed' limit 1;
  return ledger.usdc_receipt(p.id) || jsonb_build_object('idempotent', e.user_id is not null);
end
$fn$;

create or replace function public.evie_usdc_list_open()
returns jsonb
language sql
stable
security definer
set search_path = ledger, public, pg_temp
as $fn$
  select coalesce(jsonb_agg(jsonb_build_object(
    'invoice_id', id,
    'amount_base', trim(amount_base::text),
    'pay_to', pay_to,
    'token', token_address,
    'created_at', created_at,
    'expires_at', expires_at,
    'status', status
  ) order by created_at), '[]'::jsonb)
  from ledger.invoices
  where status in ('open', 'expired')
    and paid_at is null
    and expires_at > now() - interval '2 hours';
$fn$;

revoke all on function public.evie_usdc_create_invoice(jsonb) from public;
revoke all on function public.evie_record_usdc_payment(jsonb) from public;
revoke all on function public.evie_usdc_receipt(uuid, text) from public;
revoke all on function public.evie_claim_usdc_access(uuid, text, uuid) from public;
revoke all on function public.evie_usdc_list_open() from public;

do $grants$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.evie_usdc_create_invoice(jsonb) from anon, authenticated;
    revoke all on function public.evie_record_usdc_payment(jsonb) from anon, authenticated;
    revoke all on function public.evie_usdc_receipt(uuid, text) from anon, authenticated;
    revoke all on function public.evie_claim_usdc_access(uuid, text, uuid) from anon, authenticated;
    revoke all on function public.evie_usdc_list_open() from anon, authenticated;
    revoke all on all tables in schema ledger from anon, authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.evie_usdc_create_invoice(jsonb) to service_role;
    grant execute on function public.evie_record_usdc_payment(jsonb) to service_role;
    grant execute on function public.evie_usdc_receipt(uuid, text) to service_role;
    grant execute on function public.evie_claim_usdc_access(uuid, text, uuid) to service_role;
    grant execute on function public.evie_usdc_list_open() to service_role;
  end if;
end
$grants$;

comment on table ledger.invoices is
  'One open USDC invoice per checkout attempt. amount_base is unique while open. Chain 84532 only.';
comment on table ledger.payments is
  'One row per Base Sepolia USDC Transfer log. Idempotent on chain_id + tx_hash + log_index.';
comment on table ledger.entries is
  'Append-only double-entry rows. Each payment posts a debit and a credit for the same base-unit amount.';
