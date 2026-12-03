// Amministrazione › Prima nota: incassi giorno per giorno per metodo di pagamento (sola lettura).
// Accesso solo con il token di Amministrazione (lo stesso di Corrispettivi e Fatturato e incassi).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const U = Deno.env.get("SUPABASE_URL") || "", S = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const db = createClient(U, S, { auth: { autoRefreshToken: false, persistSession: false } });
const VERSION = "20261203-prima-nota1";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, authorization",
  "Access-Control-Allow-Methods": "POST,OPTIONS",
  "Cache-Control": "no-store",
};
const out = (x: unknown, s = 200) =>
  new Response(JSON.stringify(x), { status: s, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });
const norm = (v: unknown) => String(v ?? "").trim();
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 4000;

// Stessa verifica del token di Amministrazione usata dai report (optyker-invoice-edit-20260928).
async function adminAuth(req: Request) {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;
  try {
    const parts = token.split(".");
    if (parts.length !== 2 || !S) throw new Error();
    const decode = (s: string) =>
      Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(S), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    const ok = await crypto.subtle.verify("HMAC", key, decode(parts[1]), new TextEncoder().encode(parts[0]));
    const p = JSON.parse(new TextDecoder().decode(decode(parts[0])));
    if (!ok || p.scope !== "billing_admin" || norm(p.sub).replace(/\s+/g, " ").toUpperCase() !== "OTTICA VISUAL CARE" ||
        !Number.isFinite(p.exp) || p.exp <= Date.now() / 1000) throw new Error();
    return "Ottica Visual Care";
  } catch {
    throw new Error("AUTH_REQUIRED: sessione amministrativa scaduta. Accedi nuovamente.");
  }
}

function day(v: unknown, label: string) {
  const s = norm(v);
  if (!ISO.test(s)) throw new Error(label + " non valida");
  const d = new Date(s + "T00:00:00Z");
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) throw new Error(label + " non valida");
  return s;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return out({ ok: false, error: "METHOD_NOT_ALLOWED" }, 405);
  try {
    const text = await req.text();
    if (text.length > 10000) throw new Error("Richiesta troppo grande");
    if (!(await adminAuth(req))) throw new Error("AUTH_REQUIRED: accesso amministrativo richiesto");
    const body = JSON.parse(text || "{}");
    if (norm(body?.action) !== "prima_nota") return out({ ok: false, error: "Azione non riconosciuta" }, 400);
    const p = body.payload && typeof body.payload === "object" ? body.payload : {};
    const from = day(p.from, "Data iniziale"), to = day(p.to, "Data finale");
    if (to < from) throw new Error("Periodo non valido");
    if ((Date.parse(to) - Date.parse(from)) / 86400000 > MAX_DAYS) throw new Error("Periodo troppo lungo");
    const { data, error } = await db.rpc("optyker_prima_nota", { p_from: from, p_to: to, p_movements: p.movements === true });
    if (error) throw new Error("Lettura della prima nota non riuscita");
    return out({ ok: true, version: VERSION, data });
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    return out({ ok: false, error: m }, /AUTH_REQUIRED/.test(m) ? 401 : 400);
  }
});
