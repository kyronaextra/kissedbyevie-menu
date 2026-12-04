# USDC checkout

Buyers pay USDC from their own wallet to the storefront merchant. Nothing in this site custodies funds, and there is no card-to-crypto onramp.

## Checkout facts

These are the values this checkout uses.

| Fact | Value |
| --- | --- |
| Merchant | `0xdb0857d91307703CCA312FaE7712e3C9dfe79E82` (hardcoded in `usdc-config.js`, never from the buyer) |
| Default network | Base Sepolia, chain id `84532` |
| Default USDC | `0x036CbD53842c5426634e7929541eC2318f3dCF7e` (Circle testnet USDC, 6 decimals) |
| Mainnet flag | `EVIE_USDC.useMainnet` is `false` |
| Mainnet, only if that flag is turned on | Base chain id `8453`, USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` |
| Amount | The checkout total already on the page. Prices are not changed for USDC. |
| Proof | A USDC `Transfer` log to the merchant, token matches the active USDC, amount at least the total |
| Receipt | Buyer sends the BaseScan link to [t.me/eviesquirts](https://t.me/eviesquirts) |

The in-repo bot draft (`bot/EVIE_PERSONALITIES_EXAMPLE.json`) uses this same payee, test mode, and the menu/checkout vault split below.

## How a payment works

1. The tile sits last on `/checkout`, after Venmo, Cash App, PayPal, and Amazon e-gift. It expands in place.
2. The amount is `checkout.js` `total()`: catalog line prices plus tip. Amazon’s gift-card fee stays off unless Amazon is the selected method. USDC uses 6 decimals, so `$10.00` is `10000000` base units.
3. **Connect wallet & pay** uses `window.ethereum` (EIP-1193). The wallet is switched or added to the active chain, then it sends ERC-20 `transfer` to the merchant. The buyer confirms in the wallet. This page has no private key.
4. **I’ll pay manually** copies the merchant address. The QR is an EIP-681 transfer URI for the active USDC contract, chain, merchant, and amount.
5. Confirmation reads the public RPC (`https://sepolia.base.org` in test mode). It polls `Transfer` logs to the merchant after the tile is opened, or checks a pasted transaction hash. A payment counts only when the receipt succeeded, the log address is the active USDC, the recipient is the merchant, and one transfer is at least the price. Partial transfers are not added together.
6. After about 20 minutes with nothing seen, the tile links to Telegram. A paid receipt can be sent to Evie or copied as the BaseScan transaction link.

Crypto payments are final. Test mode is on, so buyers should not send real funds.

## Turn on Base mainnet

In `usdc-config.js`, set `useMainnet` to `true`. That selects Base mainnet, native USDC, `https://mainnet.base.org`, and `https://basescan.org`. Leave it `false` until real USDC should be accepted. Do not point the merchant at a value from the query string or a form.

## Deluxe vault prices (not changed)

The audit is real. This change does not pick a winner.

**$55 on `/menu`**

- `menu/index.html` renders `#boutiqueCatalog` with `menu-catalog.js`.
- The product `Deluxe Dropbox (900+ vault)` is stored as `price: 75`, `salePrice: 55`, `wasPrice: 75`.
- `buildCard()` displays `salePrice` (`$55`) on the card and on the add button. The banner text is the literal string `Today only: $55 (was $75) + live pics/videos if you pay today`.
- The bag button’s name is `bagName`: `Deluxe Dropbox Today Promo`, priced at that `$55`.

**$75 on `/checkout`**

- `checkout-catalog.js` item `deluxe` is `Deluxe Dropbox (900+ vault)` at `price: 75` (`storefrontPrice: 75` too).
- `checkout.js` `payableLines()` charges `item.price` from that catalog.
- With no promo unlock, the checkout catalog features `deluxe` at `$75`. The `$55` price is a separate SKU, `deluxe55` / `Deluxe Dropbox Today Promo`, and it stays hidden until a promo unlock (`?promo=55`, the codes `today55` / `evie55`, or a bag line already named `Deluxe Dropbox Today Promo`).
- USDC uses that same `total()`. It does not read `salePrice` from the menu.

`sale-config.js` only discounts the 10 / 20 / 50 pic bundles, and that window ended `2026-12-03T08:00:00.000Z`. It is not the vault price.
