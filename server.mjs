// Tiny static server for hosts that cannot set security headers themselves (for example a Replit deployment).
// It serves this folder and adds the same headers as _headers. No packages needed:   node server.mjs
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, extname, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)));
const rules = [];   // [{ pattern, headers: {name: value} }] read from _headers
{
  const txt = await readFile(join(ROOT, '_headers'), 'utf8'); let cur = null;
  for (const line of txt.split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) { cur = { pattern: line.trim(), headers: {} }; rules.push(cur); }
    else { const i = line.indexOf(':'); if (cur && i > 0) cur.headers[line.slice(0, i).trim()] = line.slice(i + 1).trim(); }
  }
}
const match = (pat, path) => new RegExp('^' + pat.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$').test(path);
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.mp4': 'video/mp4', '.webm': 'video/webm', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml', '.webmanifest': 'application/manifest+json', '.glb': 'model/gltf-binary', '.pdf': 'application/pdf' };
const PRIVATE = /^\/(supabase|tests|docs|tools|blender|server\.mjs|CHECKLIST\.md|README\.md|_headers|_redirects|\.)/;   // development files are not served
async function find(path) {
  const p = normalize(decodeURIComponent(path)).replace(/^(\.\.[/\\])+/, ''); let f = join(ROOT, p);
  if (!f.startsWith(ROOT)) return null;
  for (const c of [f, f + '.html', join(f, 'index.html')]) { try { const s = await stat(c); if (s.isFile()) return c; } catch { } }
  return null;
}
createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x'); let path = url.pathname;
    const send = (code, body, type, extra = {}) => { const h = { 'Content-Type': type, ...extra }; for (const r of rules) if (match(r.pattern, path)) Object.assign(h, r.headers); res.writeHead(code, h); res.end(req.method === 'HEAD' ? undefined : body); };
    if (!['GET', 'HEAD'].includes(req.method)) return send(405, 'Method not allowed', 'text/plain');
    if (PRIVATE.test(path) && path !== '/') { const nf = await readFile(join(ROOT, '404.html')); return send(404, nf, TYPES['.html']); }
    const file = await find(path);
    if (!file) { const nf = await readFile(join(ROOT, '404.html')); return send(404, nf, TYPES['.html']); }
    send(200, await readFile(file), TYPES[extname(file)] || 'application/octet-stream');
  } catch (e) { res.writeHead(500); res.end('Server error'); console.error(e.message); }
}).listen(Number(process.env.PORT) || 3000, '0.0.0.0', () => console.log('Tolpods site on port ' + (process.env.PORT || 3000)));
