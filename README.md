# Kissed by Evie — Storefront

Creator storefront with member accounts, checkout requests, private-gallery access controls and an admin workspace.

[Website](https://kissedbyevie-menu.onrender.com/)

## Project structure

| Area | Files |
| --- | --- |
| Storefront | `index.html`, `menu/`, `checkout/`, `gallery/`, `about/` |
| Member access | `member-auth.js`, `member-config.js` |
| Member lounge and gallery | `daddy-lounge.js`, `daddy-gallery.js` |
| Orders | `checkout.js`, `order-config.js` |
| Backend | `supabase/` migrations and Edge Functions |
| Optional workers | `docker/` |
| Static hosting | `render.yaml` |

## Engineering decisions

The storefront is static; privileged operations belong in Supabase Edge Functions. Members use a unique username and PIN backed by Supabase Auth, with email verification for setup. Username selection, paid membership and age verification are separate checks.

Private media uses restricted storage and short-lived signed URLs. Checkout records an order and payment evidence for review; saving an order does not confirm payment. Ko-fi tips are separate from purchases.

## Preview locally

With Python 3, from the repository root:

```sh
python3 scripts/decode-assets.py
python3 -m http.server 8080 --bind 127.0.0.1
```

Open http://127.0.0.1:8080. Static serving does not emulate authentication, Edge Functions or private storage. Use test data and a separate development backend for integration testing.

## Integration status

- Private-gallery code requires approved membership and independent age verification. The recorded Dropbox import is incomplete.
- Checkout requires the order migrations and Edge Functions to be deployed.
- The personal Telegram inbox requires a separately authorized, running listener. Its recorded connection is not complete.
- The static host cannot receive Ko-fi webhooks; that needs a separate backend.
- A self-declared age checkbox is not independent age verification.

## Operations

[Storefront operations](docs/STOREFRONT_OPERATIONS.md) covers account setup and recovery, gallery permissions, migrations, checkout deployment and Telegram connection details. [Admin control room](docs/ADMIN_CONTROL_ROOM.md) covers administrative access.

The Render configuration specifies asset decoding and static publishing. Its comments record that the existing service was not Blueprint-managed; verify the actual service settings before deployment.

Keep service-role keys, worker credentials and private media out of frontend code and Git.
