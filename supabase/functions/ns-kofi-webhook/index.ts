import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.95.0";

const MAX_BODY = 20_000;
const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

async function tokenMatches(provided: unknown, expected: string): Promise<boolean> {
  if (typeof provided !== "string") return false;
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(provided)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  const lhs = new Uint8Array(a), rhs = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < lhs.length; i++) diff |= lhs[i] ^ rhs[i];
  return diff === 0;
}

function cents(raw: unknown): number | null {
  const s = String(raw ?? "");
  if (!/^\d{1,7}(?:\.\d{1,2})?$/.test(s)) return null;
  const [whole, fraction = ""] = s.split(".");
  const n = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

Deno.serve(async (request: Request) => {
  if (request.method !== "POST") return json(405, { error: "method_not_allowed" });
  const token = Deno.env.get("KOFI_VERIFICATION_TOKEN");
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!token || token.length < 12 || !url || !serviceKey) {
    return json(503, { error: "webhook_not_configured" });
  }
  const length = Number(request.headers.get("content-length") || "0");
  if (length > MAX_BODY) return json(413, { error: "payload_too_large" });
  let payload: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY) return json(413, { error: "payload_too_large" });
    const data = new URLSearchParams(raw).get("data");
    if (!data) return json(400, { error: "missing_data" });
    const parsed = JSON.parse(data);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid");
    payload = parsed as Record<string, unknown>;
  } catch { return json(400, { error: "invalid_data" }); }
  if (!await tokenMatches(payload.verification_token, token)) return json(401, { error: "unauthorized" });
  if (payload.is_test === true) return json(200, { received: true, status: "test_ignored" });

  const messageId = typeof payload.message_id === "string" ? payload.message_id : "";
  const transaction = typeof payload.kofi_transaction_id === "string" ? payload.kofi_transaction_id : "";
  const amount = cents(payload.amount);
  const currency = typeof payload.currency === "string" ? payload.currency : "";
  const eventType = typeof payload.type === "string" ? payload.type : "";
  if (!messageId || !amount) return json(422, { error: "invalid_payment" });

  // Never match payment to a user by payer name, amount alone, or unverified email.
  // A unique account order reference must be present in the payer's Ko-fi message.
  const matches = typeof payload.message === "string"
    ? [...new Set(payload.message.match(/\bNS-[A-F0-9]{16}\b/g) ?? [])] : [];
  const orderReference = matches.length === 1 ? matches[0] : "";
  const supabase = createClient(url, serviceKey, { auth: { persistSession: false } });
  const { data, error } = await supabase.rpc("ns_process_kofi_event", {
    p_message_id: messageId,
    p_transaction_id: transaction,
    p_event_type: eventType,
    p_order_reference: orderReference,
    p_amount_cents: amount,
    p_currency: currency,
  });
  if (error) {
    console.error("Ko-fi reconciliation failed", error.code ?? "unknown");
    return json(500, { error: "temporary_failure" });
  }
  return json(200, { received: true, status: data?.status ?? "unmatched" });
});
