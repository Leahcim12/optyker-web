/* Funzione optyker-client-media (video e file della galleria) con database e archivio simulati: nessuna rete. */
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {stripTypeScriptTypes} = require('node:module');

const U = 'https://project.synthetic.invalid';
const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'functions', 'optyker-client-media', 'index.ts'), 'utf8');

async function call(body, rpcAnswers = {}, options = {}) {
  let handler;
  const calls = [];
  const env = {SUPABASE_URL: U, SUPABASE_SERVICE_ROLE_KEY: 'service-role-sintetica'};
  const sandbox = {Request, Response, URL, JSON, console, encodeURIComponent, Promise, Array, String, Error,
    Deno: {env: {get: (k) => env[k]}, serve: (fn) => { handler = fn; }},
    fetch: async (url, init = {}) => {
      const u = new URL(String(url)), method = init.method || 'GET', headers = init.headers || {};
      const entry = {path: u.pathname, search: u.search, method, headers, body: init.body ? JSON.parse(init.body) : null};
      calls.push(entry);
      if (u.pathname === '/rest/v1/rpc/optyker_client_media_api') {
        const a = rpcAnswers[entry.body.p_action];
        if (typeof a === 'function') return Response.json(a(entry.body));
        return Response.json(a || {ok: false, error: 'non previsto'});
      }
      if (u.pathname.startsWith('/storage/v1/object/upload/sign/')) {
        if (options.signUploadFails) return new Response('{"error":"down"}', {status: 500});
        return Response.json({url: u.pathname.replace('/storage/v1', '') + '?token=UPLOAD-TOKEN'});
      }
      if (u.pathname.startsWith('/storage/v1/object/sign/')) {
        return Response.json({signedURL: u.pathname.replace('/storage/v1', '') + '?token=OPEN-TOKEN-' + calls.length});
      }
      if (method === 'DELETE' && u.pathname.startsWith('/storage/v1/object/')) return Response.json({});
      throw new Error('Chiamata non prevista ' + method + ' ' + u.pathname);
    }};
  const code = SOURCE.replace(/^import[^\n]+\n/, '');
  vm.runInNewContext(stripTypeScriptTypes(code), sandbox, {filename: 'optyker-client-media.ts'});
  const req = typeof body === 'string' || body === null
    ? new Request(U + '/functions/v1/optyker-client-media', {method: options.method || 'POST', body: body})
    : new Request(U + '/functions/v1/optyker-client-media', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
  const res = await handler(req);
  const text = await res.text();
  return {status: res.status, headers: res.headers, data: text ? JSON.parse(text) : null, calls,
    rpc: calls.filter((c) => c.path.endsWith('optyker_client_media_api')),
    storage: calls.filter((c) => c.path.startsWith('/storage/'))};
}
const creds = {username: 'Michael Mologni', password: 'password-sintetica'};
const CID = '44444444-4444-4444-8444-444444444444', ID = 'abababab-abab-4bab-8bab-abababababab';
const PATH = CID + '/' + ID + '.mov';

test('preflight CORS e solo POST', async () => {
  const pre = await call(null, {}, {method: 'OPTIONS'});
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), '*');
  const get = await call(null, {}, {method: 'GET'});
  assert.equal(get.status, 405);
  assert.equal(get.calls.length, 0);
});

test('senza credenziali o con azione sconosciuta: nessuna chiamata al database', async () => {
  const anon = await call({action: 'open', payload: {client_id: CID, id: ID}});
  assert.equal(anon.status, 401); assert.equal(anon.data.auth, false); assert.equal(anon.calls.length, 0);
  const odd = await call({...creds, action: 'delete_all', payload: {}});
  assert.equal(odd.status, 400); assert.equal(odd.calls.length, 0);
  const big = await call('x'.repeat(600001));
  assert.equal(big.status, 413); assert.equal(big.calls.length, 0);
  const bad = await call('{non json');
  assert.equal(bad.status, 400);
});

test('credenziali rifiutate dal database: 401 e nessun indirizzo firmato', async () => {
  const r = await call({...creds, action: 'prepare', payload: {client_id: CID, kind: 'video'}},
    {prepare: {ok: false, auth: false, error: 'Credenziali non valide'}});
  assert.equal(r.status, 401);
  assert.deepEqual(r.data, {ok: false, auth: false, error: 'Credenziali non valide'});
  assert.equal(r.storage.length, 0);
  assert.equal(r.rpc[0].body.p_username, 'Michael Mologni');
  assert.equal(r.rpc[0].body.p_password, 'password-sintetica');
  assert.equal(r.rpc[0].headers.Authorization, 'Bearer service-role-sintetica');
});

test('prepare: indirizzo firmato per l\'invio e pulizia degli invii mai finiti', async () => {
  const item = {id: ID, kind: 'video', file_name: 'clip.mov'};
  const r = await call({...creds, action: 'prepare', payload: {client_id: CID, kind: 'video', file_name: 'clip.mov', size_bytes: 10}},
    {prepare: {ok: true, data: {item, storage_path: PATH, stale_paths: [CID + '/vecchio.mp4']}}});
  assert.equal(r.status, 200);
  assert.equal(r.data.ok, true);
  assert.deepEqual(r.data.data.item, item);
  assert.equal(r.data.data.upload_url, U + '/storage/v1/object/upload/sign/optyker-client-media/' + PATH + '?token=UPLOAD-TOKEN');
  assert.deepEqual(r.rpc[0].body.p_payload, {client_id: CID, kind: 'video', file_name: 'clip.mov', size_bytes: 10});
  const del = r.storage.filter((c) => c.method === 'DELETE');
  assert.deepEqual(del.map((c) => c.path), ['/storage/v1/object/optyker-client-media/' + CID + '/vecchio.mp4']);
  assert.ok(r.storage.every((c) => c.headers.apikey === 'service-role-sintetica'), 'archivio usato solo dal server');
});

test('prepare: se l\'archivio non firma, l\'invio viene annullato', async () => {
  const r = await call({...creds, action: 'prepare', payload: {client_id: CID, kind: 'file'}},
    {prepare: {ok: true, data: {item: {id: ID}, storage_path: PATH, stale_paths: []}},
     abort: (b) => ({ok: true, data: {storage_path: PATH, seen: b.p_payload}})}, {signUploadFails: true});
  assert.equal(r.status, 500);
  assert.equal(r.data.ok, false);
  assert.deepEqual(r.rpc.map((c) => c.body.p_action), ['prepare', 'abort']);
  assert.deepEqual(r.rpc[1].body.p_payload, {client_id: CID, id: ID});
});

test('finish: risposta del database; file rifiutato tolto dall\'archivio', async () => {
  const ok = await call({...creds, action: 'finish', payload: {client_id: CID, id: ID}}, {finish: {ok: true, data: {id: ID, kind: 'video'}}});
  assert.deepEqual(ok.data, {ok: true, data: {id: ID, kind: 'video'}});
  assert.equal(ok.storage.length, 0);
  const later = await call({...creds, action: 'finish', payload: {client_id: CID, id: ID}}, {finish: {ok: false, retry: true, error: 'Il file non è ancora arrivato'}});
  assert.deepEqual(later.data, {ok: false, retry: true, error: 'Il file non è ancora arrivato'});
  const bad = await call({...creds, action: 'finish', payload: {client_id: CID, id: ID}},
    {finish: {ok: false, delete_path: PATH, error: 'Questo tipo di file non si può caricare'}});
  assert.equal(bad.data.ok, false);
  assert.equal(bad.data.retry, false);
  assert.deepEqual(bad.storage.map((c) => c.method + ' ' + c.path), ['DELETE /storage/v1/object/optyker-client-media/' + PATH]);
});

test('open: indirizzi per vedere e per scaricare, validi un\'ora', async () => {
  const r = await call({...creds, action: 'open', payload: {client_id: CID, id: ID}},
    {open: {ok: true, data: {storage_path: PATH, file_name: 'Referto oculista 21/12.pdf', mime_type: 'application/pdf', kind: 'file'}}});
  assert.equal(r.data.ok, true);
  const d = r.data.data;
  assert.match(d.url, new RegExp('^' + U.replace(/\./g, '\\.') + '/storage/v1/object/sign/optyker-client-media/' + PATH + '\\?token=OPEN-TOKEN-\\d+$'));
  assert.match(d.download_url, /\?token=OPEN-TOKEN-\d+&download=Referto%20oculista%2021%2F12\.pdf$/);
  assert.equal(d.expires_in, 3600);
  assert.equal(d.kind, 'file');
  const signs = r.storage.filter((c) => c.path.startsWith('/storage/v1/object/sign/'));
  assert.equal(signs.length, 2);
  assert.ok(signs.every((c) => c.body.expiresIn === 3600));
  const denied = await call({...creds, action: 'open', payload: {client_id: CID, id: ID}}, {open: {ok: false, error: 'File non trovato per questo cliente.'}});
  assert.deepEqual(denied.data, {ok: false, retry: false, error: 'File non trovato per questo cliente.'});
  assert.equal(denied.storage.length, 0);
});

test('abort: voce e file tolti', async () => {
  const r = await call({...creds, action: 'abort', payload: {client_id: CID, id: ID}}, {abort: {ok: true, data: {storage_path: PATH}}});
  assert.deepEqual(r.data, {ok: true, data: {}});
  assert.deepEqual(r.storage.map((c) => c.method + ' ' + c.path), ['DELETE /storage/v1/object/optyker-client-media/' + PATH]);
  const none = await call({...creds, action: 'abort', payload: {client_id: CID, id: ID}}, {abort: {ok: true, data: {storage_path: null}}});
  assert.equal(none.storage.length, 0);
});

test('open di un video con la versione per la visione: anche il suo indirizzo', async () => {
  const PLAY = CID + '/' + ID + '.play.mp4';
  const r = await call({...creds, action: 'open', payload: {client_id: CID, id: ID}},
    {open: {ok: true, data: {storage_path: CID + '/' + ID + '.avi', file_name: 'Lampada.avi', mime_type: 'video/avi', kind: 'video', play_path: PLAY}}});
  const d = r.data.data;
  assert.match(d.play_url, new RegExp('/storage/v1/object/sign/optyker-client-media/' + PLAY + '\\?token=OPEN-TOKEN-\\d+$'));
  assert.ok(!/download=/.test(d.play_url));
  assert.match(d.download_url, /download=Lampada\.avi$/);
  assert.equal(r.storage.filter((c) => c.path.startsWith('/storage/v1/object/sign/')).length, 3);
  const none = await call({...creds, action: 'open', payload: {client_id: CID, id: ID}},
    {open: {ok: true, data: {storage_path: PATH, file_name: 'clip.mov', mime_type: 'video/quicktime', kind: 'video', play_path: null}}});
  assert.equal(none.data.data.play_url, null);
  assert.equal(none.storage.length, 2);
});

test('prepare_play: indirizzo firmato che può sostituire un tentativo interrotto', async () => {
  const PLAY = CID + '/' + ID + '.play.mp4';
  const r = await call({...creds, action: 'prepare_play', payload: {client_id: CID, id: ID}},
    {prepare_play: (b) => { assert.deepEqual(b.p_payload, {client_id: CID, id: ID}); return {ok: true, data: {play_path: PLAY}}; }});
  assert.equal(r.data.ok, true);
  assert.equal(r.data.data.play_path, PLAY);
  assert.equal(r.data.data.upload_url, U + '/storage/v1/object/upload/sign/optyker-client-media/' + PLAY + '?token=UPLOAD-TOKEN');
  const sign = r.storage.find((c) => c.path.startsWith('/storage/v1/object/upload/sign/'));
  assert.equal(sign.headers['x-upsert'], 'true');
  const first = await call({...creds, action: 'prepare', payload: {client_id: CID, kind: 'video', file_name: 'a.mov', size_bytes: 10}},
    {prepare: {ok: true, data: {item: {id: ID}, storage_path: PATH, stale_paths: []}}});
  assert.equal(first.storage.find((c) => c.path.startsWith('/storage/v1/object/upload/sign/')).headers['x-upsert'], undefined,
    'gli originali non si sovrascrivono');
  const denied = await call({...creds, action: 'prepare_play', payload: {client_id: CID, id: ID}}, {prepare_play: {ok: false, error: 'Video non trovato per questo cliente.'}});
  assert.deepEqual(denied.data, {ok: false, retry: false, error: 'Video non trovato per questo cliente.'});
  assert.equal(denied.storage.length, 0);
});

test('finish_play: risposta del database; versione non valida tolta dall\'archivio', async () => {
  const PLAY = CID + '/' + ID + '.play.mp4';
  const ok = await call({...creds, action: 'finish_play', payload: {client_id: CID, id: ID, duration: 15}},
    {finish_play: {ok: true, data: {id: ID, kind: 'video', play_ready: true}}});
  assert.deepEqual(ok.data, {ok: true, data: {id: ID, kind: 'video', play_ready: true}});
  assert.equal(ok.storage.length, 0);
  const wait = await call({...creds, action: 'finish_play', payload: {client_id: CID, id: ID}},
    {finish_play: {ok: false, retry: true, error: 'La versione per la visione non è ancora arrivata nell\'archivio: riprova.'}});
  assert.equal(wait.data.retry, true);
  const bad = await call({...creds, action: 'finish_play', payload: {client_id: CID, id: ID}},
    {finish_play: {ok: false, delete_path: PLAY, error: 'Versione per la visione non valida.'}});
  assert.deepEqual(bad.storage.map((c) => c.method + ' ' + c.path), ['DELETE /storage/v1/object/optyker-client-media/' + PLAY]);
});
