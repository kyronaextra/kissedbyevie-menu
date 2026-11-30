alter table public.ns_model_invites
 add column if not exists telegram_user_id bigint,
 add column if not exists delivery_status text not null default 'pending'
 check (delivery_status in ('pending','sent','failed')),
 add column if not exists sent_at timestamptz;
create index if not exists ns_model_invites_telegram_user_idx on public.ns_model_invites(telegram_user_id) where telegram_user_id is not null;
comment on column public.ns_model_invites.telegram_user_id is 'Private Telegram chat destination verified by an owner-mediated chat approval flow.';
comment on column public.ns_model_invites.delivery_status is 'Private pending/sent/failed invitation delivery state, not authority to approve a model.';