/* Live data layer: Supabase (database + sign-in codes) and the server functions in supabase/functions.
   Same names and return shapes as api-mock.js, so the pages work with either.
   Reads come from a cache filled when the page opens (ready()) and after every change; changes are async.
   Nothing secret is here: the key in js/public-config.js is the public one. What a signed-in person may read or change is decided
   by the database's row-level security, and everything that signs, emails or stores a document runs in a server function. */
import { createClient } from './vendor/supabase.js';
import { CONFIG } from './config.js';
import { norm, emailOk, money, sha256, setDocResolver, download } from './util.js';
import * as D from './docs.js';
import { DECK } from './deckdata.js';
export { STATUS, SECTIONS, SURVEY_Q, CHOICE_MSG, statusOf } from './api-mock.js';
import { statusOf } from './api-mock.js';

const URL_ = CONFIG.supabaseUrl, KEY = CONFIG.supabaseKey;
const ok = (x = {}) => ({ ok: true, ...x });
const fail = (error, extra = {}) => ({ ok: false, error, ...extra });
const ts = s => (s ? Date.parse(s) : null);
const ADMIN_PAGE = /\/(admin|dashboard)\.html$/.test(location.pathname);
const MY_ROLE = ADMIN_PAGE ? 'admin' : 'investor';

/* ---------- clients: one per signed-in role, each keeps its own session (this tab only) ---------- */
const CL = {};
const cl = role => CL[role] ||= createClient(URL_, KEY, role === 'anon'
  ? { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }
  : { auth: { storageKey: 'tp-' + role, storage: window.sessionStorage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
const EXP = r => 'tp_live_exp_' + r;
const setExp = r => { try { sessionStorage.setItem(EXP(r), String(Date.now() + CONFIG.sessionMin * 60000)); } catch { } };
const getExp = r => { try { return Number(sessionStorage.getItem(EXP(r))) || 0; } catch { return 0; } };

const ERR = {
  rate_limited: 'Too many attempts. Please wait a few minutes and try again.', invalid_input: 'Please check what you entered and try again.',
  not_signed_in: 'Your session ended. Please sign in again.', forbidden: 'You do not have permission to do that.', nda_required: 'Please sign the NDA first.',
  already_signed: 'The NDA is already signed.', already_submitted: 'Your SAFE has already been submitted.', not_a_pdf: 'The document could not be created. Please try again.',
  save_failed: 'We could not save that. Please try again.', not_found: 'That was not found.', duplicate: 'That email already has an active invitation.', no_investor: 'No investor record was found for this sign-in.'
};
async function fn(role, name, body = {}) {
  const h = { 'content-type': 'application/json', apikey: KEY };
  if (role !== 'anon') { const { data } = await cl(role).auth.getSession(); if (data.session) h.authorization = 'Bearer ' + data.session.access_token; }
  let r; try { r = await fetch(`${URL_}/functions/v1/${name}`, { method: 'POST', headers: h, body: JSON.stringify(body) }); }
  catch { return fail('We could not reach the server. Check your connection and try again.'); }
  const j = await r.json().catch(() => ({}));
  if (r.ok && j.ok !== false) return { ok: true, ...j };
  return fail(ERR[j.error] || (r.status === 429 ? ERR.rate_limited : 'Something went wrong. Please try again.'), { code: j.error });
}
const dbErr = e => (e?.code === 'P0423' || /details_locked/.test(e?.message || '') ? 'Your details are locked because the NDA has been signed.' : e?.code === '42501' ? ERR.forbidden : 'We could not save that. Please try again.');

/* ---------- cache ---------- */
const C = { me: null, admin: null, admins: [], invites: [], rows: [], tickets: [], audit: [], settings: null, pub: null };

const CAL_DEFAULT = CONFIG.calendar;
const normCal = cal => CAL_DEFAULT.map((d, i) => { const c = (cal || []).find(x => x.id === d.id) || (cal || [])[i] || {}; return { id: d.id, label: d.label, blurb: d.blurb, calendly: /YOUR-/i.test(c.calendly || '') ? '' : (c.calendly || ''), google: c.google || '' }; });
const settingsFrom = rows => { const m = Object.fromEntries((rows || []).map(r => [r.key, r.value])); return { calendar: normCal(m.calendar), supportEmail: m.supportEmail || CONFIG.supportEmail }; };

export function session(role) {
  if (role === 'admin' ? !C.admin : !C.me) return null;
  const exp = getExp(role); if (exp < Date.now()) return null;
  return { role, email: role === 'admin' ? C.admin.email : C.me.email, exp };
}
export function logout(role) {
  if (role === 'admin') { C.admin = null; C.admins = []; C.invites = []; C.rows = []; C.tickets = []; C.audit = []; } else { C.me = null; }
  try { sessionStorage.removeItem(EXP(role)); sessionStorage.removeItem('tp-' + role); } catch { }
  cl(role).auth.signOut().catch(() => { });
}

/* ---------- building the shapes the pages expect ---------- */
const SAFE_UI = { signed: 'awaiting-countersign', countersigned: 'countersigned', funded: 'funded', void: 'awaiting-countersign' };
const SAFE_DB = { 'awaiting-countersign': 'signed', countersigned: 'countersigned', funded: 'funded' };
function buildMe(inv, { code, ndas, safes, choices, survey, events }) {
  const n = ndas.find(x => x.investor_id === inv.id), s = safes.find(x => x.investor_id === inv.id && x.status !== 'void'), c = choices.filter(x => x.investor_id === inv.id).sort((a, b) => ts(b.created_at) - ts(a.created_at))[0], sv = survey.find(x => x.investor_id === inv.id);
  const ev = events.filter(e => e.investor_id === inv.id).map(e => ({ at: ts(e.at), type: e.type, detail: e.detail || '' })).sort((a, b) => a.at - b.at);
  const viewed = {}, clicks = {}; let lastLogin = null;
  for (const e of ev) { if (e.type === 'view') viewed[e.detail] ||= e.at; else if (e.type === 'click') clicks[e.detail] = (clicks[e.detail] || 0) + 1; else if (e.type === 'login' || e.type === 'signin') lastLogin = e.at; }
  const mark = k => 'doc:' + k + ':' + (inv._self ? 'me' : inv.id);
  return {
    id: inv.id, email: inv.email, code: code || '', name: inv.name || '', profile: inv.profile || {}, createdAt: ts(inv.created_at), lastLogin, events: ev, viewed, clicks,
    nda: n ? { id: n.version, at: ts(n.signed_at), pdf: mark('nda'), hash: n.sha256, profile: inv.profile || {} } : null,
    safe: s ? { _id: s.id, id: String(s.pdf_path).split('/').pop().replace(/^safe-/, '').replace(/\.pdf$/, ''), at: ts(s.signed_at), pdf: mark('safe'), stage: s.stage, amount: Number(s.amount), version: s.version, terms: s.terms || {}, optIdx: s.opt_idx, accredited: s.accredited, status: SAFE_UI[s.status] || 'awaiting-countersign' } : null,
    choice: c ? { key: c.option_key, kind: c.kind === 'none' ? 'no' : c.kind, label: c.label || '', amount: Number(c.amount || 0), pct: Number(c.pct || 0), feedback: c.feedback || '', at: ts(c.created_at) } : null,
    survey: sv ? { answers: sv.answers, at: ts(sv.created_at) } : null,
    draft: (() => { try { return JSON.parse(localStorage.getItem('tp_draft_' + inv.email)) || {}; } catch { return {}; } })()
  };
}
const q = (c, t, sel = '*') => c.from(t).select(sel);

async function refreshMe() {
  const c = cl('investor');
  const { data: inv } = await q(c, 'investors').is('deleted_at', null).maybeSingle();
  if (!inv) { C.me = null; return; }
  inv._self = true;
  const [code, n, s, ch, sv, ev] = await Promise.all([c.rpc('my_invite_code'), q(c, 'ndas'), q(c, 'safes'), q(c, 'choices'), q(c, 'survey_answers'), q(c, 'events').order('at', { ascending: false }).limit(1000)]);
  C.me = buildMe(inv, { code: code.data, ndas: n.data || [], safes: s.data || [], choices: ch.data || [], survey: sv.data || [], events: ev.data || [] });
}
async function refreshAdmin() {
  const c = cl('admin');
  const [me, adm, invs, invr, n, s, ch, sv, ev, tk, tm, au, st] = await Promise.all([
    c.auth.getUser(), q(c, 'admins').order('created_at'), q(c, 'invites').order('created_at', { ascending: false }), q(c, 'investors').is('deleted_at', null), q(c, 'ndas'), q(c, 'safes'), q(c, 'choices'), q(c, 'survey_answers'),
    q(c, 'events').order('at', { ascending: false }).limit(4000), q(c, 'tickets').order('created_at', { ascending: false }), q(c, 'ticket_messages').order('created_at'), q(c, 'audit_log').order('at', { ascending: false }).limit(400), q(c, 'settings')]);
  const email = me.data?.user?.email?.toLowerCase();
  const mine = (adm.data || []).find(a => a.email === email);
  if (!mine) { C.admin = null; return false; }
  C.admin = { name: mine.name, email: mine.email, role: mine.role === 'owner' ? 'owner' : 'admin', id: mine.id };
  const byId = Object.fromEntries((adm.data || []).map(a => [a.id, a.email]));
  C.admins = (adm.data || []).map(a => ({ name: a.name, email: a.email, role: a.role === 'owner' ? 'owner' : 'admin', addedBy: byId[a.created_by] || 'system', addedAt: ts(a.created_at) }));
  const codeById = Object.fromEntries((invs.data || []).map(i => [i.id, i.code]));
  const pack = { ndas: n.data || [], safes: s.data || [], choices: ch.data || [], survey: sv.data || [], events: ev.data || [] };
  const meByInvite = {}; for (const i of invr.data || []) meByInvite[i.invite_id] = buildMe(i, { ...pack, code: codeById[i.invite_id] });
  C.invites = (invs.data || []).map(i => ({ code: i.code, name: i.name || '', email: i.email || '', note: i.note || '', status: i.status === 'used' ? 'active' : i.status, createdAt: ts(i.created_at), createdBy: byId[i.created_by] || '', sentAt: ts(i.sent_at), sendCount: i.send_count || 0, _id: i.id }));
  C.rows = (invs.data || []).filter(i => i.status !== 'pool').map((i, k) => { const inv = C.invites.find(x => x._id === i.id); const m = meByInvite[i.id]; return { invite: inv, me: m, status: statusOf(inv, m), viewedCount: m ? Object.keys(m.viewed).length : 0 }; });
  const msgs = {}; for (const m of tm.data || []) (msgs[m.ticket_id] ||= []).push(m);
  C.tickets = (tk.data || []).map(t => ({ id: t.id, ref: t.id.slice(0, 8).toUpperCase(), name: t.name, email: t.email, kind: t.kind === 'code' ? 'signin' : t.kind, message: t.message || (msgs[t.id] || [])[0]?.body || '', createdAt: ts(t.created_at), status: t.status, replies: (msgs[t.id] || []).filter(m => m.author_kind === 'admin').map(m => ({ at: ts(m.created_at), by: 'Tolpods team', text: m.body })) }));
  C.audit = (au.data || []).map(a => ({ at: ts(a.at), actor: a.actor_email || 'system', action: a.action, detail: a.detail || '' }));
  C.settings = settingsFrom(st.data); return true;
}
async function loadPublic() { try { const { data } = await cl('anon').from('settings').select('key,value'); C.pub = settingsFrom(data); } catch { C.pub = settingsFrom([]); } }

export async function ready() {
  await loadPublic();
  const role = MY_ROLE, exp = getExp(role);
  if (exp && exp < Date.now()) { try { sessionStorage.setItem('tp_expired', '1'); } catch { } logout(role); return; }
  const { data } = await cl(role).auth.getSession(); if (!data.session) return;
  if (!exp) { await cl(role).auth.signOut().catch(() => { }); return; }
  if (role === 'investor') await refreshMe();
  else { const { data: a } = await cl('admin').auth.mfa.getAuthenticatorAssuranceLevel(); if (a?.currentLevel === 'aal2') await refreshAdmin(); }
}
export const refresh = async () => { if (MY_ROLE === 'admin' && C.admin) await reAdmin(); else if (C.me) await reMe(); };
const reAdmin = () => refreshAdmin().catch(() => { });
const reMe = () => refreshMe().catch(() => { });

/* ---------- documents ---------- */
setDocResolver(async (marker, name) => {
  const [, kind, who] = marker.split(':'); const role = who === 'me' ? 'investor' : 'admin';
  const r = await fn(role, 'doc', { kind, action: 'url', investor: who === 'me' ? undefined : who });
  if (!r.ok) { alert(r.error); return; }
  const a = document.createElement('a'); a.href = r.url; a.download = name; a.rel = 'noopener'; document.body.append(a); a.click(); a.remove();
});

/* ---------- audit + mail ---------- */
export const audit = (actor, action, detail = '') => { if (C.admin) cl('admin').rpc('admin_audit', { p_action: action, p_detail: String(detail).slice(0, 300) }).then(() => { }, () => { }); };
export const sendMail = () => { };   // emails are sent by the server
export const mailbox = () => [];
export const clearMailbox = () => { };

/* ---------- admin sign-in: email code, then an authenticator-app code (two-factor) ---------- */
export async function adminRequestCode(email) {
  email = norm(email); if (!emailOk(email)) return fail('Enter a valid email address.');
  const r = await fn('anon', 'admin-start', { email }); if (!r.ok && r.code === 'rate_limited') return r; return ok();
}
export async function adminVerify(email, code) {
  email = norm(email); const c = cl('admin');
  const { data, error } = await c.auth.verifyOtp({ email, token: String(code).trim(), type: 'email' });
  if (error || !data?.session) return fail('That code is wrong or has expired.');
  const r = await fn('admin', 'admin-claim');
  if (!r.ok) { await c.auth.signOut().catch(() => { }); return fail(r.code === 'not_admin' ? 'That email is not on the admin list.' : r.error); }
  return ok({ mfa: r.mfa_enrolled ? 'verify' : 'enroll' });
}
export async function adminMfaEnroll() {
  const c = cl('admin'); const { data: f } = await c.auth.mfa.listFactors();
  for (const x of f?.all || []) if (x.status === 'unverified') await c.auth.mfa.unenroll({ factorId: x.id });
  const { data, error } = await c.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Tolpods admin ' + new Date().toISOString().slice(0, 10) });
  if (error) return fail('Could not start two-factor setup. Please try again.');
  return ok({ factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
}
export async function adminMfaVerify(code, factorId) {
  const c = cl('admin'); if (!factorId) { const { data: f } = await c.auth.mfa.listFactors(); factorId = f?.totp?.[0]?.id; }
  if (!factorId) return fail('Two-factor is not set up yet.');
  const { error } = await c.auth.mfa.challengeAndVerify({ factorId, code: String(code).replace(/\s/g, '') });
  if (error) return fail('That code is wrong. Check the code in your authenticator app and try again.');
  setExp('admin'); const good = await refreshAdmin();
  if (!good) { await c.auth.signOut().catch(() => { }); return fail('That email is not on the admin list.'); }
  audit('', 'admin.login'); return ok();
}
export const adminMe = () => (session('admin') ? C.admin : null);

/* ---------- admin: users ---------- */
export const listAdmins = () => C.admins;
export async function addAdmin({ name, email, role }) {
  email = norm(email); if (!name?.trim() || !emailOk(email)) return fail('Enter a name and a valid email.');
  if (C.admins.some(a => a.email === email)) return fail('That person is already an admin.');
  const { error } = await cl('admin').from('admins').insert({ name: name.trim(), email, role: role === 'owner' ? 'owner' : 'staff', created_by: C.admin.id });
  if (error) return fail(error.code === '42501' ? 'Only owners can add admins.' : dbErr(error)); audit('', 'admin.add', email); await reAdmin(); return ok();
}
export async function removeAdmin(email) {
  if (email === C.admin.email) return fail("You can't remove yourself."); if (C.admins.length <= 1) return fail('At least one admin is required.');
  const { error } = await cl('admin').from('admins').delete().eq('email', email); if (error) return fail(error.code === '42501' ? 'Only owners can remove admins.' : dbErr(error));
  audit('', 'admin.remove', email); await reAdmin(); return ok();
}

/* ---------- admin: invites (codes are made on the server) ---------- */
export const listInvites = () => C.invites;
export async function createPool(n) { const r = await fn('admin', 'admin-invite', { action: 'pool', n }); if (!r.ok) return r; await reAdmin(); return ok({ codes: C.invites.filter(i => r.codes.includes(i.code)) }); }
export async function createInvite({ name, email, note, send = false }) {
  const r = await fn('admin', 'admin-invite', { action: 'create', name, email, note, send, base: location.origin + location.pathname.replace(/[^/]*$/, '') + 'index.html' }); if (!r.ok) return r; await reAdmin(); return ok({ invite: C.invites.find(i => i.code === r.invite.code) });
}
export async function sendInvite(code) { const r = await fn('admin', 'admin-invite', { action: 'send', code, base: location.origin + location.pathname.replace(/[^/]*$/, '') + 'index.html' }); if (r.ok) await reAdmin(); return r; }
export async function revokeInvite(code) { const r = await fn('admin', 'admin-invite', { action: 'revoke', code }); if (r.ok) await reAdmin(); return r; }
export function inviteLink(inv, base) { const u = new URL('index.html', base || location.href); u.searchParams.set('e', inv.email); u.searchParams.set('c', inv.code); return u.href; }
export const createDemoInvite = async () => fail('Demo invitations are only available in prototype mode.');

/* ---------- investor sign-in ---------- */
export async function lookupCode(code) {
  code = String(code || '').trim().toUpperCase(); if (!/^[A-Z0-9]{7}$/.test(code)) return fail('Enter the ' + CONFIG.inviteCode.length + '-character code from Tolpods.');
  const r = await fn('anon', 'investor-lookup', { code }); if (!r.ok) return r; return ok({ kind: r.kind, code });
}
export async function investorRequestCode(email, code, name = '') {
  email = norm(email); code = String(code || '').trim().toUpperCase();
  if (!emailOk(email) || !/^[A-Z0-9]{7}$/.test(code)) return fail('Enter a valid email address and your invitation code.');
  const r = await fn('anon', 'investor-start', { email, code, name: String(name).trim() }); if (!r.ok) return r; return ok();   // the answer is the same whether or not the code and email match
}
export async function investorVerify(email, code, otp, name = '') {
  email = norm(email); const c = cl('investor');
  const { data, error } = await c.auth.verifyOtp({ email, token: String(otp).trim(), type: 'email' });
  if (error || !data?.session) return fail('That code is wrong or has expired. If your invitation code and email were right, request a new code.');
  const r = await fn('investor', 'investor-claim');
  if (!r.ok) { await c.auth.signOut().catch(() => { }); return fail(r.code === 'no_invitation' ? "We couldn't match that email and invitation code. Check your invitation, or tap \"Trouble with your code?\"." : r.error); }
  await refreshMe(); if (!C.me) { await c.auth.signOut().catch(() => { }); return fail('We could not load your account. Please try again.'); }
  setExp('investor'); c.from('events').insert({ investor_id: C.me.id, type: 'login' }).then(() => { }, () => { }); return ok();
}
export const investorMe = () => (session('investor') ? C.me : null);

/* ---------- investor: details / NDA ---------- */
export async function saveProfile(profile, { exit = false } = {}) {
  const me = C.me; if (!me) return fail(ERR.not_signed_in); if (me.nda) return fail('Your details are locked because the NDA has been signed.');
  const merged = { ...me.profile, ...profile };
  const { error } = await cl('investor').from('investors').update({ profile: merged }).eq('id', me.id); if (error) return fail(dbErr(error));
  me.profile = merged; if (exit) cl('investor').from('events').insert({ investor_id: me.id, type: 'save-exit' }).then(() => { }, () => { }); return ok();
}
async function signCommon(me, doc, sigIn) {
  const when = Date.now(); const hash = await sha256(D.docText(doc) + '|' + sigIn.image.length + '|' + when + '|' + me.email);
  const pdf = await D.makePdf(doc, { image: sigIn.image, method: sigIn.method, name: sigIn.typed || D.signerName(me.profile), role: me.profile.type === 'entity' ? me.profile.signerTitle + ', ' + me.profile.legalName : 'Individual', when, email: me.email, hash });
  return { id: doc.id, pdf };
}
const b64 = dataUrl => dataUrl.slice(dataUrl.lastIndexOf('base64,') + 7);
export async function signNda({ sig }) {
  const me = C.me; if (!me) return fail(ERR.not_signed_in); if (me.nda) return fail('The NDA is already signed.');
  const errs = D.validateProfile(me.profile); if (Object.keys(errs).length) return fail('Please complete your details first.'); if (!sig?.image) return fail('Please add your signature.');
  const id = 'NDA-' + me.code + '-' + new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const doc = D.ndaDoc(me.profile, Date.now(), id), s = await signCommon(me, doc, sig);
  const r = await fn('investor', 'nda-sign', { version: id, signerName: sig.typed || D.signerName(me.profile), pdfBase64: b64(s.pdf) }); if (!r.ok) return r;
  await refreshMe(); return ok({ id });
}
export async function emailNdaCopy() { if (!C.me?.nda) return fail('No signed NDA yet.'); return fn('investor', 'doc', { kind: 'nda', action: 'email' }); }

/* ---------- final slide + survey ---------- */
export async function recordChoice({ key, kind, label, amount, pct, feedback }) {
  const me = C.me; if (!me) return fail(ERR.not_signed_in); if (!me.nda) return fail('Please sign the NDA first.'); if (!['opt', 'other', 'next', 'no'].includes(kind)) return fail('Unknown selection.');
  const desc = kind === 'opt' ? `${label}: ${money(amount)} for ${pct}%` : label, fb = String(feedback || '').slice(0, 800);
  const r = await fn('investor', 'choice-record', { key, kind, label: desc, amount: kind === 'opt' ? amount : 0, pct: kind === 'opt' ? pct : 0, feedback: fb }); if (!r.ok) return r;
  me.choice = { key, kind, label: desc, amount: kind === 'opt' ? amount : 0, pct: kind === 'opt' ? pct : 0, feedback: fb, at: Date.now() }; return ok({ choice: me.choice });
}
export async function recordSurvey(answers) {
  const me = C.me; if (!me?.nda) return fail('Please sign the NDA first.');
  const r = await fn('investor', 'survey-record', { answers }); if (!r.ok) return r;
  me.survey = { answers, at: Date.now() }; return ok({ survey: me.survey });
}
export function saveDraft(draft) { try { const me = C.me; if (!me) return; me.draft = { ...(me.draft || {}), ...draft }; localStorage.setItem('tp_draft_' + me.email, JSON.stringify(me.draft)); } catch { } }

/* ---------- presentation tracking (best effort, never blocks the page) ---------- */
export function markViewed(section) {
  const me = C.me; if (!me?.nda || me.viewed[section]) return; me.viewed[section] = Date.now();
  cl('investor').from('events').insert({ investor_id: me.id, type: 'view', detail: String(section).slice(0, 60) }).then(() => { }, () => { });
}
export function click(kind) {
  const me = C.me; if (!me) return; me.clicks[kind] = (me.clicks[kind] || 0) + 1;
  cl('investor').from('events').insert({ investor_id: me.id, type: 'click', detail: String(kind).slice(0, 60) }).then(() => { }, () => { });
}

/* ---------- SAFE ---------- */
export async function submitSafe({ stage, optIdx, amount, version, accredited, sig }) {
  const me = C.me; if (!me?.nda) return fail('Please sign the NDA first.'); if (me.safe) return fail('Your SAFE has already been submitted.');
  const st = DECK.options[stage]; if (!st) return fail('Choose an investment stage.');
  amount = Math.round(Number(amount)); if (!(amount >= 10000)) return fail('The minimum investment is $10,000.');
  if (!D.SAFE_VERSIONS[version]) return fail('Choose a SAFE version.'); if (!accredited) return fail('Please confirm the investor representations.'); if (!sig?.image) return fail('Please add your signature.');
  const terms = D.safeTerms(st, optIdx, amount, version), invest = { stage, stageName: stage + ' seed round', optIdx, version, terms, accredited: true };
  const id = 'SAFE-' + me.code + '-' + new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const doc = D.safeDoc(me.profile, invest, Date.now(), id), s = await signCommon(me, doc, sig);
  const r = await fn('investor', 'safe-sign', { docId: id, stage, amount: terms.amount, version, accredited: true, optIdx, terms, pdfBase64: b64(s.pdf) }); if (!r.ok) return r;
  await refreshMe(); return ok({ id });
}

/* ---------- support ---------- */
export async function createTicket({ name, email, kind, message }) {
  email = norm(email); if (!emailOk(email) || !message?.trim()) return fail('Enter your email and a message.');
  const r = await fn('anon', 'ticket-create', { name, email, kind, message }); if (!r.ok) return r; return ok({ id: r.id });
}
export const listTickets = () => C.tickets;
export async function replyTicket(id, text) { if (!text?.trim()) return fail('Enter a reply.'); const r = await fn('admin', 'ticket-reply', { id, text }); if (r.ok) await reAdmin(); return r; }
export async function setTicketStatus(id, status) { const { error } = await cl('admin').rpc('admin_set_ticket_status', { p_id: id, p_status: status }); if (error) return fail(dbErr(error)); await reAdmin(); return ok(); }

/* ---------- dashboard ---------- */
export function dashboard() {
  const committed = C.rows.reduce((s, r) => s + (r.me?.safe?.amount || r.me?.choice?.amount || 0), 0);
  return { rows: C.rows, committed, tickets: C.tickets, audit: C.audit, outbox: 0 };
}
export async function setSafeStatus(email, status) {
  const row = C.rows.find(r => r.invite.email === email); if (!row?.me) return fail('Not found.');
  const { error } = await cl('admin').rpc('admin_set_safe_status', { p_id: row.me.safe._id, p_status: SAFE_DB[status] }); if (error) return fail(dbErr(error)); await reAdmin(); return ok();
}

/* ---------- settings ---------- */
export const getSettings = () => C.settings || C.pub || settingsFrom([]);
export const publicSettings = () => C.pub || settingsFrom([]);
export async function saveSettings(s) {
  const rows = [{ key: 'calendar', value: s.calendar, is_public: true }, { key: 'supportEmail', value: s.supportEmail, is_public: true }];
  const { error } = await cl('admin').from('settings').upsert(rows, { onConflict: 'key' }); if (error) return fail(dbErr(error));
  audit('', 'settings.save'); await reAdmin(); C.pub = C.settings; return ok();
}
