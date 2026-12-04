// Pure USDC checkout rules. No keys, no RPC, no database.
// Amounts are integer base units (USDC has 6 decimals). On the wire they are strings.
// Chain is Base Sepolia only. Mainnet is refused here on purpose.

export const TESTNET_CHAIN_ID = 84532;
export const BASE_SEPOLIA_USDC = "0x036cbd53842c5426634e7929541ec2318f3dcf7e";
export const DENIED_MAINNET_USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
export const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
export const USDC_DECIMALS = 6;
export const MIN_CONFIRMATIONS = 2;
export const INVOICE_TTL_MS = 15 * 60 * 1000;
export const DUST_MAX = 999;
export const CLOCK_SKEW_SEC = 120;
export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

const SALE_ENDS = Date.parse("2026-12-03T08:00:00.000Z");
const BUNDLE_SALE_CENTS = {bundle10: 500, bundle20: 1500, bundle50: 4500};
const CHECKOUT_ITEMS = [
  {id: "bundle10", name: "10 pics/vids", cents: 1000},
  {id: "bundle20", name: "20 pics/vids", cents: 2000},
  {id: "bundle50", name: "50 pics/vids", cents: 5000},
  {id: "deluxe", name: "Deluxe Dropbox (900+ vault)", cents: 7500},
  {id: "deluxe55", name: "Deluxe Dropbox Today Promo", cents: 5500},
  {id: "bg", name: "B/G Dropbox", cents: 3500},
  {id: "picks", name: "EVIE\u2019s Picks", cents: 3500},
  {id: "dickrate", name: "Video Dick Rate", cents: 3500},
  {id: "custom1", name: "Custom 1-min Video", cents: 7500},
  {id: "vip1", name: "VIP 1 Month", cents: 15000},
  {id: "vip3", name: "VIP 3 Months", cents: 30000},
];
const CHECKOUT_EXTRAS = [
  {name: "1 Month GFE", cents: 7000, single: true},
  {name: "FaceTimes", cents: 8500},
  {name: "Live Snap sessions", cents: 4000},
  {name: "Sexting \u00b7 10 Minutes", cents: 5500},
  {name: "GFE", cents: 7000, single: true},
  {name: "Custom Photo Set \u00b7 5 Photos", cents: 4500},
  {name: "Custom Video \u00b7 3 Minutes", cents: 6000},
  {name: "Same Day Turnaround", cents: 1500},
  {name: "Live Clips \u00b7 Sent to Your Chat", cents: 1000},
  {name: "Moan Your Name", cents: 1000},
  {name: "JOI Add-On", cents: 2000},
  {name: "Voice Note", cents: 1000},
  {name: "Sexting \u00b7 15 Minutes", cents: 4000},
  {name: "Sexting \u00b7 30 Minutes", cents: 7500},
  {name: "Live Snap Show \u00b7 2 Minutes", cents: 4000},
  {name: "Live Snap Show \u00b7 4 Minutes", cents: 6000},
];
const PROMO_CODES = new Set(["55", "today55", "evie55"]);
const PLATFORMS = ["telegram", "snapchat", "x", "onlyfans", "stripchat"];
const HANDLE_RE = /^[A-Za-z0-9_.@-]{2,80}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ADDRESS_RE = /^0x[a-f0-9]{40}$/;
const TX_RE = /^0x[a-f0-9]{64}$/;

export function normalizeAddress(value) {
  const text = String(value || "").trim().toLowerCase();
  if (!ADDRESS_RE.test(text) || text === ZERO_ADDRESS) return "";
  return text;
}

export function assertTestnetToken(address) {
  const token = String(address || "").trim().toLowerCase();
  if (token === DENIED_MAINNET_USDC) {
    return {ok: false, reason: "mainnet_refused"};
  }
  if (token !== BASE_SEPOLIA_USDC) return {ok: false, reason: "wrong_token"};
  return {ok: true, token};
}

export function usdCentsToBaseUnits(cents) {
  if (!Number.isSafeInteger(cents) || cents <= 0) {
    throw new Error("usd cents must be a positive integer");
  }
  return BigInt(cents) * 10000n;
}

export function formatBaseUnits(amount, decimals = USDC_DECIMALS) {
  if (typeof amount !== "bigint") throw new Error("amount must be a bigint");
  if (amount < 0n) throw new Error("amount must be positive");
  const scale = 10n ** BigInt(decimals);
  const whole = amount / scale;
  const frac = (amount % scale).toString().padStart(decimals, "0");
  return whole.toString() + "." + frac;
}

export function parseBaseUnits(value) {
  if (typeof value !== "string" || !/^[0-9]+$/.test(value)) {
    throw new Error("amount must be a base-unit string");
  }
  const amount = BigInt(value);
  if (amount <= 0n) throw new Error("amount must be positive");
  return amount;
}

export function chooseAmount(baseUnits, taken, startDust) {
  if (typeof baseUnits !== "bigint" || baseUnits <= 0n) throw new Error("bad base");
  const takenSet = taken instanceof Set ? taken : new Set(taken);
  const start = Number(startDust);
  if (!Number.isInteger(start) || start < 1 || start > DUST_MAX) throw new Error("bad dust");
  for (let n = 0; n < DUST_MAX; n += 1) {
    const dust = ((start - 1 + n) % DUST_MAX) + 1;
    const amount = baseUnits + BigInt(dust);
    if (!takenSet.has(amount.toString())) {
      return {amount, dust};
    }
  }
  throw new Error("no unique amount");
}

export function invoiceWire(parts) {
  const amount = typeof parts.amount === "bigint" ? parts.amount : parseBaseUnits(parts.amount);
  const token = assertTestnetToken(parts.token);
  if (!token.ok) throw new Error(token.reason);
  if (parts.chainId !== TESTNET_CHAIN_ID) throw new Error("wrong_chain");
  const payTo = normalizeAddress(parts.payTo);
  if (!payTo) throw new Error("bad payout");
  return {
    chain_id: TESTNET_CHAIN_ID,
    token: BASE_SEPOLIA_USDC,
    decimals: USDC_DECIMALS,
    pay_to: payTo,
    amount_base: amount.toString(),
    amount_display: formatBaseUnits(amount),
    usd_cents: parts.usdCents,
    testnet: true,
    network: "base-sepolia",
  };
}

function chargeCents(id, listCents, now) {
  const sale = BUNDLE_SALE_CENTS[id];
  if (sale == null) return listCents;
  if (Number.isFinite(SALE_ENDS) && now < SALE_ENDS) return sale;
  return listCents;
}

function promoAccepted(value) {
  return typeof value === "string" && PROMO_CODES.has(value.trim().toLowerCase());
}

export function priceOrder(body, now = Date.now()) {
  if (!body || typeof body !== "object") return {ok: false, error: "Invalid request"};
  if (body.website) return {ok: false, error: "Invalid request"};
  if (body.adult_confirmed !== true) return {ok: false, error: "18+ confirmation required"};
  if (body.sales_final_accepted !== true) {
    return {ok: false, error: "All sales are final. Confirm that before paying with USDC."};
  }
  if (!UUID_RE.test(body.request_id || "")) return {ok: false, error: "Invalid request ID"};
  const platform = typeof body.contact_platform === "string" ? body.contact_platform.trim().toLowerCase() : "";
  const handle = typeof body.contact_handle === "string" ? body.contact_handle.trim() : "";
  if (!PLATFORMS.includes(platform) || !HANDLE_RE.test(handle)) {
    return {ok: false, error: "Enter a username Evie can reach"};
  }
  const notes = body.notes == null ? "" : body.notes;
  if (typeof notes !== "string" || notes.trim().length > 500) {
    return {ok: false, error: "Notes need to be 500 characters or fewer"};
  }
  if (!Number.isSafeInteger(body.tip_cents) || body.tip_cents < 0 || body.tip_cents > 50000) {
    return {ok: false, error: "Invalid custom amount"};
  }
  if (!Array.isArray(body.items) || body.items.length > 30) return {ok: false, error: "Invalid item list"};
  const seen = new Set();
  const priced = [];
  let total = body.tip_cents;
  for (const item of body.items) {
    if (!item || typeof item !== "object") return {ok: false, error: "Invalid product selection"};
    if (!Number.isSafeInteger(item.qty) || item.qty < 1 || item.qty > 20) {
      return {ok: false, error: "Invalid product selection"};
    }
    if (typeof item.id === "string" && item.id) {
      const known = CHECKOUT_ITEMS.find((row) => row.id === item.id);
      if (!known || seen.has(known.id)) return {ok: false, error: "Invalid product selection"};
      seen.add(known.id);
      const unit = chargeCents(known.id, known.cents, now);
      priced.push({id: known.id, name: known.name, qty: item.qty, unit_cents: unit});
      total += unit * item.qty;
      continue;
    }
    if (typeof item.name !== "string") return {ok: false, error: "Invalid product selection"};
    const extra = CHECKOUT_EXTRAS.find((row) => row.name === item.name);
    if (!extra || seen.has(extra.name)) return {ok: false, error: "Invalid product selection"};
    if (extra.single && item.qty !== 1) return {ok: false, error: "Invalid product selection"};
    seen.add(extra.name);
    priced.push({name: extra.name, qty: item.qty, unit_cents: extra.cents});
    total += extra.cents * item.qty;
  }
  if (seen.has("deluxe") && seen.has("deluxe55")) return {ok: false, error: "Choose one Dropbox price"};
  if (seen.has("deluxe55") && !promoAccepted(body.promo_code)) {
    return {ok: false, error: "That Dropbox promo needs a valid code"};
  }
  if (total <= 0 || total > 250000) {
    return {ok: false, error: total > 250000 ? "Order exceeds $2,500 on this page" : "Add an item or a custom amount"};
  }
  const snap = platform === "snapchat" ? handle : null;
  const telegram = platform === "telegram" ? handle : null;
  const xHandle = platform === "x" ? handle : null;
  return {
    ok: true,
    items: priced,
    totalCents: total,
    tipCents: body.tip_cents,
    platform,
    handle,
    snap,
    telegram,
    xHandle,
    notes: notes.trim(),
    requestId: body.request_id,
  };
}

export function membershipDays(items) {
  let days = 0;
  for (const item of items || []) {
    const qty = Number.isInteger(item.qty) && item.qty > 0 ? item.qty : 1;
    if (item.id === "vip1") days += 30 * qty;
    else if (item.id === "vip3") days += 90 * qty;
    else if (item.name === "1 Month GFE") days += 30 * qty;
  }
  if (days <= 0) return null;
  return {tier: "daddy", days: Math.min(days, 3650)};
}

export function hexToBigInt(value) {
  const text = String(value || "").trim().toLowerCase();
  if (!/^0x[0-9a-f]+$/.test(text)) throw new Error("bad hex");
  return BigInt(text);
}

export function hexToNumber(value) {
  const n = hexToBigInt(value);
  if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("hex too large");
  return Number(n);
}

export function decodeTransferLog(log) {
  if (!log || !Array.isArray(log.topics) || log.topics.length < 3) return null;
  const topics = log.topics.map((topic) => String(topic).toLowerCase());
  if (topics[0] !== TRANSFER_TOPIC) return null;
  if (!/^0x[a-f0-9]{64}$/.test(topics[1]) || !/^0x[a-f0-9]{64}$/.test(topics[2])) return null;
  let amount;
  try { amount = hexToBigInt(log.data); } catch { return null; }
  const logIndexRaw = log.logIndex ?? log.log_index;
  const logIndex = typeof logIndexRaw === "number" ? logIndexRaw : hexToNumber(logIndexRaw);
  return {
    token: String(log.address || "").toLowerCase(),
    from: "0x" + topics[1].slice(-40),
    to: "0x" + topics[2].slice(-40),
    amount,
    logIndex,
  };
}

export function confirmationsOf(headBlock, txBlock) {
  if (!Number.isInteger(headBlock) || !Number.isInteger(txBlock)) return 0;
  if (headBlock < txBlock) return 0;
  return headBlock - txBlock + 1;
}

export function logsAgree(left, right) {
  if (!left || !right) return false;
  return left.token === right.token
    && left.from === right.from
    && left.to === right.to
    && left.amount === right.amount
    && left.logIndex === right.logIndex;
}

export function combineRpcObservations(primary, fallback) {
  if (!primary || !fallback) return {ok: false, reason: "rpc_unavailable"};
  if (primary.status !== "success" || fallback.status !== "success") {
    return {ok: false, reason: "tx_failed"};
  }
  if (!logsAgree(primary.transfer, fallback.transfer)) return {ok: false, reason: "rpc_mismatch"};
  if (primary.txBlock !== fallback.txBlock) return {ok: false, reason: "rpc_mismatch"};
  if (primary.blockTimestampSec !== fallback.blockTimestampSec) return {ok: false, reason: "rpc_mismatch"};
  const leftCount = Number.isInteger(primary.confirmations)
    ? primary.confirmations
    : confirmationsOf(primary.headBlock, primary.txBlock);
  const rightCount = Number.isInteger(fallback.confirmations)
    ? fallback.confirmations
    : confirmationsOf(fallback.headBlock, fallback.txBlock);
  return {
    ok: true,
    transfer: primary.transfer,
    txBlock: primary.txBlock,
    blockTimestampSec: primary.blockTimestampSec,
    confirmations: Math.min(leftCount, rightCount),
  };
}

export function evaluateTransfer(observed, expected) {
  const token = assertTestnetToken(observed && observed.token);
  if (expected.chainId !== TESTNET_CHAIN_ID) return {ok: false, reason: "wrong_chain"};
  if (!token.ok) return {ok: false, reason: token.reason};
  if (!observed || observed.status !== "success") return {ok: false, reason: "tx_failed"};
  const transfer = observed.transfer;
  if (!transfer) return {ok: false, reason: "transfer_missing"};
  if (transfer.token !== BASE_SEPOLIA_USDC) return {ok: false, reason: "wrong_token"};
  const payTo = normalizeAddress(expected.payTo);
  if (!payTo || transfer.to !== payTo) return {ok: false, reason: "wrong_recipient"};
  const wanted = typeof expected.amountBase === "bigint" ? expected.amountBase : parseBaseUnits(String(expected.amountBase));
  if (transfer.amount !== wanted) return {ok: false, reason: "wrong_amount"};
  const confirmations = confirmationsOf(observed.headBlock, observed.txBlock);
  const min = expected.minConfirmations || MIN_CONFIRMATIONS;
  if (confirmations < min) return {ok: false, reason: "low_confirmations", confirmations};
  if (observed.blockTimestampSec + CLOCK_SKEW_SEC < expected.createdAtSec) {
    return {ok: false, reason: "too_early", confirmations};
  }
  if (observed.blockTimestampSec > expected.expiresAtSec) {
    return {ok: true, status: "late", confirmations, transfer, txBlock: observed.txBlock, blockTimestampSec: observed.blockTimestampSec};
  }
  return {
    ok: true,
    status: "paid",
    confirmations,
    transfer,
    txBlock: observed.txBlock,
    blockTimestampSec: observed.blockTimestampSec,
  };
}

export function paymentKey(chainId, txHash, logIndex) {
  const hash = String(txHash || "").toLowerCase();
  if (chainId !== TESTNET_CHAIN_ID) throw new Error("wrong_chain");
  if (!TX_RE.test(hash)) throw new Error("bad tx");
  if (!Number.isInteger(logIndex) || logIndex < 0) throw new Error("bad log");
  return chainId + ":" + hash + ":" + logIndex;
}

export function decidePayment(state, input) {
  const key = paymentKey(input.chainId, input.txHash, input.logIndex);
  const existing = state.payments.get(key);
  if (existing) {
    if (existing.invoiceId !== state.invoice.id) return {ok: false, reason: "tx_already_used", key};
    return {ok: true, idempotent: true, status: existing.status, key, receiptId: existing.receiptId};
  }
  if (input.chainId !== TESTNET_CHAIN_ID) return {ok: false, reason: "wrong_chain", write: false};
  if (String(input.amountBase) !== String(state.invoice.amountBase)) {
    return {ok: false, reason: "wrong_amount", write: false};
  }
  if (normalizeAddress(input.to) !== normalizeAddress(state.invoice.payTo)) {
    return {ok: false, reason: "wrong_recipient", write: false};
  }
  const min = input.minConfirmations || MIN_CONFIRMATIONS;
  if (input.confirmations < min) return {ok: false, reason: "low_confirmations", write: false};
  if (input.blockTimestampSec + CLOCK_SKEW_SEC < state.invoice.createdAtSec) {
    return {ok: false, reason: "too_early", write: false};
  }
  if (state.invoice.status === "paid" || state.invoice.status === "late") {
    return {ok: true, status: "unmatched", write: "unmatched", key};
  }
  if (input.blockTimestampSec > state.invoice.expiresAtSec) {
    return {ok: true, status: "late", write: "late", key};
  }
  return {ok: true, status: "paid", write: "pay", key};
}

export function applyDecision(state, input) {
  const decision = decidePayment(state, input);
  if (!decision.ok || decision.write === false || decision.idempotent) return decision;
  const receiptId = decision.key;
  if (decision.write === "pay") {
    state.payments.set(decision.key, {invoiceId: state.invoice.id, status: "paid", receiptId});
    state.invoice.status = "paid";
    state.invoice.paidPaymentKey = decision.key;
    state.grants = (state.grants || 0) + 1;
  } else if (decision.write === "late") {
    state.payments.set(decision.key, {invoiceId: state.invoice.id, status: "late", receiptId});
    state.invoice.status = "late";
  } else if (decision.write === "unmatched") {
    state.payments.set(decision.key, {invoiceId: null, status: "unmatched", receiptId});
  }
  return Object.assign({}, decision, {idempotent: false, receiptId});
}

export function entryHash(prev, account, direction, amountBase, assetCode, ref) {
  const payload = [
    prev || "",
    account,
    direction,
    typeof amountBase === "bigint" ? amountBase.toString() : String(amountBase),
    assetCode,
    ref,
  ].join("|");
  return payload;
}

export function balancedEntries(amountBase, assetCode, paymentId, kind) {
  const amount = typeof amountBase === "bigint" ? amountBase.toString() : parseBaseUnits(String(amountBase)).toString();
  const credit = kind === "paid" ? "income:content-sales" : "liabilities:unapplied-usdc";
  const debitRef = "pay:" + paymentId + ":debit";
  const creditRef = "pay:" + paymentId + ":credit";
  return [
    {account: "assets:usdc:payout", direction: "debit", amount_base: amount, asset_code: assetCode, ref: debitRef},
    {account: credit, direction: "credit", amount_base: amount, asset_code: assetCode, ref: creditRef},
  ];
}

export function chainEntries(rows, hashFn) {
  let prev = "";
  return rows.map((row) => {
    const material = entryHash(prev, row.account, row.direction, row.amount_base, row.asset_code, row.ref);
    const entry_hash = hashFn(material);
    const next = Object.assign({}, row, {prev_hash: prev, entry_hash});
    prev = entry_hash;
    return next;
  });
}

export function entriesBalance(rows) {
  let net = 0n;
  for (const row of rows) {
    const amount = parseBaseUnits(row.amount_base);
    net += row.direction === "debit" ? amount : -amount;
  }
  return net === 0n;
}

export function findTransferLog(logs, expected) {
  const decoded = [];
  for (const log of logs || []) {
    const row = decodeTransferLog(log);
    if (!row) continue;
    decoded.push(row);
  }
  const wanted = typeof expected.amountBase === "bigint" ? expected.amountBase : parseBaseUnits(String(expected.amountBase));
  const payTo = normalizeAddress(expected.payTo);
  const matches = decoded.filter((row) => row.token === BASE_SEPOLIA_USDC && row.to === payTo && row.amount === wanted);
  if (matches.length !== 1) {
    return {ok: false, reason: matches.length === 0 ? "transfer_missing" : "ambiguous_transfer"};
  }
  return {ok: true, transfer: matches[0]};
}
