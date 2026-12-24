// Local stand-in for Supabase, used ONLY for testing: gateway + fake auth + fake storage + email capture + the real function code.
import { Pool } from 'npm:pg@8';
const PORT = 54321, ROOT = '/mnt/user-data/outputs/tolpod-web/supabase/functions';
const SECRET = 'test-jwt-secret-test-jwt-secret-1234567890';
const enc = new TextEncoder();
const b64u = (b: Uint8Array | string) => btoa(typeof b === 'string' ? b : String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const key = await crypto.subtle.importKey('raw', enc.encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
async function sign(p: Record<string, unknown>) { const h = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' })), b = b64u(JSON.stringify(p)); const s = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(h + '.' + b))); return `${h}.${b}.${b64u(s)}`; }
const unb64u = (x: string) => { x = x.replace(/-/g, '+').replace(/_/g, '/'); while (x.length % 4) x += '='; return atob(x); };
async function verify(t: string) { const [h, b, s] = t.split('.'); if (!s) return null; const ok = await crypto.subtle.verify('HMAC', key, Uint8Array.from(unb64u(s), c => c.charCodeAt(0)), enc.encode(h + '.' + b)).catch(() => false); if (!ok) return null; const p = JSON.parse(unb64u(b)); return p.exp && p.exp < Date.now() / 1000 ? null : p; }
const ANON = await sign({ role: 'anon', iss: 'test' }), SERVICE = await sign({ role: 'service_role', iss: 'test' });
Deno.env.set('SUPABASE_URL', `http://127.0.0.1:${PORT}`); Deno.env.set('SUPABASE_ANON_KEY', ANON); Deno.env.set('SUPABASE_SERVICE_ROLE_KEY', SERVICE);
Deno.env.set('RESEND_API_KEY', 'test'); Deno.env.set('RESEND_URL', `http://127.0.0.1:${PORT}/resend`); Deno.env.set('EMAIL_FROM', 'Tolpods <t@example.com>');
Deno.env.set('ALLOWED_ORIGINS', 'http://127.0.0.1:8780,http://localhost:8780'); Deno.env.set('SITE_URL', 'http://127.0.0.1:8780'); Deno.env.set('SITE_PATH', '');
Deno.env.set('WEBHOOK_SECRET', 'whs'); Deno.env.set('NOTIFY_TO', 'team@example.com');
const pg = new Pool({ host: '/tmp', port: 5544, user: 'pgt', database: 'live' });

/* ---- function handlers: import the real code and capture what it passes to Deno.serve ---- */
const H: Record<string, (r: Request) => Promise<Response>> = {};
const realServe = Deno.serve; let cur: ((r: Request) => Promise<Response>) | null = null;
// deno-lint-ignore no-explicit-any
(Deno as any).serve = (h: any) => { cur = typeof h === 'function' ? h : h.handler; return { finished: Promise.resolve(), shutdown() { } }; };
for (const d of Deno.readDirSync(ROOT)) { if (!d.isDirectory || d.name.startsWith('_')) continue; cur = null; await import(`${ROOT}/${d.name}/index.ts?x=${Math.random()}`); if (cur) H[d.name] = cur; }
// deno-lint-ignore no-explicit-any
(Deno as any).serve = realServe;

/* ---- fake auth ---- */
type U = { id: string; email: string; factors: { id: string; factor_type: string; status: string; friendly_name: string; secret: string }[] };
const banned = new Set<string>(), users = new Map<string, U>(), otps = new Map<string, { code: string; at: number }>(), mails: unknown[] = [], files = new Map<string, Uint8Array>();
let codeSeq = 0;
const userJson = (u: U) => ({ id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, email_confirmed_at: new Date().toISOString(), app_metadata: {}, user_metadata: {}, factors: u.factors.map(({ secret: _s, ...f }) => ({ ...f, created_at: new Date().toISOString(), updated_at: new Date().toISOString() })), created_at: new Date().toISOString() });
async function session(u: U, aal: 'aal1' | 'aal2') {
  const now = Math.floor(Date.now() / 1000), exp = now + 3600;
  const access = await sign({ aud: 'authenticated', exp, iat: now, sub: u.id, email: u.email, role: 'authenticated', aal, amr: [{ method: aal === 'aal2' ? 'totp' : 'otp', timestamp: now }], session_id: crypto.randomUUID() });
  return { access_token: access, token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: 'rt.' + u.id + '.' + aal, user: userJson(u) };
}
const J = (b: unknown, status = 200) => new Response(b === null ? null : JSON.stringify(b), { status, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
async function userFrom(req: Request) { const t = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, ''); const p = await verify(t); if (!p || !p.sub || banned.has(p.sub as string)) return null; return { u: users.get(p.sub as string) ?? null, p }; }

async function auth(req: Request, path: string): Promise<Response> {
  const body = ['POST', 'PUT'].includes(req.method) ? await req.json().catch(() => ({})) : {};
  if (path === '/otp') {
    const email = String(body.email).toLowerCase(), code = String(100000 + (++codeSeq * 7919) % 899999);
    otps.set(email, { code, at: Date.now() }); mails.push({ kind: 'auth-otp', to: email, code }); return J({});
  }
  if (path === '/verify') {
    const email = String(body.email).toLowerCase(), o = otps.get(email);
    if (!o || o.code !== String(body.token)) return J({ code: 403, error_code: 'otp_expired', msg: 'Token has expired or is invalid' }, 403);
    otps.delete(email); let u = [...users.values()].find(x => x.email === email); if (u && banned.has(u.id)) return J({ code: 403, error_code: 'user_banned', msg: 'User is banned' }, 403);
    if (!u) { u = { id: crypto.randomUUID(), email, factors: [] }; users.set(u.id, u); await pg.query('insert into auth.users(id,email) values ($1,$2) on conflict do nothing', [u.id, email]); }
    return J(await session(u, 'aal1'));
  }
  if (path === '/user') { const x = await userFrom(req); if (!x?.u) return J({ code: 401, msg: 'invalid JWT' }, 401); return J(userJson(x.u)); }
  if (path === '/logout') return J(null, 204);
  if (path === '/token') { const rt = String(body.refresh_token ?? ''); const m = /^rt\.([^.]+)\.(aal\d)$/.exec(rt); const u = m && users.get(m[1]); if (!u) return J({ code: 400, msg: 'bad refresh token' }, 400); return J(await session(u, m![2] as 'aal1' | 'aal2')); }
  if (path === '/factors' && req.method === 'POST') {
    const x = await userFrom(req); if (!x?.u) return J({}, 401); const secret = 'S' + crypto.randomUUID().replace(/-/g, '').slice(0, 15).toUpperCase();
    const f = { id: crypto.randomUUID(), factor_type: 'totp', status: 'unverified', friendly_name: body.friendly_name ?? '', secret }; x.u.factors.push(f);
    return J({ id: f.id, type: 'totp', friendly_name: f.friendly_name, totp: { qr_code: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>', secret, uri: 'otpauth://totp/x?secret=' + secret } });
  }
  let m = /^\/factors\/([^/]+)\/challenge$/.exec(path); if (m) return J({ id: crypto.randomUUID(), type: 'totp', expires_at: Math.floor(Date.now() / 1000) + 300 });
  m = /^\/factors\/([^/]+)\/verify$/.exec(path);
  if (m) { const x = await userFrom(req); const f = x?.u?.factors.find(f => f.id === m![1]); if (!x?.u || !f) return J({}, 404); if (String(body.code) !== '123456') return J({ code: 422, error_code: 'mfa_verification_failed', msg: 'Invalid TOTP code entered' }, 422); f.status = 'verified'; return J(await session(x.u, 'aal2')); }
  m = /^\/factors\/([^/]+)$/.exec(path); if (m && req.method === 'DELETE') { const x = await userFrom(req); if (x?.u) x.u.factors = x.u.factors.filter(f => f.id !== m![1]); return J({ id: m[1] }); }
  m = /^\/admin\/users\/([^/]+)$/.exec(path); if (m && req.method === 'PUT') { if (body.ban_duration) banned.add(m[1]); return J({ id: m[1] }); }
  m = /^\/admin\/users\/([^/]+)\/factors$/.exec(path); if (m) return J((users.get(m[1])?.factors ?? []).map(f => ({ id: f.id, factor_type: f.factor_type, status: f.status })));
  return J({ code: 404, msg: 'fake auth: not implemented ' + path }, 404);
}

/* ---- fake storage ---- */
async function storage(req: Request, path: string): Promise<Response> {
  let m = /^\/object\/sign\/([^/]+)\/(.+)$/.exec(path);
  if (m && req.method === 'POST') { return J({ signedURL: `/object/sign/${m[1]}/${m[2]}?token=t` }); }
  if (m && req.method === 'GET') { const f = files.get(m[1] + '/' + decodeURIComponent(m[2])); return f ? new Response(f, { headers: { 'content-type': 'application/pdf' } }) : J({ error: 'nf' }, 404); }
  m = /^\/object\/([^/]+)\/(.+)$/.exec(path);
  if (m && req.method === 'POST') { const k = m[1] + '/' + decodeURIComponent(m[2]); if (files.has(k) && req.headers.get('x-upsert') !== 'true') return J({ statusCode: '409', error: 'Duplicate', message: 'The resource already exists' }, 400); const buf = await req.arrayBuffer(); const ct = req.headers.get('content-type') ?? ''; let data = new Uint8Array(buf); if (ct.startsWith('multipart/')) { const fd = await new Response(buf, { headers: { 'content-type': ct } }).formData(); const f = fd.get('') ?? fd.get('file'); if (f instanceof Blob) data = new Uint8Array(await f.arrayBuffer()); } files.set(k, data); return J({ Key: k }); }
  if (m && req.method === 'GET') { const f = files.get(m[1] + '/' + decodeURIComponent(m[2])); return f ? new Response(f, { headers: { 'content-type': 'application/pdf' } }) : J({ error: 'not found', statusCode: '404' }, 404); }
  m = /^\/object\/([^/]+)$/.exec(path);
  if (m && req.method === 'DELETE') { const b = await req.json().catch(() => ({})); for (const p of b.prefixes ?? []) files.delete(m[1] + '/' + p); return J([]); }
  return J({ error: 'fake storage: not implemented ' + req.method + ' ' + path }, 404);
}

Deno.serve({ port: PORT, hostname: '127.0.0.1', onListen: () => console.log('gateway up') }, async req => {
  const u = new URL(req.url), p = u.pathname;
  if (req.method === 'OPTIONS') return J(null, 204);
  try {
    if (p === '/__keys') return J({ anon: ANON, service: SERVICE });
    if (p === '/__mail') return J(mails);
    if (p === '/__reset') { mails.length = 0; return J({}); }
    if (p === '/__files') return J([...files.keys()]);
    if (p.startsWith('/resend')) { const b = await req.json(); mails.push({ kind: 'email', to: b.to, subject: b.subject, text: b.text, attachments: (b.attachments ?? []).map((a: { filename: string; content: string }) => ({ filename: a.filename, bytes: atob(a.content).length })) }); return J({ id: 'x' }); }
    if (p.startsWith('/auth/v1')) return await auth(req, p.slice(8));
    if (p.startsWith('/storage/v1')) return await storage(req, p.slice(11));
    if (p.startsWith('/functions/v1/')) { const name = p.slice(14); const h = H[name]; if (!h) return J({ error: 'no_such_function' }, 404); const r = await h(req); const hd = new Headers(r.headers); hd.set('access-control-allow-origin', '*'); hd.set('access-control-allow-headers', '*'); return new Response(r.body, { status: r.status, headers: hd }); }
    if (p.startsWith('/rest/v1')) {
      const h = new Headers(req.headers); h.delete('host'); const r = await fetch('http://127.0.0.1:3000' + p.slice(8) + u.search, { method: req.method, headers: h, body: ['GET', 'HEAD'].includes(req.method) ? undefined : await req.arrayBuffer() });
      const hd = new Headers(r.headers); hd.set('access-control-allow-origin', '*'); hd.set('access-control-allow-headers', '*'); hd.set('access-control-expose-headers', '*'); hd.set('access-control-allow-methods', '*'); hd.delete('content-encoding'); return new Response(r.body, { status: r.status, headers: hd });
    }
  } catch (e) { console.log('gw error', p, String(e)); return J({ error: 'gw_error', msg: String(e) }, 500); }
  return J({ error: 'not found' }, 404);
});
