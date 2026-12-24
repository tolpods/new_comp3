// Saves the optional short survey (once per investor; sending again replaces the answers) and tells the admins.
import { handler, json, service, caller, limit, sendEmailSoft, adminEmails } from '../_shared/util.ts';
const Q: Record<string, string> = { impression: 'Overall, how did the presentation feel?', interest: 'Which part interested you most?', clarity: 'Was anything unclear or missing?', contact: 'How would you like us to follow up?' };
Deno.serve(handler(async req => {
  const c = await caller(req); if (!c) return json(req, { error: 'not_signed_in' }, 401);
  if (!(await limit('survey_user', c.user.id, 10, 3600))) return json(req, { error: 'rate_limited' }, 429);
  const b = await req.json().catch(() => ({})); const a: Record<string, string> = {};
  for (const k of Object.keys(Q)) { const v = String(b.answers?.[k] ?? '').trim().slice(0, 800); if (v) a[k] = v; }
  if (!Object.keys(a).length) return json(req, { error: 'invalid_input' }, 400);
  const db = service(); const { data: inv } = await db.from('investors').select('id,email,name,profile').eq('user_id', c.user.id).is('deleted_at', null).maybeSingle(); if (!inv) return json(req, { error: 'no_investor' }, 403);
  const { data: nda } = await db.from('ndas').select('id').eq('investor_id', inv.id).limit(1); if (!nda?.length) return json(req, { error: 'nda_required' }, 403);
  const { error } = await db.from('survey_answers').upsert({ investor_id: inv.id, answers: a }, { onConflict: 'investor_id' }); if (error) return json(req, { error: 'save_failed' }, 500);
  await db.from('events').insert({ investor_id: inv.id, type: 'survey', detail: Object.keys(a).length + ' answers' });
  const legal = String((inv.profile as { legalName?: string })?.legalName ?? inv.name ?? inv.email);
  const admins = await adminEmails(); if (admins.length) await sendEmailSoft(admins, `Investor survey: ${legal}`, Object.keys(Q).filter(k => a[k]).map(k => Q[k] + '\n  ' + a[k]).join('\n'));
  return json(req, { ok: true });
}));
