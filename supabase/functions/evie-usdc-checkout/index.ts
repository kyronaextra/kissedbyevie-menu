import { createClient } from "npm:@supabase/supabase-js@2";
import {
  BASE_SEPOLIA_USDC,
  MIN_CONFIRMATIONS,
  TESTNET_CHAIN_ID,
  TRANSFER_TOPIC,
  combineRpcObservations,
  confirmationsOf,
  decodeTransferLog,
  evaluateTransfer,
  findTransferLog,
  hexToNumber,
  priceOrder,
} from "./pay-logic.mjs";

// Wallet-to-wallet USDC on Base Sepolia. The static site cannot watch a chain
// or hold a payout key, and a second always-on Render service would be another
// place to deploy and keep awake. This function creates the invoice, reads two
// RPCs when the buyer (or a secret watch call) submits a transaction, and
// writes the ledger. It does not custody funds.

const ALLOWED = (Deno.env.get("EVIE_ALLOWED_ORIGINS") ||
  "https://kissedbyevie-menu.onrender.com,http://localhost:4173,http://127.0.0.1:4173,http://localhost:8080,http://127.0.0.1:8080")
  .split(",").map((item) => item.trim()).filter(Boolean);
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const supabase = SUPABASE_URL && SERVICE_ROLE
  ? createClient(SUPABASE_URL, SERVICE_ROLE, {auth: {persistSession: false, autoRefreshToken: false}})
  : null;
const ADMIN_ORDER_URL = (Deno.env.get("EVIE_ADMIN_URL") || "https://kissedbyevie-menu.onrender.com/admin.html").trim();
const DELIVERY_BUCKET = "evie-customer-deliveries";

function response(data: unknown, status: number, origin: string) {
  return new Response(JSON.stringify(data), {status, headers: {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": origin,
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type, apikey, authorization, x-client-info, x-evie-session, x-evie-watch-secret",
  }});
}

function payoutAddress() {
  return (Deno.env.get("PAYOUT_ADDRESS") || "").trim().toLowerCase();
}

function rpcUrls() {
  const primary = (Deno.env.get("BASE_SEPOLIA_RPC_URL") || "https://sepolia.base.org").trim();
  const fallback = (Deno.env.get("BASE_SEPOLIA_RPC_FALLBACK_URL") || "https://base-sepolia.publicnode.com").trim();
  if (!primary || !fallback || primary === fallback) return null;
  return [primary, fallback];
}

function minConfirmations() {
  const raw = Number(Deno.env.get("USDC_MIN_CONFIRMATIONS") || MIN_CONFIRMATIONS);
  if (!Number.isInteger(raw) || raw < MIN_CONFIRMATIONS) return MIN_CONFIRMATIONS;
  return raw;
}

function chainLocked() {
  const forced = (Deno.env.get("USDC_CHAIN_ID") || "").trim();
  return !forced || Number(forced) === TESTNET_CHAIN_ID;
}

async function rpc(url: string, method: string, params: unknown[]) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const result = await fetch(url, {
      method: "POST",
      headers: {"content-type": "application/json"},
      body: JSON.stringify({jsonrpc: "2.0", id: 1, method, params}),
      signal: controller.signal,
    });
    const body = await result.json();
    if (!result.ok || body.error) return null;
    return body.result;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function padTopic(address: string) {
  return "0x" + address.slice(2).toLowerCase().padStart(64, "0");
}

async function observe(url: string, txHash: string, expected: {amountBase: string; payTo: string}) {
  const receipt = await rpc(url, "eth_getTransactionReceipt", [txHash]);
  const headHex = await rpc(url, "eth_blockNumber", []);
  if (!receipt || !headHex || !receipt.blockNumber) return null;
  const found = findTransferLog(receipt.logs || [], expected);
  const block = await rpc(url, "eth_getBlockByNumber", [receipt.blockNumber, false]);
  if (!block || !block.timestamp) return null;
  const txBlock = hexToNumber(receipt.blockNumber);
  const headBlock = hexToNumber(headHex);
  return {
    status: receipt.status === "0x1" ? "success" : "failed",
    token: BASE_SEPOLIA_USDC,
    transfer: found.ok ? found.transfer : null,
    headBlock,
    txBlock,
    blockTimestampSec: hexToNumber(block.timestamp),
    confirmations: confirmationsOf(headBlock, txBlock),
  };
}

async function notifyPaid(text: string) {
  const token = (Deno.env.get("TELEGRAM_BOT_TOKEN") || "").trim();
  const chatId = (Deno.env.get("TELEGRAM_ALERT_CHAT_ID") || "").trim();
  if (!token || !chatId) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const result = await fetch("https://api.telegram.org/bot" + token + "/sendMessage", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({chat_id: chatId, text: text.slice(0, 3500), disable_web_page_preview: true}),
      signal: controller.signal,
    });
    if (!result.ok) console.error("Telegram alert failed", result.status);
  } catch (error) {
    console.error("Telegram alert failed", error instanceof Error ? error.name : "unknown");
  } finally {
    clearTimeout(timer);
  }
}

function scheduleAlert(text: string) {
  const pending = notifyPaid(text);
  const runtime = (globalThis as {EdgeRuntime?: {waitUntil?: (promise: Promise<unknown>) => void}}).EdgeRuntime;
  if (runtime && typeof runtime.waitUntil === "function") runtime.waitUntil(pending);
}

function alertText(row: Record<string, unknown>) {
  const items = Array.isArray(row.items)
    ? row.items.map((item) => {
      const rowItem = item as {qty?: number; name?: string};
      return (rowItem.qty || 1) + " × " + (rowItem.name || "item");
    }).join(", ")
    : "";
  const membership = row.membership as {granted?: boolean; expires_at?: string} | undefined;
  return [
    row.status === "paid" ? "USDC paid (Base Sepolia)" : "USDC " + String(row.status || "update") + " (Base Sepolia)",
    "Order: " + String(row.order_id || ""),
    "Amount: " + String(row.amount_display || row.amount_base || "") + " USDC",
    "Tx: https://sepolia.basescan.org/tx/" + String(row.tx_hash || ""),
    items ? "Items: " + items : "",
    membership && membership.granted ? "Membership through " + String(membership.expires_at || "") : "No member account linked yet",
    "All sales final. Testnet only.",
    "Admin: " + ADMIN_ORDER_URL,
  ].filter(Boolean).join("\n");
}

async function uploadReceipt(row: Record<string, unknown>) {
  if (!supabase || typeof row.delivery_path !== "string" || !row.delivery_path) return;
  const body = JSON.stringify({
    invoice_id: row.invoice_id,
    order_id: row.order_id,
    status: row.status,
    amount_base: row.amount_base,
    amount_display: row.amount_display,
    tx_hash: row.tx_hash,
    chain_id: TESTNET_CHAIN_ID,
    network: "base-sepolia",
    all_sales_final: true,
    items: row.items || [],
  });
  const upload = await supabase.storage.from(DELIVERY_BUCKET).upload(row.delivery_path, new Blob([body], {type: "application/json"}), {
    contentType: "application/json",
    upsert: true,
  });
  if (upload.error) console.error("Receipt upload failed", upload.error.name || "storage");
}

async function sessionUser(req: Request) {
  if (!supabase) return null;
  const jwt = (req.headers.get("x-evie-session") || "").trim();
  if (!jwt || jwt.length < 20) return null;
  const {data, error} = await supabase.auth.getUser(jwt);
  if (error || !data.user) return null;
  return data.user.id;
}

async function matchedUser(platform: string, handle: string, sessionId: string | null) {
  if (sessionId) return sessionId;
  if (!supabase) return null;
  const bare = handle.replace(/^@+/, "").toLowerCase();
  const ids = new Set<string>();
  const column = platform === "telegram" ? "telegram_handle" : platform === "snapchat" ? "snapchat_handle" : platform === "x" ? "x_handle" : "";
  if (column) {
    const profiles = await supabase.from("evie_member_profiles").select("user_id").or(column + ".ilike." + bare + "," + column + ".ilike.@" + bare);
    for (const row of profiles.data || []) {
      if (row.user_id) ids.add(row.user_id);
    }
  }
  const names = await supabase.from("evie_member_usernames").select("user_id").eq("normalized_username", bare);
  for (const row of names.data || []) {
    if (row.user_id) ids.add(row.user_id);
  }
  if (ids.size === 1) return [...ids][0];
  return null;
}

function rpcFailure(error: {code?: string; message?: string}, origin: string) {
  console.error("USDC ledger call failed", error.code || "unknown");
  if (error.code === "23514" || error.code === "P0001") {
    return response({ok: false, error: "Apply the USDC ledger migration before taking crypto payments."}, 503, origin);
  }
  return response({ok: false, error: "The payment ledger did not accept that update."}, 500, origin);
}

async function createInvoice(body: Record<string, unknown>, origin: string) {
  if (!supabase) return response({ok: false, error: "Backend not configured"}, 503, origin);
  if (!chainLocked()) return response({ok: false, error: "This checkout is locked to Base Sepolia."}, 503, origin);
  const payTo = payoutAddress();
  if (!/^0x[a-f0-9]{40}$/.test(payTo) || payTo === "0x0000000000000000000000000000000000000000") {
    return response({ok: false, error: "Set PAYOUT_ADDRESS before USDC checkout can open an invoice."}, 503, origin);
  }
  const priced = priceOrder(body);
  if (!priced.ok) return response({ok: false, error: priced.error}, 400, origin);
  const saved = await supabase.rpc("evie_usdc_create_invoice", {payload: {
    request_id: priced.requestId,
    usd_cents: priced.totalCents,
    tip_cents: priced.tipCents,
    items: priced.items,
    contact_platform: priced.platform,
    contact_handle: priced.handle,
    snapchat_handle: priced.snap,
    telegram_handle: priced.telegram,
    x_handle: priced.xHandle,
    notes: priced.notes,
    pay_to: payTo,
    adult_confirmed: true,
    sales_final_accepted: true,
  }});
  if (saved.error) return rpcFailure(saved.error, origin);
  const data = saved.data as {ok?: boolean; reason?: string; error?: string};
  if (!data || data.ok !== true) {
    const reason = data && data.reason === "payout_not_configured"
      ? "Set PAYOUT_ADDRESS before USDC checkout can open an invoice."
      : data && data.reason === "rate_limited"
        ? "Please wait before opening another USDC invoice."
        : "The invoice was not created.";
    const status = data && data.reason === "rate_limited" ? 429 : 400;
    return response({ok: false, error: reason}, status, origin);
  }
  return response(data, 201, origin);
}

async function confirmTx(invoice: Record<string, unknown>, txHash: string, userId: string | null, origin: string) {
  if (!supabase) return response({ok: false, error: "Backend not configured"}, 503, origin);
  const urls = rpcUrls();
  if (!urls) return response({ok: false, error: "Two different Base Sepolia RPC URLs are required."}, 503, origin);
  const expected = {amountBase: String(invoice.amount_base), payTo: String(invoice.pay_to)};
  const [left, right] = await Promise.all([
    observe(urls[0], txHash, expected),
    observe(urls[1], txHash, expected),
  ]);
  const combined = combineRpcObservations(left, right);
  if (!combined.ok) {
    const pending = combined.reason === "low_confirmations";
    return response({ok: false, error: pending ? "Waiting for confirmations." : "The transfer could not be verified on both RPCs.", reason: combined.reason}, pending ? 202 : 409, origin);
  }
  const verdict = evaluateTransfer({
    status: "success",
    token: combined.transfer.token,
    transfer: combined.transfer,
    headBlock: combined.txBlock + combined.confirmations - 1,
    txBlock: combined.txBlock,
    blockTimestampSec: combined.blockTimestampSec,
  }, {
    chainId: TESTNET_CHAIN_ID,
    payTo: String(invoice.pay_to),
    amountBase: String(invoice.amount_base),
    createdAtSec: Math.floor(Date.parse(String(invoice.created_at)) / 1000),
    expiresAtSec: Math.floor(Date.parse(String(invoice.expires_at)) / 1000),
    minConfirmations: minConfirmations(),
  });
  if (!verdict.ok) {
    return response({
      ok: false,
      error: verdict.reason === "low_confirmations" ? "Waiting for confirmations." : "That transaction does not pay this invoice.",
      reason: verdict.reason,
      confirmations: verdict.confirmations || combined.confirmations,
    }, verdict.reason === "low_confirmations" ? 202 : 409, origin);
  }
  const recorded = await supabase.rpc("evie_record_usdc_payment", {payload: {
    invoice_id: invoice.invoice_id,
    chain_id: TESTNET_CHAIN_ID,
    tx_hash: txHash,
    log_index: verdict.transfer.logIndex,
    from_address: verdict.transfer.from,
    to_address: verdict.transfer.to,
    token: BASE_SEPOLIA_USDC,
    amount_base: verdict.transfer.amount.toString(),
    block_number: verdict.txBlock,
    block_timestamp: new Date(verdict.blockTimestampSec * 1000).toISOString(),
    confirmations: verdict.confirmations,
    user_id: userId,
  }});
  if (recorded.error) return rpcFailure(recorded.error, origin);
  const data = recorded.data as Record<string, unknown>;
  if (!data || data.ok !== true) {
    return response({ok: false, error: "The payment was not recorded.", reason: data && data.reason}, 409, origin);
  }
  if (data.idempotent !== true) {
    scheduleAlert(alertText(data));
    await uploadReceipt(data);
  }
  return response(data, 200, origin);
}

async function verifyPayment(body: Record<string, unknown>, req: Request, origin: string) {
  if (!supabase) return response({ok: false, error: "Backend not configured"}, 503, origin);
  const invoiceId = String(body.invoice_id || "");
  const token = String(body.access_token || "");
  const txHash = String(body.tx_hash || "").trim().toLowerCase();
  if (!/^[0-9a-f-]{36}$/i.test(invoiceId) || token.length < 20 || !/^0x[a-f0-9]{64}$/.test(txHash)) {
    return response({ok: false, error: "Invoice, access token, and transaction are required."}, 400, origin);
  }
  const loaded = await supabase.rpc("evie_usdc_receipt", {p_invoice: invoiceId, p_token: token});
  if (loaded.error) return rpcFailure(loaded.error, origin);
  const invoice = loaded.data as Record<string, unknown>;
  if (!invoice || invoice.ok !== true) return response({ok: false, error: "That invoice was not found."}, 404, origin);
  if (invoice.status === "paid" && String(invoice.tx_hash || "").toLowerCase() === txHash) {
    return response(invoice, 200, origin);
  }
  const buyer = await sessionUser(req);
  const userId = await matchedUser(String(body.contact_platform || ""), String(body.contact_handle || ""), buyer);
  return confirmTx(invoice, txHash, userId, origin);
}

async function watchPayments(req: Request, origin: string) {
  if (!supabase) return response({ok: false, error: "Backend not configured"}, 503, origin);
  const secret = (Deno.env.get("USDC_WATCH_SECRET") || "").trim();
  const given = (req.headers.get("x-evie-watch-secret") || "").trim();
  if (!secret || given !== secret) return response({ok: false, error: "Watch secret required."}, 401, origin);
  const listed = await supabase.rpc("evie_usdc_list_open");
  if (listed.error) return rpcFailure(listed.error, origin);
  const invoices = Array.isArray(listed.data) ? listed.data as Record<string, unknown>[] : [];
  const urls = rpcUrls();
  if (!urls) return response({ok: false, error: "Two different Base Sepolia RPC URLs are required."}, 503, origin);
  const groups = new Map<string, Record<string, unknown>[]>();
  for (const invoice of invoices) {
    const payTo = String(invoice.pay_to || "");
    const list = groups.get(payTo) || [];
    list.push(invoice);
    groups.set(payTo, list);
  }
  const checked: unknown[] = [];
  for (const [payTo, group] of groups) {
    const head = await rpc(urls[0], "eth_blockNumber", []);
    if (!head) continue;
    const from = Math.max(0, hexToNumber(head) - 2000);
    const logs = await rpc(urls[0], "eth_getLogs", [{
      address: BASE_SEPOLIA_USDC,
      fromBlock: "0x" + from.toString(16),
      toBlock: "latest",
      topics: [TRANSFER_TOPIC, null, padTopic(payTo)],
    }]);
    for (const log of (Array.isArray(logs) ? logs : []).slice(0, 40)) {
      const transfer = decodeTransferLog(log);
      if (!transfer || !log.transactionHash) continue;
      const invoice = group.find((row) => String(row.amount_base) === transfer.amount.toString());
      if (!invoice) continue;
      const outcome = await confirmTx(invoice, String(log.transactionHash).toLowerCase(), null, origin);
      const payload = await outcome.json();
      checked.push({invoice_id: invoice.invoice_id, ok: payload.ok === true, status: payload.status || payload.reason || null});
    }
  }
  return response({ok: true, checked}, 200, origin);
}

async function claimAccess(body: Record<string, unknown>, req: Request, origin: string) {
  if (!supabase) return response({ok: false, error: "Backend not configured"}, 503, origin);
  const userId = await sessionUser(req);
  if (!userId) return response({ok: false, error: "Sign in before claiming this purchase."}, 401, origin);
  const invoiceId = String(body.invoice_id || "");
  const token = String(body.access_token || "");
  if (!/^[0-9a-f-]{36}$/i.test(invoiceId) || token.length < 20) {
    return response({ok: false, error: "Invoice and access token are required."}, 400, origin);
  }
  const claimed = await supabase.rpc("evie_claim_usdc_access", {p_invoice: invoiceId, p_token: token, p_user: userId});
  if (claimed.error) return rpcFailure(claimed.error, origin);
  const data = claimed.data as Record<string, unknown>;
  if (!data || data.ok !== true) return response({ok: false, error: "That receipt could not be claimed.", reason: data && data.reason}, 409, origin);
  if (data.idempotent !== true) await uploadReceipt(data);
  return response(data, 200, origin);
}

async function readReceipt(url: URL, origin: string) {
  if (!supabase) return response({ok: false, error: "Backend not configured"}, 503, origin);
  const invoiceId = url.searchParams.get("invoice") || "";
  const token = url.searchParams.get("token") || "";
  if (!/^[0-9a-f-]{36}$/i.test(invoiceId) || token.length < 20) {
    return response({ok: false, error: "Invoice and access token are required."}, 400, origin);
  }
  const loaded = await supabase.rpc("evie_usdc_receipt", {p_invoice: invoiceId, p_token: token});
  if (loaded.error) return rpcFailure(loaded.error, origin);
  const data = loaded.data as {ok?: boolean};
  if (!data || data.ok !== true) return response({ok: false, error: "That receipt was not found."}, 404, origin);
  return response(data, 200, origin);
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin") || "";
  if (origin && !ALLOWED.includes(origin)) return new Response("Origin not allowed", {status: 403});
  const allow = ALLOWED.includes(origin) ? origin : ALLOWED[0];
  if (req.method === "OPTIONS") return response({ok: true}, 200, allow);
  if (!chainLocked()) return response({ok: false, error: "This checkout is locked to Base Sepolia."}, 503, allow);
  if (req.method === "GET") return readReceipt(new URL(req.url), allow);
  if (req.method !== "POST") return response({ok: false, error: "Method not allowed"}, 405, allow);
  const raw = await req.text();
  if (raw.length > 12000) return response({ok: false, error: "Payload too large"}, 413, allow);
  let body: Record<string, unknown>;
  try { body = JSON.parse(raw); } catch { return response({ok: false, error: "Invalid request"}, 400, allow); }
  const action = String(body.action || "create");
  try {
    if (action === "create") return await createInvoice(body, allow);
    if (action === "verify") return await verifyPayment(body, req, allow);
    if (action === "watch") return await watchPayments(req, allow);
    if (action === "claim") return await claimAccess(body, req, allow);
    return response({ok: false, error: "Unknown action"}, 400, allow);
  } catch (error) {
    console.error("USDC handler failed", error instanceof Error ? error.name : "unknown");
    return response({ok: false, error: "Unable to complete that USDC request"}, 500, allow);
  }
});
