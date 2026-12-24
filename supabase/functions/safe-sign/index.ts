// Stores a signed SAFE. Amount and stage are validated here; the investor can only sign for themselves. Emails copies of the SAFE and the NDA.
import { handler, json, service, caller, sha256Hex, limit, sendEmailSoft, adminEmails } from '../_shared/util.ts';
Deno.serve(handler(async req => {
  const c = await caller(req); if (!c) return json(req, { error: 'not_signed_in' }, 401);
  if (!(await limit('safe_user', c.user.id, 5, 3600))) return json(req, { error: 'rate_limited' }, 429);
  const b = await req.json().catch(() => ({})); const amount = Number(b.amount), stage = String(b.stage ?? '').slice(0, 40), version = String(b.version ?? '').slice(0, 40), docId = String(b.docId ?? '');
  if (!(amount >= 10000 && amount <= 1e9) || !stage || !version || !/^[A-Za-z0-9._-]{3,60}$/.test(docId) || typeof b.pdfBase64 !== 'string' || b.accredited !== true) return json(req, { error: 'invalid_input' }, 400);
  let pdf: Uint8Array; try { pdf = Uint8Array.from(atob(b.pdfBase64), ch => ch.charCodeAt(0)); } catch { return json(req, { error: 'not_a_pdf' }, 400); }
  if (pdf.length > 3_000_000 || new TextDecoder().decode(pdf.slice(0, 5)) !== '%PDF-') return json(req, { error: 'not_a_pdf' }, 400);
  const db = service(); const { data: inv } = await db.from('investors').select('id,email,name,profile').eq('user_id', c.user.id).is('deleted_at', null).maybeSingle(); if (!inv) return json(req, { error: 'no_investor' }, 403);
  const { data: nda } = await db.from('ndas').select('pdf_path,version').eq('investor_id', inv.id).limit(1); if (!nda?.length) return json(req, { error: 'nda_required' }, 403);   // NDA must come first
  const { data: had } = await db.from('safes').select('id').eq('investor_id', inv.id).neq('status', 'void').limit(1); if (had?.length) return json(req, { error: 'already_submitted' }, 409);
  const path = `${inv.id}/safe-${docId}.pdf`;
  const up = await db.storage.from('signed-docs').upload(path, pdf, { contentType: 'application/pdf', upsert: false }); if (up.error) return json(req, { error: 'save_failed' }, 500);
  const sha = await sha256Hex(pdf);
  const { error } = await db.from('safes').insert({ investor_id: inv.id, stage, amount, version, accredited: true, pdf_path: path, sha256: sha, terms: (typeof b.terms === 'object' && b.terms) ? b.terms : null, opt_idx: Number.isInteger(b.optIdx) ? b.optIdx : null }); if (error) { await db.storage.from('signed-docs').remove([path]); return json(req, { error: 'save_failed' }, 409); }
  await db.from('investors').update({ status: 'safe_signed' }).eq('id', inv.id);
  await db.from('events').insert({ investor_id: inv.id, type: 'safe', detail: String(amount) });
  const att = [{ filename: docId + '.pdf', content: pdf }];
  const nd = await db.storage.from('signed-docs').download(nda[0].pdf_path); if (nd.data) att.unshift({ filename: nda[0].version + '.pdf', content: new Uint8Array(await nd.data.arrayBuffer()) });
  const legal = String((inv.profile as { legalName?: string })?.legalName ?? inv.name ?? inv.email); const usd = '$' + amount.toLocaleString('en-US');
  await sendEmailSoft(inv.email, 'Your signed SAFE and NDA (copies attached)', `Hello ${inv.name ?? ''},\n\nThank you. We received your signed SAFE for ${usd}. Copies of your signed SAFE and NDA are attached.\n\nNext steps: a member of the Tolpods team will countersign and send wire instructions separately. Your SAFE is not effective until the Company countersigns and funds are received.\n\n- Tolpods`, att);
  const admins = await adminEmails(); if (admins.length) await sendEmailSoft(admins, `SAFE signed: ${legal} - ${usd}`, `${legal} (${inv.email}) signed a SAFE.\nAmount: ${usd}\nStage: ${stage}\nVersion: ${version}`, att);
  return json(req, { ok: true, sha256: sha });
}));
