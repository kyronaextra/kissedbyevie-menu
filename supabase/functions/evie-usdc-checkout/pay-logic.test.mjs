import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  TESTNET_CHAIN_ID,
  BASE_SEPOLIA_USDC,
  DENIED_MAINNET_USDC,
  TRANSFER_TOPIC,
  MIN_CONFIRMATIONS,
  applyDecision,
  assertTestnetToken,
  balancedEntries,
  chainEntries,
  chooseAmount,
  combineRpcObservations,
  decidePayment,
  decodeTransferLog,
  entriesBalance,
  evaluateTransfer,
  findTransferLog,
  formatBaseUnits,
  invoiceWire,
  membershipDays,
  parseBaseUnits,
  paymentKey,
  priceOrder,
  usdCentsToBaseUnits,
} from "./pay-logic.mjs";

const PAY_TO = "0x1111111111111111111111111111111111111111";
const PAYER = "0x2222222222222222222222222222222222222222";

function padAddress(address) {
  return "0x" + address.slice(2).toLowerCase().padStart(64, "0");
}

function transferLog(amount, opts = {}) {
  const to = opts.to || PAY_TO;
  const from = opts.from || PAYER;
  const token = opts.token || BASE_SEPOLIA_USDC;
  return {
    address: token,
    topics: [TRANSFER_TOPIC, padAddress(from), padAddress(to)],
    data: "0x" + amount.toString(16),
    logIndex: "0x" + (opts.logIndex == null ? 3 : opts.logIndex).toString(16),
  };
}

function observed(amount, opts = {}) {
  const log = transferLog(typeof amount === "bigint" ? amount : BigInt(amount), opts);
  return {
    status: opts.status || "success",
    token: (opts.token || BASE_SEPOLIA_USDC),
    transfer: decodeTransferLog(log),
    headBlock: opts.headBlock == null ? 110 : opts.headBlock,
    txBlock: opts.txBlock == null ? 100 : opts.txBlock,
    blockTimestampSec: opts.blockTimestampSec == null ? 1_700_000_000 : opts.blockTimestampSec,
  };
}

function expected(amount, opts = {}) {
  return {
    chainId: TESTNET_CHAIN_ID,
    payTo: opts.payTo || PAY_TO,
    amountBase: typeof amount === "bigint" ? amount : BigInt(amount),
    createdAtSec: opts.createdAtSec == null ? 1_700_000_000 - 60 : opts.createdAtSec,
    expiresAtSec: opts.expiresAtSec == null ? 1_700_000_000 + 600 : opts.expiresAtSec,
    minConfirmations: opts.minConfirmations || MIN_CONFIRMATIONS,
  };
}

test("usd cents become 6-decimal base units, and the wire amount is a string", () => {
  assert.equal(usdCentsToBaseUnits(15000), 150_000_000n);
  assert.equal(usdCentsToBaseUnits(1), 10_000n);
  const {amount, dust} = chooseAmount(usdCentsToBaseUnits(1000), new Set(), 42);
  assert.equal(dust, 42);
  assert.equal(amount, 10_000_000n + 42n);
  const wire = invoiceWire({
    amount,
    token: BASE_SEPOLIA_USDC.toUpperCase(),
    chainId: TESTNET_CHAIN_ID,
    payTo: PAY_TO.toUpperCase(),
    usdCents: 1000,
  });
  assert.equal(typeof wire.amount_base, "string");
  assert.equal(wire.amount_base, "10000042");
  assert.equal(wire.amount_display, "10.000042");
  assert.equal(wire.chain_id, 84532);
  assert.equal(wire.testnet, true);
  assert.equal(parseBaseUnits(wire.amount_base), amount);
  assert.throws(() => parseBaseUnits(10.5), /base-unit string/);
  assert.throws(() => parseBaseUnits("10.5"), /base-unit string/);
  assert.throws(() => invoiceWire({
    amount,
    token: DENIED_MAINNET_USDC,
    chainId: TESTNET_CHAIN_ID,
    payTo: PAY_TO,
    usdCents: 1000,
  }), /mainnet_refused/);
});

test("open invoices never share an amount, and the plain dollar amount is not used", () => {
  const base = usdCentsToBaseUnits(3500);
  const taken = new Set();
  const first = chooseAmount(base, taken, 1);
  taken.add(first.amount.toString());
  const second = chooseAmount(base, taken, 1);
  assert.equal(first.amount, base + 1n);
  assert.equal(second.amount, base + 2n);
  assert.notEqual(first.amount, second.amount);
  assert.notEqual(first.amount, base);
  const full = new Set();
  for (let dust = 1; dust <= 999; dust += 1) full.add((base + BigInt(dust)).toString());
  assert.throws(() => chooseAmount(base, full, 7), /no unique amount/);
});

test("a transfer matches only the exact token, recipient, amount, and confirmation depth", () => {
  const amount = 35_000_123n;
  const good = evaluateTransfer(observed(amount), expected(amount));
  assert.equal(good.ok, true);
  assert.equal(good.status, "paid");
  assert.equal(good.confirmations, 11);
  assert.equal(good.transfer.logIndex, 3);
  assert.equal(good.transfer.from, PAYER);

  assert.equal(evaluateTransfer(observed(amount + 1n), expected(amount)).reason, "wrong_amount");
  assert.equal(evaluateTransfer(observed(amount, {to: "0x3333333333333333333333333333333333333333"}), expected(amount)).reason, "wrong_recipient");
  assert.equal(evaluateTransfer(observed(amount, {token: DENIED_MAINNET_USDC}), expected(amount)).reason, "mainnet_refused");
  assert.equal(evaluateTransfer(observed(amount, {headBlock: 100}), expected(amount)).reason, "low_confirmations");
  assert.equal(evaluateTransfer(observed(amount, {status: "reverted"}), expected(amount)).reason, "tx_failed");
  assert.equal(evaluateTransfer(observed(amount, {blockTimestampSec: 1_700_000_700}), expected(amount, {expiresAtSec: 1_700_000_600})).status, "late");
  assert.equal(evaluateTransfer(
    observed(amount, {blockTimestampSec: 1_699_000_000}),
    expected(amount, {createdAtSec: 1_700_000_000}),
  ).reason, "too_early");
  assert.equal(assertTestnetToken(DENIED_MAINNET_USDC).reason, "mainnet_refused");
});

test("two RPCs must agree before a payment can count", () => {
  const amount = 10000001n;
  const left = observed(amount);
  const right = observed(amount, {headBlock: 105});
  const agreed = combineRpcObservations(left, right);
  assert.equal(agreed.ok, true);
  assert.equal(agreed.confirmations, 6);
  const drifted = combineRpcObservations(left, observed(amount + 1n));
  assert.equal(drifted.reason, "rpc_mismatch");
  assert.equal(combineRpcObservations(left, null).reason, "rpc_unavailable");
  const found = findTransferLog([
    transferLog(1n, {logIndex: 0}),
    transferLog(amount, {logIndex: 4}),
  ], {amountBase: amount, payTo: PAY_TO});
  assert.equal(found.ok, true);
  assert.equal(found.transfer.logIndex, 4);
  assert.equal(findTransferLog([
    transferLog(amount, {logIndex: 1}),
    transferLog(amount, {logIndex: 2}),
  ], {amountBase: amount, payTo: PAY_TO}).reason, "ambiguous_transfer");
});

test("the same chain transaction and log is idempotent and cannot pay a second invoice", () => {
  const invoice = {
    id: "inv-1",
    status: "open",
    amountBase: "10000007",
    payTo: PAY_TO,
    createdAtSec: 1_000,
    expiresAtSec: 2_000,
  };
  const state = {invoice, payments: new Map(), grants: 0};
  const input = {
    chainId: TESTNET_CHAIN_ID,
    txHash: "0x" + "ab".repeat(32),
    logIndex: 7,
    amountBase: "10000007",
    to: PAY_TO.toUpperCase(),
    confirmations: 2,
    blockTimestampSec: 1_500,
    minConfirmations: 2,
  };
  const first = applyDecision(state, input);
  assert.equal(first.status, "paid");
  assert.equal(first.idempotent, false);
  assert.equal(state.grants, 1);
  const replay = applyDecision(state, input);
  assert.equal(replay.idempotent, true);
  assert.equal(replay.status, "paid");
  assert.equal(state.grants, 1);
  assert.equal(state.payments.size, 1);

  const other = {
    invoice: Object.assign({}, invoice, {id: "inv-2", status: "open"}),
    payments: state.payments,
    grants: 0,
  };
  const stolen = decidePayment(other, input);
  assert.equal(stolen.reason, "tx_already_used");
  assert.equal(paymentKey(TESTNET_CHAIN_ID, input.txHash, 7), first.key);
});

test("a short confirmation or a mismatched amount does not write a payment", () => {
  const state = {
    invoice: {
      id: "inv-1",
      status: "open",
      amountBase: "5000001",
      payTo: PAY_TO,
      createdAtSec: 1_000,
      expiresAtSec: 5_000,
    },
    payments: new Map(),
    grants: 0,
  };
  const low = applyDecision(state, {
    chainId: TESTNET_CHAIN_ID,
    txHash: "0x" + "cd".repeat(32),
    logIndex: 0,
    amountBase: "5000001",
    to: PAY_TO,
    confirmations: 1,
    blockTimestampSec: 2_000,
  });
  assert.equal(low.reason, "low_confirmations");
  assert.equal(state.payments.size, 0);
  const wrong = applyDecision(state, {
    chainId: TESTNET_CHAIN_ID,
    txHash: "0x" + "ef".repeat(32),
    logIndex: 0,
    amountBase: "5000002",
    to: PAY_TO,
    confirmations: 3,
    blockTimestampSec: 2_000,
  });
  assert.equal(wrong.reason, "wrong_amount");
  assert.equal(state.grants, 0);
});

test("paid entries balance and hash-chain, including a late receipt", () => {
  const hash = (material) => createHash("sha256").update(material).digest("hex");
  const paid = chainEntries(balancedEntries(150000042n, "USDC", "pay-1", "paid"), hash);
  const late = chainEntries(balancedEntries("10", "USDC", "pay-2", "late"), hash);
  const rows = paid.concat(late.map((row) => {
    const material = [paid[1].entry_hash, row.account, row.direction, row.amount_base, row.asset_code, row.ref].join("|");
    return Object.assign({}, row, {prev_hash: paid[1].entry_hash, entry_hash: hash(material)});
  }));
  assert.equal(entriesBalance(paid), true);
  assert.equal(paid[0].account, "assets:usdc:payout");
  assert.equal(paid[0].direction, "debit");
  assert.equal(paid[1].account, "income:content-sales");
  assert.equal(paid[1].prev_hash, paid[0].entry_hash);
  assert.equal(late[1].account, "liabilities:unapplied-usdc");
  assert.notEqual(rows[2].prev_hash, "");
  assert.equal(rows[0].amount_base, "150000042");
});

test("server prices ignore the browser and keep VIP and bundle amounts", () => {
  const priced = priceOrder({
    request_id: "8d8a6a2e-3c1b-4f4e-9c1a-6b5d4e3f2a10",
    adult_confirmed: true,
    sales_final_accepted: true,
    contact_platform: "telegram",
    contact_handle: "evie_fan",
    tip_cents: 250,
    items: [{id: "vip1", qty: 1, price: 1}, {id: "bundle10", qty: 2, price: 1}],
    notes: "",
  }, Date.parse("2026-12-04T12:00:00.000Z"));
  assert.equal(priced.ok, true);
  assert.equal(priced.totalCents, 15000 + 1000 * 2 + 250);
  assert.equal(priced.items[0].unit_cents, 15000);
  assert.equal(priced.items[1].unit_cents, 1000);
  assert.equal(membershipDays(priced.items).days, 30);
  assert.equal(membershipDays([{id: "vip3", qty: 1}, {name: "1 Month GFE", qty: 1}]).days, 120);
  assert.equal(membershipDays([{id: "bundle10", qty: 1}]), null);

  const gated = priceOrder({
    request_id: "8d8a6a2e-3c1b-4f4e-9c1a-6b5d4e3f2a10",
    adult_confirmed: true,
    sales_final_accepted: false,
    contact_platform: "telegram",
    contact_handle: "evie_fan",
    tip_cents: 0,
    items: [{id: "vip1", qty: 1}],
  });
  assert.equal(gated.ok, false);
  assert.match(gated.error, /final/i);

  const underage = priceOrder({
    request_id: "8d8a6a2e-3c1b-4f4e-9c1a-6b5d4e3f2a10",
    adult_confirmed: false,
    sales_final_accepted: true,
    contact_platform: "x",
    contact_handle: "fan",
    tip_cents: 0,
    items: [{id: "bg", qty: 1}],
  });
  assert.match(underage.error, /18\+/);
});

test("a transfer topic that is not ERC-20 Transfer is ignored", () => {
  const log = transferLog(10n);
  log.topics[0] = "0x" + "11".repeat(32);
  assert.equal(decodeTransferLog(log), null);
  assert.equal(formatBaseUnits(1n), "0.000001");
  assert.equal(formatBaseUnits(1_000_000n), "1.000000");
});
