// Signed documents live in a private bucket. This gives the signed-in investor (or an admin) a link that works for two minutes,
// or emails the investor another copy.   {kind:'nda'|'safe', action:'url'|'email', investor?: <admin only>}
import { handler, json, service, caller, adminCaller, limit, sendEmail, asCaller } from '../_shared/util.ts';
Deno.serve(handler(async req => {
  const c = await caller(req); if (!c) return json(req, { error: 'not_signed_in' }, 401);
  if (!(await limit('doc_user', c.user.id, 60, 3600))) return json(req, { error: 'rate_limited' }, 429);
  const b = await req.json().catch(() => ({})); const kind = b.kind === 'safe' ? 'safe' : 'nda', action = b.action === 'email' ? 'email' : 'url'; const db = service();
  let investorId: string, email: string, name: string;
  if (b.investor) {
    if (!(await adminCaller(req))) return json(req, { error: 'forbidden' }, 403);
    if (action === 'email') return json(req, { error: 'invalid_input' }, 400);
    const { data: i } = await db.from('investors').select('id,email,name').eq('id', String(b.investor)).maybeSingle(); if (!i) return json(req, { error: 'not_found' }, 404);
    investorId = i.id; email = i.email; name = i.name ?? '';
  } else {
    const { data: i } = await db.from('investors').select('id,email,name').eq('user_id', c.user.id).is('deleted_at', null).maybeSingle(); if (!i) return json(req, { error: 'no_investor' }, 403);
    investorId = i.id; email = i.email; name = i.name ?? '';
  }
  const { data: d } = kind === 'nda'
    ? await db.from('ndas').select('pdf_path,version').eq('investor_id', investorId).order('signed_at', { ascending: false }).limit(1)
    : await db.from('safes').select('pdf_path').eq('investor_id', investorId).order('signed_at', { ascending: false }).limit(1);
  const path = d?.[0]?.pdf_path; if (!path) return json(req, { error: 'not_found' }, 404);
  const file = (kind === 'nda' ? String((d![0] as { version?: string }).version) : path.split('/').pop()!.replace(/\.pdf$/, '')) + '.pdf';
  if (action === 'url') {
    const { data, error } = await db.storage.from('signed-docs').createSignedUrl(path, 120, { download: file }); if (error || !data) return json(req, { error: 'not_found' }, 404);
    if (b.investor) await asCaller(req).rpc('admin_audit', { p_action: 'doc.download', p_detail: kind + ' ' + investorId.slice(0, 8) });
    return json(req, { ok: true, url: data.signedUrl });
  }
  const dl = await db.storage.from('signed-docs').download(path); if (dl.error || !dl.data) return json(req, { error: 'not_found' }, 404);
  await sendEmail(email, kind === 'nda' ? 'Your signed Tolpods NDA (copy attached)' : 'Your signed Tolpods SAFE (copy attached)',
    `Hello ${name},\n\nAs requested, here is another copy of your signed Tolpods ${kind === 'nda' ? 'Non-Disclosure Agreement' : 'SAFE'}.\n\n- Tolpods`, [{ filename: file, content: new Uint8Array(await dl.data.arrayBuffer()) }]);
  return json(req, { ok: true });
}));
