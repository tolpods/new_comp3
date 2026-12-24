// Admin actions on invitations. Needs an admin signed in with two-factor. Codes are made here, on the server.
//   {action:'create', name, email, note, send}   {action:'send', code}   {action:'pool', n}   {action:'revoke', codes:[...]}
import { handler, json, service, asCaller, adminCaller, normEmail, emailOk, newCode, sendEmail, limit, log, inviteBase } from '../_shared/util.ts';
Deno.serve(handler(async req => {
  const c = await adminCaller(req); if (!c) return json(req, { error: 'forbidden' }, 403);
  if (!(await limit('invite_admin', c.user.id, 120, 3600))) return json(req, { error: 'rate_limited' }, 429);
  const b = await req.json().catch(() => ({})); const db = service(); const audit = (a: string, d: string) => asCaller(req).rpc('admin_audit', { p_action: a, p_detail: d });
  const { data: adm } = await db.from('admins').select('id,name').eq('user_id', c.user.id).single();
  const mail = async (inv: { name: string; email: string; code: string }) => {
    const link = `${inviteBase(req, b.base)}?c=${inv.code}&e=${encodeURIComponent(inv.email)}`;
    await sendEmail(inv.email, 'You are invited: Tolpods investor presentation', `Hello ${inv.name},\n\nYou have been invited to review the Tolpods investor presentation (by invitation only).\n\nYour invitation code: ${inv.code}\n\nClick to start - your email and code are filled in for you:\n${link}\n\nOr go to the investor sign-in page and enter this email address and the invitation code above. For your security we will then email a one-time verification code each time you sign in.\n\nHaving trouble? Use "Trouble with your code?" on the sign-in page, or reply to this email.\n\n- ${adm?.name ?? 'The team'}, Tolpods`);
    const { data: cur } = await db.from('invites').select('send_count').eq('code', inv.code).single();
    await db.from('invites').update({ sent_at: new Date().toISOString(), send_count: (cur?.send_count ?? 0) + 1 }).eq('code', inv.code);
  };
  const fresh = async (fields: Record<string, unknown>) => { for (let i = 0; i < 6; i++) { const r = await db.from('invites').insert({ code: newCode(), created_by: adm?.id, ...fields }).select('id,code,name,email,status').maybeSingle(); if (r.data) return r.data; } return null; };

  if (b.action === 'create') {
    const name = String(b.name ?? '').trim().slice(0, 120), email = normEmail(b.email), note = String(b.note ?? '').slice(0, 500);
    if (!name || !emailOk(email)) return json(req, { error: 'invalid_input' }, 400);
    const { data: dup } = await db.from('invites').select('id').eq('email', email).neq('status', 'revoked').limit(1); if (dup && dup.length) return json(req, { error: 'duplicate' }, 409);
    const inv = await fresh({ name, email, note, status: 'invited' }); if (!inv) return json(req, { error: 'code_failed' }, 500);
    await audit('invite.create', email + ' ' + inv.code);
    let sent = false; if (b.send !== false) { await mail(inv as { name: string; email: string; code: string }); sent = true; await audit('invite.send', email); }
    log('invite_created', { invite: inv.id }); return json(req, { ok: true, invite: inv, sent });
  }
  if (b.action === 'send') {
    const code = String(b.code ?? '').toUpperCase(); const { data: inv } = await db.from('invites').select('name,email,code,status').eq('code', code).maybeSingle();
    if (!inv || inv.status === 'revoked' || inv.status === 'pool') return json(req, { error: 'not_found' }, 404);
    await mail(inv as { name: string; email: string; code: string }); await audit('invite.send', inv.email); return json(req, { ok: true });
  }
  if (b.action === 'pool') {
    const n = Math.max(1, Math.min(50, Math.round(Number(b.n) || 0))); const codes: string[] = [];
    for (let k = 0; k < n; k++) { const inv = await fresh({ status: 'pool', note: 'Pool code' }); if (inv) codes.push(inv.code); }
    await audit('invite.pool', codes.length + ' codes'); return json(req, { ok: true, codes });
  }
  if (b.action === 'revoke') {
    const codes = (Array.isArray(b.codes) ? b.codes : [b.code]).map((x: unknown) => String(x ?? '').toUpperCase()).filter((x: string) => /^[A-Z0-9]{7}$/.test(x)).slice(0, 60);
    if (!codes.length) return json(req, { error: 'invalid_input' }, 400);
    const { data } = await db.from('invites').update({ status: 'revoked' }).in('code', codes).select('id,code');
    // If the person already signed in, also block their account so they cannot sign in again or refresh their session (their saved data is kept).
    const { data: who } = await db.from('investors').select('user_id').in('invite_id', (data ?? []).map((x: { id: string }) => x.id));
    for (const w of who ?? []) { try { await db.auth.admin.updateUserById(w.user_id, { ban_duration: '876000h' }); } catch (e) { log('ban_failed', { msg: String((e as Error).message).slice(0, 80) }); } }
    await audit('invite.revoke', (data ?? []).length + ' codes'); return json(req, { ok: true, revoked: (data ?? []).length });
  }
  return json(req, { error: 'invalid_input' }, 400);
}));
