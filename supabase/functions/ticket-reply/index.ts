// An admin answers a support ticket: the reply is saved with the ticket and emailed to the person who asked.
import { handler, json, service, asCaller, adminCaller, sendEmail, limit } from '../_shared/util.ts';
Deno.serve(handler(async req => {
  const c = await adminCaller(req); if (!c) return json(req, { error: 'forbidden' }, 403);
  if (!(await limit('ticket_reply', c.user.id, 120, 3600))) return json(req, { error: 'rate_limited' }, 429);
  const b = await req.json().catch(() => ({})); const text = String(b.text ?? '').trim().slice(0, 4000); const id = String(b.id ?? '');
  if (!text || !/^[0-9a-f-]{36}$/.test(id)) return json(req, { error: 'invalid_input' }, 400);
  const db = service(); const { data: t } = await db.from('tickets').select('id,email').eq('id', id).maybeSingle(); if (!t) return json(req, { error: 'not_found' }, 404);
  const { data: adm } = await db.from('admins').select('name').eq('user_id', c.user.id).single();
  await db.from('ticket_messages').insert({ ticket_id: id, author_kind: 'admin', body: text });
  await db.from('tickets').update({ status: 'answered' }).eq('id', id);
  await sendEmail(t.email, `Re: your question (ref ${id.slice(0, 8).toUpperCase()})`, text + '\n\n- ' + (adm?.name ?? 'The team') + ', Tolpods');
  await asCaller(req).rpc('admin_audit', { p_action: 'ticket.reply', p_detail: id.slice(0, 8) });
  return json(req, { ok: true });
}));
