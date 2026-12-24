// Stores a signed NDA: checks it is a real PDF, hashes it, saves it in the private bucket, records IP/time/browser,
// then emails a copy to the investor and to the admins.
import { handler, json, service, caller, ip, sha256Hex, limit, sendEmailSoft, adminEmails } from '../_shared/util.ts';
Deno.serve(handler(async req => {
  const c = await caller(req); if (!c) return json(req, { error: 'not_signed_in' }, 401);
  if (!(await limit('nda_user', c.user.id, 5, 3600))) return json(req, { error: 'rate_limited' }, 429);
  const b = await req.json().catch(() => ({})); const name = String(b.signerName ?? '').trim(), version = String(b.version ?? '').trim();
  if (!name || name.length > 120 || !/^[A-Za-z0-9._-]{3,60}$/.test(version) || typeof b.pdfBase64 !== 'string') return json(req, { error: 'invalid_input' }, 400);
  let pdf: Uint8Array; try { pdf = Uint8Array.from(atob(b.pdfBase64), ch => ch.charCodeAt(0)); } catch { return json(req, { error: 'not_a_pdf' }, 400); }
  if (pdf.length > 2_000_000 || new TextDecoder().decode(pdf.slice(0, 5)) !== '%PDF-') return json(req, { error: 'not_a_pdf' }, 400);   // check the content, not the name
  const db = service(); const { data: inv } = await db.from('investors').select('id,email,name,profile,invite_id').eq('user_id', c.user.id).is('deleted_at', null).maybeSingle(); if (!inv) return json(req, { error: 'no_investor' }, 403);
  const path = `${inv.id}/nda-${version}.pdf`;      // server-chosen name; the bucket is private and never executed
  const up = await db.storage.from('signed-docs').upload(path, pdf, { contentType: 'application/pdf', upsert: false }); if (up.error) return json(req, { error: 'already_signed' }, 409);
  const sha = await sha256Hex(pdf);
  const { error } = await db.from('ndas').insert({ investor_id: inv.id, version, signer_name: name, pdf_path: path, sha256: sha, ip: ip(req) === 'unknown' ? null : ip(req), user_agent: (req.headers.get('user-agent') ?? '').slice(0, 400) });
  if (error) { await db.storage.from('signed-docs').remove([path]); return json(req, { error: 'save_failed' }, 409); }
  await db.from('investors').update({ status: 'nda' }).eq('id', inv.id);
  await db.from('events').insert({ investor_id: inv.id, type: 'nda', detail: version });
  const { data: iv } = inv.invite_id ? await db.from('invites').select('code').eq('id', inv.invite_id).maybeSingle() : { data: null };
  const legal = String((inv.profile as { legalName?: string })?.legalName ?? inv.name ?? inv.email);
  const att = [{ filename: version + '.pdf', content: pdf }];
  await sendEmailSoft(inv.email, 'Your signed Tolpods NDA (copy attached)', `Hello ${inv.name ?? ''},\n\nThank you for signing the Tolpods Non-Disclosure Agreement. A copy is attached for your records.\n\nYou can now continue to the investor presentation.\n\n- Tolpods`, att);
  const admins = await adminEmails(); if (admins.length) await sendEmailSoft(admins, `NDA signed: ${legal}`, `${legal} (${inv.email}, code ${iv?.code ?? '-'}) signed the NDA.\nDocument: ${version}`, att);
  return json(req, { ok: true, sha256: sha });
}));
