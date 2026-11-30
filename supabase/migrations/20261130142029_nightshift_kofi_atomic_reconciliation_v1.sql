
create table public.ns_age_verifications (
 user_id uuid primary key references auth.users(id) on delete cascade,
 status text not null default 'unverified' check(status in ('unverified','pending','verified','rejected','expired','revoked')),
 verified_at timestamptz,
 updated_at timestamptz not null default now()
);
alter table public.ns_age_verifications enable row level security;
create policy ns_age_own_read on public.ns_age_verifications for select to authenticated using (user_id=(select auth.uid()));
grant select on public.ns_age_verifications to authenticated;

alter table public.ns_profiles
add constraint ns_profiles_avatar_owner check (avatar_path is null or avatar_path like user_id::text || '/%'),
add constraint ns_profiles_cover_owner check (cover_path is null or cover_path like user_id::text || '/%');

create or replace function public.ns_process_kofi_event(
 p_message_id text,
 p_transaction_id text,
 p_event_type text,
 p_order_reference text,
 p_amount_cents integer,
 p_currency text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
 v_event_id uuid;
 v_order public.ns_payment_orders%rowtype;
begin
 if coalesce(length(p_message_id),0) < 1 or coalesce(length(p_message_id),0)>200
    or coalesce(p_amount_cents,0)<=0 or coalesce(p_amount_cents,0)>100000000
    or coalesce(length(p_transaction_id),0)>200 then
  return jsonb_build_object('status','invalid');
 end if;
 insert into public.ns_payment_events(message_id,kofi_transaction_id,event_type,order_reference,amount_cents,currency,status)
 values (p_message_id,nullif(p_transaction_id,''),left(coalesce(p_event_type,''),100),left(coalesce(p_order_reference,''),100),p_amount_cents,left(coalesce(p_currency,''),8),'unmatched')
 on conflict do nothing returning id into v_event_id;
 if v_event_id is null then
  return jsonb_build_object('status','duplicate');
 end if;
 if p_event_type not in ('Donation','Shop Order') or p_currency <> 'USD'
    or p_order_reference is null or p_order_reference !~ '^NS-[A-F0-9]{16}$' then
  return jsonb_build_object('status','unmatched');
 end if;
 select * into v_order from public.ns_payment_orders
 where reference=p_order_reference for update;
 if not found then
  return jsonb_build_object('status','unmatched');
 end if;
 if v_order.status <> 'pending' or v_order.expires_at < now()
    or v_order.amount_cents <> p_amount_cents or v_order.currency <> p_currency then
  update public.ns_payment_events set status='review' where id=v_event_id;
  return jsonb_build_object('status','review');
 end if;
 update public.ns_payment_orders set status='paid',paid_at=now()
 where id=v_order.id;
 insert into public.ns_entitlements(workspace_id,user_id,pack_id,order_id)
 values(v_order.workspace_id,v_order.user_id,v_order.pack_id,v_order.id)
 on conflict(order_id) do nothing;
 update public.ns_payment_events set status='processed' where id=v_event_id;
 return jsonb_build_object('status','processed');
end;
$$;
revoke all on function public.ns_process_kofi_event(text,text,text,text,integer,text)
 from public,anon,authenticated;
grant execute on function public.ns_process_kofi_event(text,text,text,text,integer,text) to service_role;
