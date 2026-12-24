// Records the investor's selection on the final slide, then emails the investor and the admins. The NDA must be signed first.
import { handler, json, service, caller, limit, sendEmailSoft, adminEmails } from '../_shared/util.ts';
const MSG: Record<string, string> = {
  opt: 'Thank you for investing. Someone from Tolpods will reach out to you via email with the SAFE contract.',
  other: 'Thank you for your interest. Someone from Tolpods will reach out to you soon.',
  next: 'Someone from Tolpods will be in touch in the next phase.',
  none: 'Thank you for your time. We will remove you from our list of potential investors.' };
Deno.serve(handler(async req => {
  const c = await caller(req); if (!c) return json(req, { error: 'not_signed_in' }, 401);
  if (!(await limit('choice_user', c.user.id, 20, 3600))) return json(req, { error: 'rate_limited' }, 429);
  const b = await req.json().catch(() => ({})); const kind = b.kind === 'no' ? 'none' : String(b.kind ?? '');
  if (!['opt', 'other', 'next', 'none'].includes(kind)) return json(req, { error: 'invalid_input' }, 400);
  const amount = kind === 'opt' ? Number(b.amount) : 0, pct = kind === 'opt' ? Number(b.pct) : 0;
  if (kind === 'opt' && !(amount > 0 && amount <= 1e9 && pct >= 0 && pct <= 100)) return json(req, { error: 'invalid_input' }, 400);
  const label = String(b.label ?? '').slice(0, 300), fb = String(b.feedback ?? '').slice(0, 800), key = String(b.key ?? '').slice(0, 60);
  const db = service(); const { data: inv } = await db.from('investors').select('id,email,name,profile').eq('user_id', c.user.id).is('deleted_at', null).maybeSingle(); if (!inv) return json(req, { error: 'no_investor' }, 403);
  const { data: nda } = await db.from('ndas').select('id').eq('investor_id', inv.id).limit(1); if (!nda?.length) return json(req, { error: 'nda_required' }, 403);
  const { data: row, error } = await db.from('choices').insert({ investor_id: inv.id, kind, option_key: key || null, amount, pct, feedback: fb || null, label: label || null }).select('created_at').single();
  if (error) return json(req, { error: 'save_failed' }, 500);
  await db.from('investors').update({ status: kind === 'none' ? 'declined' : 'chose' }).eq('id', inv.id);
  await db.from('events').insert({ investor_id: inv.id, type: 'choice', detail: label.slice(0, 190) });
  const legal = String((inv.profile as { legalName?: string })?.legalName ?? inv.name ?? inv.email);
  await sendEmailSoft(inv.email, 'We received your selection: Tolpods', `Hello ${inv.name ?? ''},\n\n${MSG[kind]}\n\nYour selection: ${label}${fb ? '\nYour note: ' + fb : ''}\n\n- Tolpods`);
  const admins = await adminEmails(); if (admins.length) await sendEmailSoft(admins, `Investor selection: ${legal} - ${label}`, `${legal} (${inv.email}) selected: ${label}\n${fb ? 'Note: ' + fb + '\n' : ''}NDA signed: yes`);
  return json(req, { ok: true, at: row.created_at });
}));
