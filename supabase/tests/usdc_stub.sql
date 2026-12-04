-- Scratch schema for supabase/tests/usdc_ledger.sql.
-- Not a migration. Do not apply this to the hosted project.

create schema if not exists auth;
create table if not exists auth.users (
  id uuid primary key
);

create table if not exists public.evie_order_requests (
  id uuid primary key default gen_random_uuid(),
  request_id uuid unique not null,
  created_at timestamptz not null default now(),
  status text not null default 'pending' check (status in ('pending','confirmed','fulfilled','cancelled','payment_confirmed','payment_rejected','needs_info')),
  contact_platform text not null,
  contact_handle text not null check (char_length(contact_handle) between 2 and 80),
  notes text not null default '' check (char_length(notes) <= 500),
  payment_method text not null check (payment_method in ('cash_app','venmo','paypal','amazon_egift','amazon_gift_card','apple_pay')),
  items jsonb not null,
  initial_total_cents integer not null check (initial_total_cents between 0 and 250000),
  adult_confirmed boolean not null check (adult_confirmed),
  snapchat_handle text,
  telegram_handle text,
  x_handle text,
  tip_cents integer not null default 0,
  source text not null default 'legacy',
  payment_memo text
);

alter table public.evie_order_requests
  drop constraint if exists evie_order_requests_checkout_handles_check;
alter table public.evie_order_requests
  add constraint evie_order_requests_checkout_handles_check
  check (
    source <> 'checkout'
    or (
      (snapchat_handle is not null or telegram_handle is not null or x_handle is not null)
    )
  );

create table if not exists public.evie_memberships (
  user_id uuid primary key references auth.users (id) on delete cascade,
  tier text not null default 'none' check (tier in ('none','daddy','vault')),
  status text not null default 'pending' check (status in ('pending','active','expired','revoked')),
  activated_at timestamptz,
  expires_at timestamptz,
  updated_at timestamptz not null default now(),
  age_verified_at timestamptz
);

create table if not exists public.evie_customer_deliveries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  storage_path text not null unique,
  title text not null,
  kind text not null,
  mime_type text not null,
  status text not null default 'ready',
  delivered_at timestamptz not null default now(),
  delivered_by uuid,
  created_at timestamptz not null default now(),
  constraint evie_customer_deliveries_kind_check check (kind = any (array['photo','video'])),
  constraint evie_customer_deliveries_mime_type_check check (mime_type = any (array['image/jpeg','image/png','image/webp','video/mp4','video/webm'])),
  constraint evie_delivery_type check (
    (kind = 'photo' and mime_type like 'image/%')
    or (kind = 'video' and mime_type like 'video/%')
  ),
  constraint evie_delivery_path check (storage_path ~ (('^'::text || (user_id)::text) || '/[0-9a-f-]{36}\.(jpg|jpeg|png|webp|mp4|webm)$'))
);
