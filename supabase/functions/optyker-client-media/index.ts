import "jsr:@supabase/functions-js/edge-runtime.d.ts";
// Clienti › Galleria: video e file nell'archivio privato «optyker-client-media» (fino a 50 MB l'uno).
// Ogni richiesta porta le credenziali dell'operatore: optyker_client_media_api le controlla (blocco dopo 5 tentativi
// errati) insieme a cliente, tipo e dimensione. Questa funzione aggiunge solo gli indirizzi firmati dello Storage:
//   prepare → indirizzo per inviare il file direttamente all'archivio (vale 2 ore, solo per quel percorso)
//   finish  → la voce diventa visibile se il file è nell'archivio; altrimenti il file sbagliato viene tolto
//   open    → indirizzi per vedere e per scaricare, validi un'ora
//   abort   → invio non riuscito: voce e file tolti
//   prepare_play / finish_play → versione per la visione (MP4 preparato nella pagina) dei video che il browser non sa
//           riprodurre (AVI, WMV, MPG…): indirizzo per inviarla accanto all'originale, poi la voce la usa
// Nessun file passa da qui: la pagina li invia e li legge direttamente dall'archivio.

const U = Deno.env.get("SUPABASE_URL") || "";
const S = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const BUCKET = "optyker-client-media";
const VERSION = "20261221-media2";
const OPEN_SECONDS = 3600;
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, authorization, apikey",
  "Access-Control-Allow-Methods": "POST,OPTIONS",
  "Cache-Control": "no-store",
};
const KEYS = { apikey: S, Authorization: "Bearer " + S };
const out = (x: unknown, s = 200) =>
  new Response(JSON.stringify(x), { status: s, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });
const objectPath = (p: string) => BUCKET + "/" + String(p).split("/").map(encodeURIComponent).join("/");

async function rpc(username: string, password: string, action: string, payload: Record<string, unknown>) {
  const r = await fetch(U + "/rest/v1/rpc/optyker_client_media_api", {
    method: "POST",
    headers: { ...KEYS, "Content-Type": "application/json" },
    body: JSON.stringify({ p_username: username, p_password: password, p_action: action, p_payload: payload }),
  });
  const x = await r.json().catch(() => null);
  if (!r.ok || !x || typeof x !== "object") throw new Error("Archivio dei file non disponibile: riprova tra poco.");
  return x as { ok?: boolean; auth?: boolean; error?: string; retry?: boolean; delete_path?: string; data?: any };
}
async function signUpload(path: string, upsert = false) {
  const r = await fetch(U + "/storage/v1/object/upload/sign/" + objectPath(path), {
    method: "POST", headers: { ...KEYS, "Content-Type": "application/json", ...(upsert ? { "x-upsert": "true" } : {}) }, body: "{}",
  });
  const x = await r.json().catch(() => null);
  if (!r.ok || !x || typeof x.url !== "string" || !x.url.includes("token=")) throw new Error("L'archivio non accetta l'invio: riprova tra poco.");
  return U + "/storage/v1" + x.url;
}
async function signOpen(path: string, download?: string) {
  const r = await fetch(U + "/storage/v1/object/sign/" + objectPath(path), {
    method: "POST", headers: { ...KEYS, "Content-Type": "application/json" }, body: JSON.stringify({ expiresIn: OPEN_SECONDS }),
  });
  const x = await r.json().catch(() => null);
  const rel = x && (x.signedURL || x.signedUrl);
  if (!r.ok || typeof rel !== "string") throw new Error("File non raggiungibile nell'archivio: riprova tra poco.");
  return U + "/storage/v1" + rel + (download !== undefined ? "&download=" + encodeURIComponent(download) : "");
}
async function removeObject(path?: string | null) {
  if (!path) return;
  try { await fetch(U + "/storage/v1/object/" + objectPath(path), { method: "DELETE", headers: KEYS }); } catch (_) { /* resta da pulire */ }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return out({ ok: false, error: "METHOD_NOT_ALLOWED" }, 405);
  try {
    const text = await req.text();
    if (text.length > 600000) return out({ ok: false, error: "Richiesta troppo grande." }, 413);
    let body: any;
    try { body = JSON.parse(text || "{}"); } catch (_) { return out({ ok: false, error: "Richiesta non valida." }, 400); }
    const username = String(body?.username ?? "").trim(), password = String(body?.password ?? "");
    const action = String(body?.action ?? "").trim();
    const payload = body?.payload && typeof body.payload === "object" && !Array.isArray(body.payload) ? body.payload : {};
    if (!username || !password) return out({ ok: false, auth: false, error: "Sessione operatore non disponibile: accedi di nuovo." }, 401);
    if (!["prepare", "finish", "open", "abort", "prepare_play", "finish_play"].includes(action)) return out({ ok: false, error: "Azione non riconosciuta." }, 400);

    const x = await rpc(username, password, action, payload);
    if (x.ok !== true) {
      if (x.delete_path) await removeObject(x.delete_path);
      if (x.auth === false) return out({ ok: false, auth: false, error: x.error || "Credenziali non valide" }, 401);
      return out({ ok: false, retry: x.retry === true, error: x.error || "Operazione non riuscita." });
    }
    const d = x.data || {};
    if (action === "prepare") {
      for (const p of Array.isArray(d.stale_paths) ? d.stale_paths : []) await removeObject(p);
      let uploadUrl: string;
      try { uploadUrl = await signUpload(d.storage_path); } catch (e) {
        await rpc(username, password, "abort", { client_id: payload.client_id, id: d.item?.id }).catch(() => null);
        throw e;
      }
      return out({ ok: true, version: VERSION, data: { item: d.item, upload_url: uploadUrl } });
    }
    if (action === "prepare_play") {
      // La versione per la visione si può rifare (sostituisce quella di un tentativo interrotto).
      return out({ ok: true, version: VERSION, data: { play_path: d.play_path, upload_url: await signUpload(d.play_path, true) } });
    }
    if (action === "open") {
      const [url, downloadUrl, playUrl] = await Promise.all([signOpen(d.storage_path), signOpen(d.storage_path, String(d.file_name || "")),
        d.play_path ? signOpen(d.play_path) : Promise.resolve(null)]);
      return out({ ok: true, data: { url, download_url: downloadUrl, play_url: playUrl, expires_in: OPEN_SECONDS, mime_type: d.mime_type, kind: d.kind } });
    }
    if (action === "abort") {
      await removeObject(d.storage_path);
      return out({ ok: true, data: {} });
    }
    return out({ ok: true, data: d });
  } catch (e) {
    return out({ ok: false, error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
