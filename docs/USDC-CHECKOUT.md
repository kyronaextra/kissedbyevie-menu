# USDC checkout

Buyers can pay the existing checkout total in USDC from their own wallet. The page is still a static site. No server holds the money, and there is no card-to-crypto onramp.

## What the buyer does

1. On `/checkout`, they pick the same items and prices as the other payment methods.
2. They choose **Pay with USDC**.
3. The page shows the exact USDC amount (the checkout total, 1 USDC = 1 USD, 6 decimals) and the merchant address, plus a QR code for that transfer.
4. They either connect an injected wallet (`window.ethereum`) or copy the address and amount and send the USDC themselves.
5. The page reads the transaction receipt, or the USDC `Transfer` logs, from a public Base RPC. It accepts the payment only when all of these are true:
   - the receipt succeeded
   - the log is from the USDC contract for the active network
   - the recipient is the merchant address below
   - the amount is at least the price
6. The page shows that status and a Basescan link.
7. The buyer sends that transaction link to [t.me/eviesquirts](https://t.me/eviesquirts) to receive their content.

Crypto payments are final. The panel says to use USDC on Base only. While the testnet flag is on, the panel also says **TEST MODE**.

Venmo, Cash App, PayPal, and Amazon e-gift stay on the page. USDC does not add the Amazon fee.

## Fixed config

These values live in `usdc-config.js`. The page does not take them from the URL or from a form field.

| Setting | Value |
| --- | --- |
| Merchant wallet | `0xdb0857d91307703CCA312FaE7712e3C9dfe79E82` |
| Default network | Base Sepolia, chain id `84532` |
| Base Sepolia USDC | `0x036CbD53842c5426634e7929541eC2318f3dCF7e` |
| Base mainnet | chain id `8453`, USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`, **off** |
| Public RPCs | `https://sepolia.base.org` and `https://base-sepolia-rpc.publicnode.com` |
| Explorer | `https://sepolia.basescan.org/tx/` |

There is no API key and no private key in the repo. The buyer signs the transfer in their own wallet. Gas is ETH on Base. USDC does not pay the network fee.

Testnet USDC: [faucet.circle.com](https://faucet.circle.com). Testnet ETH comes from a Base Sepolia faucet.

## How a payment is checked

`usdc-verify.js` is the check, and `test/usdc-verify.test.js` covers it. A transfer counts only when the token contract, the recipient, and the amount all match. A transfer to any other address is ignored, even if the amount is larger. A failed receipt is ignored. One unit short of the price is not enough. Two transfers in the same transaction can add up to the price. USDC amounts use 6 decimals, so $55 is `55000000` base units, not an 18-decimal value.

The wallet path sends a plain ERC-20 `transfer` to that merchant. The manual path asks for a transaction hash or a Basescan URL, then reads that hash from the public RPC for the active network only.

## Flip to Base mainnet

Mainnet is the `BASE_MAINNET_ENABLED` flag in `usdc-config.js`. It is `false`, and `networks.base.enabled` uses that flag.

To accept real USDC on Base:

1. Set `BASE_MAINNET_ENABLED` to `true` in `usdc-config.js`.
2. Leave the merchant address as the constant already in that file.
3. Merge to `main`. The Render static site auto-deploys from `main`.

After that, checkout uses chain id `8453`, USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`, `https://mainnet.base.org`, and `https://basescan.org/tx/`. The test-mode banner goes away. The page warns that the transfer is real USDC and cannot be reversed.

Turning the flag on spends real money. Do it only when you mean to take mainnet payments.

## Orders saved on the site

The USDC payment itself does not go through the order API. Content is delivered after the buyer sends the Basescan link on Telegram.

If a buyer also submits the checkout form, the form still asks for a screenshot. `supabase/functions/evie-order-request/index.ts` can store `payment_method = usdc`, and `supabase/migrations/20261204120000_evie_usdc_payment_method.sql` allows that value. Those two are not part of the static-site deploy. Until they are applied, a saved order marked USDC is rejected by the current order API. The on-chain payment and the Telegram link do not depend on that.

## Test

```bash
node --test test/usdc-verify.test.js
```
