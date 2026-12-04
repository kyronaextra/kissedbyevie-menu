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

## USDC checkout (Base Sepolia only)

`/checkout` keeps Venmo, Cash App, PayPal, and Amazon e-gift. **Pay with USDC** is an extra option. It is wallet-to-wallet: the buyer’s wallet sends Circle’s test USDC to `PAYOUT_ADDRESS`. This repo does not contain a private key, a seed phrase, or a payout address.

The payment logic is a Supabase Edge Function, `evie-usdc-checkout`, not a second Render service. The site is static, and a watcher only needs to run when a transaction is submitted. The function reads two RPCs, requires two confirmations, and writes the ledger. A separate always-on service would be another process to host for the same request-driven check.

Chain id **84532** and USDC `0x036CbD53842c5426634e7929541eC2318f3dCF7e` are fixed in the migration and the function. Setting an environment variable to mainnet is not enough to move this live. Mainnet needs a new migration and an explicit owner decision.

### What the owner sets before any real test

Do this in project `cmjhecwwjoeqpcownkol`. Do not put the service-role key in the static site.

```sh
supabase link --project-ref cmjhecwwjoeqpcownkol
supabase db push
supabase functions deploy evie-usdc-checkout --no-verify-jwt
supabase secrets set PAYOUT_ADDRESS=0xYourWallet
```

`PAYOUT_ADDRESS` is the wallet that should receive test USDC. It is not committed. Also set, if you want alerts and a backup RPC:

| Secret | Purpose |
| --- | --- |
| `PAYOUT_ADDRESS` | Required. Checksummed or lowercase `0x` address. |
| `BASE_SEPOLIA_RPC_URL` | Optional. Defaults to `https://sepolia.base.org`. |
| `BASE_SEPOLIA_RPC_FALLBACK_URL` | Optional. Defaults to `https://base-sepolia.publicnode.com`. Must be a different URL. |
| `USDC_MIN_CONFIRMATIONS` | Optional. Default `2`. Values below 2 are ignored. |
| `USDC_WATCH_SECRET` | Optional. Required only for `action: "watch"`, which scans recent transfers to open invoices. |
| `TELEGRAM_BOT_TOKEN` and `TELEGRAM_ALERT_CHAT_ID` | Same pair the order function already uses. Paid, late, and unmatched transfers send one alert. |
| `EVIE_ALLOWED_ORIGINS` | Optional. Same default origins as `evie-order-request`. |

`crypto-config.js` may include a WalletConnect project id from [cloud.walletconnect.com](https://cloud.walletconnect.com). MetaMask, Phantom’s EVM injection, and Coinbase Wallet work without it.

### Base Sepolia test

1. Apply the migration and deploy the function with `PAYOUT_ADDRESS` set to a wallet you control.
2. Install MetaMask, Phantom, or Coinbase Wallet and add Base Sepolia (chain id 84532) if the checkout prompt does not add it for you.
3. Get test ETH from a Base Sepolia faucet such as [Coinbase’s faucet](https://www.coinbase.com/faucets/base-ethereum-sepolia-faucet) or [Alchemy’s Base Sepolia faucet](https://www.alchemy.com/faucets/base-sepolia).
4. Get test USDC from [Circle’s faucet](https://faucet.circle.com/). Choose Base Sepolia. The token must be `0x036CbD53842c5426634e7929541eC2318f3dCF7e`.
5. Open `/checkout`, choose **Pay with USDC**, confirm you are 18+ and that all sales are final, connect the wallet, create the invoice, and send the **exact** amount. The amount is the dollar price in 6-decimal base units plus a unique remainder under 0.001 USDC. A rounded dollar amount will not match.
6. The page polls until two confirmations. The receipt is `/checkout/receipt.html`. VIP months activate `evie_memberships` when the wallet or checkout username matches one member account. `age_verified_at` is not set by a checkbox, so the private gallery stays behind the existing age review. A JSON receipt is stored on `evie_customer_deliveries` when that member id exists.
7. Sending the same transaction again returns the same receipt and does not add a second membership period.

Local checks that do not touch the live project:

```sh
node --test supabase/functions/evie-usdc-checkout/pay-logic.test.mjs
```

`supabase/tests/usdc_ledger.sql` can be applied to a scratch Postgres after `supabase/tests/usdc_stub.sql` and the migration. It checks amount dust, two-RPC-independent recording, idempotency, and the append-only ledger. It does not run against the hosted database from this repo.

### Going to mainnet later

The owner has to choose that on purpose. Replace the chain check, the USDC address check, and the asset seed in a new migration, point the RPCs at Base mainnet, and deploy again. Keep `PAYOUT_ADDRESS` as an environment variable. Do not flip `USDC_CHAIN_ID`; any value other than 84532 makes the function refuse to run.

## Operations

[Storefront operations](docs/STOREFRONT_OPERATIONS.md) covers account setup and recovery, gallery permissions, migrations, checkout deployment and Telegram connection details. [Admin control room](docs/ADMIN_CONTROL_ROOM.md) covers administrative access.

The Render configuration specifies asset decoding and static publishing. Its comments record that the existing service was not Blueprint-managed; verify the actual service settings before deployment.

Keep service-role keys, worker credentials and private media out of frontend code and Git.
