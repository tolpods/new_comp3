// A support question or "trouble with my code" message. Works without signing in. Rate limited. Emails a receipt and tells the admins.
import { handler, json, service, limit, ip, normEmail, emailOk, sendEmailSoft, adminEmails } from '../_shared/util.ts';
Deno.serve(handler(async req => {
  const b = await req.json().catch(() => ({})); const email = normEmail(b.email), name = String(b.name ?? '').trim().slice(0, 120), message = String(b.message ?? '').trim().slice(0, 4000);
  if (!(await limit('ticket_ip', ip(req), 8, 3600)) || !(await limit('ticket_email', email || 'none', 5, 3600))) return json(req, { error: 'rate_limited' }, 429);
  if (!emailOk(email) || !message) return json(req, { error: 'invalid_input' }, 400);
  const kind = b.kind === 'signin' ? 'code' : (b.kind === 'question' ? 'question' : 'help'); const db = service();
  const { data: inv } = await db.from('investors').select('id').eq('email', email).is('deleted_at', null).maybeSingle();
  const { data: t, error } = await db.from('tickets').insert({ investor_id: inv?.id ?? null, name: name || email, email, kind, message }).select('id').single(); if (error) return json(req, { error: 'save_failed' }, 500);
  await db.from('ticket_messages').insert({ ticket_id: t.id, author_kind: 'investor', body: message });
  const ref = t.id.slice(0, 8).toUpperCase();
  await sendEmailSoft(email, `We received your message (ref ${ref})`, `Hello ${name},\n\nWe received your message and a member of the team will reply by email.\n\nYour message:\n${message}\n\nReference: ${ref}\n\n- Tolpods`);
  const admins = await adminEmails(); if (admins.length) await sendEmailSoft(admins, `Investor ${kind === 'code' ? 'sign-in trouble' : 'question'}: ${email}`, `${name} <${email}> (${kind}):\n\n${message}\n\nOpen the dashboard to reply (ref ${ref}).`);
  return json(req, { ok: true, id: ref });
}));
