create policy ns_creator_application_insert on public.ns_creator_applications
for insert to authenticated with check (user_id=(select auth.uid()) and review_status='pending' and reviewed_at is null);
grant insert on public.ns_creator_applications to authenticated;

create table public.ns_resource_packs (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references public.ns_workspaces(id) on delete cascade,
 slug text not null check (slug ~ '^[a-z0-9-]{2,60}$'),
 title text not null check (length(title) between 1 and 100),
 amount_cents integer not null check (amount_cents > 0),
 currency text not null default 'USD' check (currency='USD'),
 active boolean not null default true,
 created_at timestamptz not null default now(),
 unique (workspace_id,slug),
 unique (workspace_id,amount_cents),
 unique (id,workspace_id)
);
create index ns_packs_active_idx on public.ns_resource_packs(workspace_id,active);
create table public.ns_pack_secrets (
 pack_id uuid primary key references public.ns_resource_packs(id) on delete cascade,
 dropbox_url text not null check (length(dropbox_url)<=2048),
 updated_at timestamptz not null default now()
);
create table public.ns_payment_orders (
 id uuid primary key default gen_random_uuid(),
 reference text not null unique default ('NS-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,16))),
 workspace_id uuid not null references public.ns_workspaces(id),
 pack_id uuid not null,
 user_id uuid not null references auth.users(id) on delete cascade,
 amount_cents integer not null check (amount_cents>0),
 currency text not null default 'USD' check(currency='USD'),
 status text not null default 'pending' check (status in ('pending','paid','expired','review')),
 created_at timestamptz not null default now(),
 expires_at timestamptz not null default (now()+interval '24 hours'),
 paid_at timestamptz,
 foreign key (pack_id,workspace_id) references public.ns_resource_packs(id,workspace_id)
);
create index ns_orders_user_idx on public.ns_payment_orders(user_id,created_at desc);
create index ns_orders_pending_idx on public.ns_payment_orders(expires_at) where status='pending';
create table public.ns_payment_events (
 id uuid primary key default gen_random_uuid(),
 message_id text not null unique check (length(message_id) between 1 and 200),
 kofi_transaction_id text unique,
 event_type text not null,
 order_reference text,
 amount_cents integer not null,
 currency text not null,
 status text not null default 'unmatched' check(status in ('unmatched','review','processed')),
 received_at timestamptz not null default now()
);
create table public.ns_entitlements (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references public.ns_workspaces(id),
 user_id uuid not null references auth.users(id) on delete cascade,
 pack_id uuid not null references public.ns_resource_packs(id),
 order_id uuid not null unique references public.ns_payment_orders(id),
 granted_at timestamptz not null default now(),
 revoked_at timestamptz
);
create index ns_entitlements_user_idx on public.ns_entitlements(user_id,granted_at desc);
create table public.ns_deliveries (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references public.ns_workspaces(id),
 recipient_user_id uuid not null references auth.users(id) on delete cascade,
 title text not null check(length(title) between 1 and 150),
 note text not null default '' check(length(note)<=2000),
 sent_at timestamptz not null default now(),
 revoked_at timestamptz
);
create index ns_deliveries_recipient_idx on public.ns_deliveries(recipient_user_id,sent_at desc);
create table public.ns_delivery_assets (
 delivery_id uuid primary key references public.ns_deliveries(id) on delete cascade,
 storage_path text,
 external_url text,
 check ((storage_path is not null) <> (external_url is not null))
);
alter table public.ns_resource_packs enable row level security;
alter table public.ns_pack_secrets enable row level security;
alter table public.ns_payment_orders enable row level security;
alter table public.ns_payment_events enable row level security;
alter table public.ns_entitlements enable row level security;
alter table public.ns_deliveries enable row level security;
alter table public.ns_delivery_assets enable row level security;
create policy ns_pack_public on public.ns_resource_packs for select to anon,authenticated using(active);
create policy ns_order_own on public.ns_payment_orders for select to authenticated using(user_id=(select auth.uid()));
create policy ns_entitlement_own on public.ns_entitlements for select to authenticated using(user_id=(select auth.uid()));
create policy ns_delivery_own on public.ns_deliveries for select to authenticated using(recipient_user_id=(select auth.uid()));
revoke all on public.ns_pack_secrets, public.ns_payment_events, public.ns_delivery_assets from PUBLIC,anon,authenticated;
grant select on public.ns_resource_packs to anon,authenticated;
grant select on public.ns_payment_orders, public.ns_entitlements, public.ns_deliveries to authenticated;
insert into storage.buckets(id,name,public,file_size_limit)
values ('ns-private-deliveries','ns-private-deliveries',false,104857600)
on conflict(id) do nothing;

insert into public.ns_resource_packs (workspace_id,slug,title,amount_cents)
select id, v.slug,v.title,v.amount_cents from public.ns_workspaces
cross join (values
 ('marketing-10','$10',1000),
 ('marketing-20','$20 kissedbyevie',2000),
 ('marketing-50','$50 kissedbyevie',5000),
 ('marketing-75','$75 Full',7500)
) as v(slug,title,amount_cents)
where public.ns_workspaces.slug='kissedbyevie'
on conflict(workspace_id,slug) do nothing;

-- Private Dropbox links are configured server-side, never in the public repository.
