# NIGHTSHIFT shared storefront backend — deployed 2026-11-30

This document covers the **additive** NIGHTSHIFT backend deployed to Supabase project `cmjhecwwjoeqpcownkol`. The existing Evie production tables, authentication, deliveries, and order APIs remain unchanged.

## Applied migration versions

- `20261130141943_nightshift_workspaces_profiles_v1.sql`
- `20261130142012_nightshift_resource_delivery_v1.sql`
- `20261130142029_nightshift_kofi_atomic_reconciliation_v1.sql`

The repository intentionally **does not contain private Dropbox URLs**. The four private links are configured directly in `public.ns_pack_secrets`, a restricted RLS table with no public or authenticated read grants.

## Workspace and account model

- `ns_workspaces`: reusable tenant/workspace records; seeded `kissedbyevie`.
- `ns_workspace_members`: approved `owner`, `manager`, or `creator` memberships. This table cannot be self-edited.
- `ns_profiles`: unique case-insensitive usernames, `client` or `model` preference, display name, bio, avatar and cover paths. All public visibility requires an approved moderation status.
- `ns_creator_applications`: a model may apply, but cannot approve themselves.
- `ns_age_verifications`: service-managed 18+ authorization status. A self-reported checkbox is not equivalent to verification.
- Guest browsing does not create a Supabase user. No gender-based authorization rules.

All new public-schema tables have RLS. Private profile media live in `ns-profile-media` and may only be uploaded/read by their authenticated owner. The private `ns-private-deliveries` bucket does not allow browser uploads or direct reads.

## Resource pack configuration

For `kissedbyevie`:
- `marketing-10`, $10, title `$10`
- `marketing-20`, $20, title `$20 kissedbyevie`
- `marketing-50`, $50, title `$50 kissedbyevie`
- `marketing-75`, $75, title `$75 Full`

Pack titles and prices are public. Access URLs are never included in repository code, public profile data, or public product queries.

## Deployed Edge Functions

- `ns-kofi-webhook` (`verify_jwt=false`, verified Ko-fi token in request body)
- `ns-order-create` (`verify_jwt=true`, authenticated and independently age-verified users only)
- `ns-resource-access` (`verify_jwt=true`, checks signed-in user, age verification, entitlement/delivery ownership and revocation)

All three source files are tracked under `supabase/functions/`. The functions use a pinned Supabase SDK version, small request bodies, no-store responses, and scoped lookups.

Webhook URL:
`https://cmjhecwwjoeqpcownkol.supabase.co/functions/v1/ns-kofi-webhook`

### Payment matching

1. Signed-in, verified client selects a resource pack; `ns-order-create` returns a unique `NS-XXXXXXXXXXXXXXXX` reference.
2. Customer completes payment using the **existing Ko-fi embed** and writes that exact reference into their Ko-fi payment message.
3. Ko-fi POSTs URL-encoded `data` JSON to the webhook.
4. The backend validates the private `KOFI_VERIFICATION_TOKEN`, rejects test events, parses actual cents and currency, and runs the atomic `ns_process_kofi_event` RPC.
5. Only a valid, pending, unexpired order with an exact USD price match is marked paid and granted a single entitlement.
6. `ns-resource-access` returns a resource URL only to the authorized, age-verified member.

Unmatched, duplicated, expired, missing-reference, and wrong-price payments cannot self-grant access. Unmatched Ko-fi payments need manual investigation or support; do not silently match by payer name, email, or amount. Ko-fi tips without a valid order reference remain tips, not automatic purchases.

## **Required before public launch**

1. In **Supabase Dashboard > Edge Functions > Secrets**, privately configure `KOFI_VERIFICATION_TOKEN` matching the token displayed in the **Ko-fi account receiving payments**. Never paste the token into GitHub, public JS, or chat.
2. In Ko-fi webhook settings, set the URL above **only after the secret is configured**. Send a non-purchase test event first.
3. Finish independent age verification and a protected administrative workflow to mark `ns_age_verifications.status='verified'`. Until then, the order/create and resource/access APIs deliberately deny access.
4. Build the frontend join/onboarding flow, creator review, profile moderation, payment reference instructions, payment-status polling, private locker and download UI. None of those pages are automatically added by applying backend migrations.
5. Run a real small-value staging/controlled payment with a new account and matching order reference, verify Ko-fi retry handling, URL delivery and revocation; verify direct browsing to another member's content fails.
6. Connect an approved workspace owner to the workspace membership table through a privileged admin workflow; the seeded workspace has no automatically assigned owner.
7. Confirm Ko-fi's current terms permit the particular non-explicit marketing resources and transactional use of the embedded tipping interface.

## Security and performance verification

A rollback-only SQL test passed:
- Exact payment amount creates one entitlement.
- Replaying the event does not create a second entitlement.
- Wrong amount places the event in review.
- Missing order reference does not grant access.
- `anon` and `authenticated` cannot call the privileged reconciliation RPC.
- Those roles cannot SELECT the private pack-link or payment-event tables.

New NS tables have indexes for workspace/pack lookup, username lookup, user orders, recipient deliveries and entitlements. The Ko-fi panel already lazy-loads near the viewport; preserve this behavior for site speed.

**Outstanding:** a full browser + live Ko-fi end-to-end test has NOT been run. Supabase advisor reports pre-existing security warnings on `tg_agent_exec` and `tg_site_order_exec` and a leaked-password-protection Auth warning, plus pre-existing performance suggestions. Review those functions before adjusting production permissions.

## Existing frontend

- `kofi-tip.js` formerly embedded an older Ko-fi account. This branch updates the URL to `ko-fi.com/kissedbyevie`.
- `tip/index.html` retains its lazy-loaded widget and removes a `preview=true` parameter.
- This branch is review-only until merged; the active static Render frontend has not been rebuilt from the branch.
