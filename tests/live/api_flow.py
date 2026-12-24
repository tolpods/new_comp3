"""Runs the real server functions + database rules end to end against the local stand-in (gw.ts). See README.md in this folder."""
import json, base64, urllib.request, urllib.error, subprocess, sys, re
G = 'http://127.0.0.1:54321'
keys = json.load(urllib.request.urlopen(G + '/__keys')); ANON, SERVICE = keys['anon'], keys['service']
ok = bad = 0
def t(c, m):
    global ok, bad
    if c: ok += 1; print('  ok  ' + m)
    else: bad += 1; print('  FAIL ' + m)
def call(method, path, body=None, tok=None, headers=None, raw=False):
    h = {'apikey': ANON, 'content-type': 'application/json', 'Origin': 'http://127.0.0.1:8780'}; h.update(headers or {})
    if tok: h['Authorization'] = 'Bearer ' + tok
    req = urllib.request.Request(G + path, method=method, headers=h, data=None if body is None else json.dumps(body).encode())
    try: r = urllib.request.urlopen(req); s = r.status; d = r.read()
    except urllib.error.HTTPError as e: s = e.code; d = e.read()
    if raw: return s, d
    try: return s, json.loads(d or b'null')
    except Exception: return s, d
fn = lambda name, body=None, tok=None: call('POST', '/functions/v1/' + name, body or {}, tok)
def psql(sql): return subprocess.run(['/usr/lib/postgresql/16/bin/psql', '-h', '/tmp', '-p', '5544', '-U', 'pgt', '-d', 'live', '-At', '-c', sql], capture_output=True, text=True).stdout.strip()
mail = lambda: json.load(urllib.request.urlopen(G + '/__mail'))
def otp_for(email): return [m for m in mail() if m.get('kind') == 'auth-otp' and m['to'] == email][-1]['code']
def login(email):
    s, _ = call('POST', '/auth/v1/otp', {'email': email}); code = otp_for(email)
    s, d = call('POST', '/auth/v1/verify', {'type': 'email', 'email': email, 'token': code}); return d['access_token']
def pdf(n=2000): return base64.b64encode(b'%PDF-1.4\n' + b'x' * n).decode()

psql("truncate public.rate_limits; delete from public.admins; insert into public.admins(email,name,role) values ('boss@t.com','Boss','owner'),('staff@t.com','Staff','staff')")

print('Admin sign-in with two-factor')
s, d = fn('admin-start', {'email': 'stranger@t.com'}); t(s == 200 and d.get('ok'), 'admin-start answers ok for a stranger')
t(not any(m.get('to') == 'stranger@t.com' for m in mail()), '...but sends no code to a non-admin')
fn('admin-start', {'email': 'boss@t.com'}); code = otp_for('boss@t.com')
s, d = call('POST', '/auth/v1/verify', {'type': 'email', 'email': 'boss@t.com', 'token': code}); a1 = d['access_token']
s, d = fn('admin-claim', {}, a1); t(s == 200 and d['role'] == 'owner' and d['mfa_enrolled'] is False, 'admin-claim links the admin and says two-factor is not set up')
s, d = fn('admin-invite', {'action': 'pool', 'n': 1}, a1); t(s == 403, 'admin without two-factor cannot use admin functions')
s, d = call('GET', '/rest/v1/invites?select=*', tok=a1); t(d == [] or s != 200, 'admin without two-factor cannot read invitations')
s, d = call('POST', '/auth/v1/factors', {'factor_type': 'totp', 'friendly_name': 'x'}, tok=a1); fid = d['id']
s, d = call('POST', f'/auth/v1/factors/{fid}/verify', {'challenge_id': 'c', 'code': '000000'}, tok=a1); t(s != 200, 'wrong authenticator code is refused')
s, d = call('POST', f'/auth/v1/factors/{fid}/verify', {'challenge_id': 'c', 'code': '123456'}, tok=a1); ADM = d['access_token']; t(s == 200 and ADM, 'correct authenticator code gives a two-factor session')
s, d = call('GET', '/rest/v1/admins?select=email', tok=ADM); t(s == 200 and len(d) == 2, 'admin with two-factor can read the admin list')
fn('admin-start', {'email': 'staff@t.com'}); s, d = call('POST', '/auth/v1/verify', {'type': 'email', 'email': 'staff@t.com', 'token': otp_for('staff@t.com')}); fn('admin-claim', {}, d['access_token'])
s, d2 = call('POST', '/auth/v1/factors', {'factor_type': 'totp'}, tok=d['access_token']); s, d3 = call('POST', f"/auth/v1/factors/{d2['id']}/verify", {'code': '123456'}, tok=d['access_token']); STAFF = d3['access_token']
s, d = call('POST', '/rest/v1/admins', {'email': 'x@t.com', 'name': 'X', 'role': 'staff'}, tok=STAFF); t(s in (401, 403), 'a staff (non-owner) admin cannot add admins')
s, d = call('POST', '/rest/v1/admins', {'email': 'new@t.com', 'name': 'New', 'role': 'staff'}, tok=ADM, headers={'Prefer': 'return=minimal'}); t(s in (200, 201), 'an owner can add an admin')

print('Invitations')
s, d = fn('admin-invite', {'action': 'create', 'name': 'Ivy Investor', 'email': 'Ivy@Example.com', 'note': 'n', 'send': True, 'base': 'http://127.0.0.1:8780/new_comp2/investors/index.html'}, ADM); t(s == 200 and d['invite']['code'] and d['sent'], 'invite created and emailed')
CODE = d['invite']['code']; t(re.fullmatch(r'[A-HJ-NP-Z2-9]{7}', CODE) is not None, 'code is 7 characters, no look-alikes')
m = [x for x in mail() if x.get('kind') == 'email' and x['to'] == 'ivy@example.com'][-1]; t(CODE in m['text'] and '/new_comp2/investors/index.html?c=' + CODE in m['text'], 'invitation email has the code and a link on the page the admin used')
s, d = fn('admin-invite', {'action': 'send', 'code': CODE, 'base': 'https://evil.example/investors/index.html'}, ADM); m = [x for x in mail() if x.get('kind') == 'email' and x['to'] == 'ivy@example.com'][-1]; t('evil.example' not in m['text'], 'a link base from a foreign site is ignored')
s, d = fn('admin-invite', {'action': 'create', 'name': 'Dup', 'email': 'ivy@example.com'}, ADM); t(s == 409, 'a second active invite for the same email is refused')
s, d = fn('admin-invite', {'action': 'pool', 'n': 1}, None); t(s == 403, 'anonymous cannot create codes')
s, d = fn('admin-invite', {'action': 'pool', 'n': 2}, ADM); POOL = d['codes']; t(len(POOL) == 2, 'pool codes created')
s, d = call('GET', '/rest/v1/invites?select=code,status&order=created_at', tok=ADM); t(len(d) == 3, 'admin can list invitations')
s, d = call('GET', '/rest/v1/invites?select=code', tok=None); t(d == [] or s in (401, 403), 'anonymous cannot read invitations')

print('Investor sign-in')
s, d = fn('investor-lookup', {'code': CODE}); t(d.get('kind') == 'invite', 'lookup: personal invitation')
s, d = fn('investor-lookup', {'code': POOL[0]}); t(d.get('kind') == 'pool', 'lookup: pool code')
s, d = fn('investor-lookup', {'code': 'ZZZZZZZ'}); t(d.get('kind') == 'invite', 'lookup: unknown code looks the same as a personal one')
n0 = len(mail()); s, d = fn('investor-start', {'code': CODE, 'email': 'wrong@example.com'}); t(s == 200 and d.get('ok') and len(mail()) == n0, 'wrong email: same answer, no code sent')
s, d = fn('investor-start', {'code': 'ABCDEFG', 'email': 'ivy@example.com'}); t(s == 200 and len(mail()) == n0, 'unknown code: same answer, no code sent')
s, d = fn('investor-start', {'code': CODE, 'email': 'ivy@example.com'}); code = otp_for('ivy@example.com'); t(s == 200 and code, 'right email + code: a sign-in code is sent')
s, d = call('POST', '/auth/v1/verify', {'type': 'email', 'email': 'ivy@example.com', 'token': code}); INV = d['access_token']
s, d = fn('investor-claim', {}, INV); t(s == 200 and d['investor_id'], 'investor-claim links the investor'); IID = d['investor_id']
t(psql(f"select status from invites where code='{CODE}'") == 'used', 'invitation is marked used')
s, d = call('POST', '/rpc/my_invite_code'.replace('/rpc', '/rest/v1/rpc'), {}, tok=INV); t(d == CODE, 'investor can read their own code')
s, d = call('GET', '/rest/v1/investors?select=email,status', tok=INV); t(len(d) == 1 and d[0]['email'] == 'ivy@example.com', 'investor sees only their own record')
s, d = call('GET', '/rest/v1/invites?select=code', tok=INV); t(d == [] or s in (401, 403), 'investor cannot read invitations')
s, d = call('GET', '/rest/v1/admins?select=email', tok=INV); t(d == [] or s in (401, 403), 'investor cannot read admins')
s, d = fn('investor-start', {'code': CODE, 'email': 'ivy@example.com'}); t(len([m for m in mail() if m.get('kind') == 'auth-otp' and m['to'] == 'ivy@example.com']) == 2, 'returning investor can request another code')
s, d = fn('investor-claim', {}, None); t(s == 401, 'claim without sign-in is refused')

print('Details, NDA')
prof = {'legalName': 'Ivy Investor', 'type': 'individual', 'city': 'Tempe'}
s, d = call('PATCH', f'/rest/v1/investors?id=eq.{IID}', {'profile': prof}, tok=INV, headers={'Prefer': 'return=representation'}); t(s == 200 and d[0]['profile']['city'] == 'Tempe', 'investor saves details')
s, d = call('PATCH', f'/rest/v1/investors?id=eq.{IID}', {'status': 'safe_signed'}, tok=INV); t(s >= 400 or psql(f"select status from investors where id='{IID}'") != 'safe_signed', 'investor cannot change their own status')
s, d = fn('choice-record', {'kind': 'opt', 'amount': 1, 'pct': 1}, INV); t(s == 403 and d['error'] == 'nda_required', 'selection before NDA is refused')
s, d = fn('nda-sign', {'version': 'NDA-X-1', 'signerName': 'Ivy', 'pdfBase64': base64.b64encode(b'hello not a pdf').decode()}, INV); t(s == 400, 'a file that is not a PDF is refused')
s, d = fn('nda-sign', {'version': 'NDA-X-1', 'signerName': 'Ivy', 'pdfBase64': pdf()}, None); t(s == 401, 'NDA without sign-in is refused')
s, d = fn('nda-sign', {'version': 'NDA-X-1', 'signerName': 'Ivy Investor', 'pdfBase64': pdf()}, INV); t(s == 200 and len(d['sha256']) == 64, 'NDA signed and stored')
s, d = fn('nda-sign', {'version': 'NDA-X-1', 'signerName': 'Ivy Investor', 'pdfBase64': pdf()}, INV); t(s == 409, 'signing the same NDA twice is refused')
E = [m for m in mail() if m.get('kind') == 'email']
t(any(m['to'] == 'ivy@example.com' and 'NDA' in m['subject'] and m['attachments'] for m in E), 'investor gets the NDA copy with the PDF attached')
t(any(m['to'] == ['boss@t.com', 'staff@t.com', 'new@t.com'] or ('boss@t.com' in (m['to'] if isinstance(m['to'], list) else [m['to']]) and 'NDA signed' in m['subject']) for m in E), 'admins are told, with the PDF attached')
s, d = call('PATCH', f'/rest/v1/investors?id=eq.{IID}', {'profile': {'legalName': 'Changed'}}, tok=INV); t(s >= 400 or psql(f"select profile->>'legalName' from investors where id='{IID}'") == 'Ivy Investor', 'details are locked after the NDA (database rule)')
t(psql(f"select status from investors where id='{IID}'") == 'nda', 'investor status is "nda"')
s, d = call('GET', '/rest/v1/ndas?select=version,sha256,pdf_path', tok=INV); t(len(d) == 1, 'investor can read their NDA record')
s, d = call('POST', '/rest/v1/ndas', {'investor_id': IID, 'version': 'forged', 'signer_name': 'x', 'pdf_path': 'x', 'sha256': 'a' * 64}, tok=INV); t(s >= 400, 'investor cannot create an NDA record directly')

print('Presentation, selection, survey')
for sec in ('overview', 'market'):
    s, d = call('POST', '/rest/v1/events', {'investor_id': IID, 'type': 'view', 'detail': sec}, tok=INV, headers={'Prefer': 'return=minimal'}); t(s in (200, 201), 'view event ' + sec)
s, d = call('POST', '/rest/v1/events', {'investor_id': '00000000-0000-0000-0000-000000000000', 'type': 'view', 'detail': 'x'}, tok=INV); t(s >= 400, 'cannot write events for someone else')
s, d = fn('survey-record', {'answers': {'impression': 'Good', 'clarity': 'x' * 2000}}, INV); t(s == 200, 'survey saved'); t(psql(f"select length(answers->>'clarity') from survey_answers where investor_id='{IID}'") == '800', 'long answers are cut to 800 characters')
s, d = fn('survey-record', {'answers': {'impression': 'Excellent'}}, INV); t(s == 200 and psql("select count(*) from survey_answers") == '1', 'survey can be re-sent (replaces)')
s, d = fn('choice-record', {'kind': 'bogus'}, INV); t(s == 400, 'unknown selection kind refused')
s, d = fn('choice-record', {'kind': 'opt', 'key': 'a', 'label': 'Stage 1: $100,000 for 1%', 'amount': 100000, 'pct': 1, 'feedback': 'Looks good'}, INV); t(s == 200, 'selection recorded')
t(psql(f"select status from investors where id='{IID}'") == 'chose', 'status becomes "chose"')
s, d = fn('choice-record', {'kind': 'no', 'label': 'Not interested'}, INV); t(s == 200 and psql(f"select kind from choices where investor_id='{IID}' order by created_at desc limit 1") == 'none', '"no" is stored as none')

print('SAFE')
s, d = fn('safe-sign', {'docId': 'SAFE-X-1', 'stage': 'Stage 1', 'amount': 5000, 'version': 'cap', 'accredited': True, 'pdfBase64': pdf()}, INV); t(s == 400, 'amount below the minimum refused')
s, d = fn('safe-sign', {'docId': 'SAFE-X-1', 'stage': 'Stage 1', 'amount': 100000, 'version': 'cap', 'accredited': False, 'pdfBase64': pdf()}, INV); t(s == 400, 'must confirm investor representations')
s, d = fn('safe-sign', {'docId': 'SAFE-X-1', 'stage': 'Stage 1', 'amount': 100000, 'version': 'cap', 'accredited': True, 'terms': {'cap': 8000000, 'pct': 1.25}, 'optIdx': 0, 'pdfBase64': pdf(5000)}, INV); t(s == 200, 'SAFE signed and stored')
s, d = fn('safe-sign', {'docId': 'SAFE-X-2', 'stage': 'Stage 1', 'amount': 100000, 'version': 'cap', 'accredited': True, 'pdfBase64': pdf()}, INV); t(s == 409, 'a second SAFE is refused')
E = [m for m in mail() if m.get('kind') == 'email' and 'SAFE' in m['subject']]
t(any(m['to'] == 'ivy@example.com' and len(m['attachments']) == 2 for m in E), 'investor gets SAFE + NDA copies')
t(psql(f"select status from investors where id='{IID}'") == 'safe_signed', 'status becomes safe_signed')
t(psql(f"select terms->>'cap' from safes where investor_id='{IID}'") == '8000000', 'terms stored')

print('Documents')
s, d = fn('doc', {'kind': 'nda', 'action': 'url'}, INV); t(s == 200 and d['url'], 'investor gets a download link for their NDA')
s, d = fn('doc', {'kind': 'safe', 'action': 'email'}, INV); t(s == 200, 'investor can email themselves a SAFE copy')
s, d = fn('doc', {'kind': 'nda', 'action': 'url', 'investor': IID}, INV); t(s == 403, 'investor cannot ask for documents by someone else id')
s, d = fn('doc', {'kind': 'nda', 'action': 'url', 'investor': IID}, ADM); t(s == 200 and d['url'], 'admin gets a download link for an investor NDA')
s, d = fn('doc', {'kind': 'nda', 'action': 'url'}, None); t(s == 401, 'no link without sign-in')
INV2 = None

print('Pool code investor')
fn('investor-start', {'code': POOL[0], 'email': 'pat@example.com'}); t(not any(m.get('to') == 'pat@example.com' for m in mail()), 'pool code with no name sends nothing')
fn('investor-start', {'code': POOL[0], 'email': 'pat@example.com', 'name': 'Pat Pool'}); c2 = otp_for('pat@example.com')
s, d = call('POST', '/auth/v1/verify', {'type': 'email', 'email': 'pat@example.com', 'token': c2}); P = d['access_token']; s, d = fn('investor-claim', {}, P); t(s == 200, 'pool investor registered')
t(psql(f"select name from invites where code='{POOL[0]}'") == 'Pat Pool', 'pool code is bound to that name and email')
fn('investor-start', {'code': POOL[0], 'email': 'other@example.com', 'name': 'Other'}); t(not any(m.get('to') == 'other@example.com' for m in mail()), 'a used pool code cannot be claimed by someone else')
fn('investor-start', {'code': POOL[1], 'email': 'ivy@example.com', 'name': 'Ivy'}); t(len([m for m in mail() if m.get('kind') == 'auth-otp' and m['to'] == 'ivy@example.com']) == 2, 'an existing investor cannot take a pool code')

print('Support')
s, d = fn('ticket-create', {'name': 'Zed', 'email': 'zed@example.com', 'kind': 'signin', 'message': 'I did not get my code'}); t(s == 200 and d['id'], 'anyone can raise a ticket'); 
t(any(m.get('to') == 'zed@example.com' for m in mail()), 'receipt emailed'); t(psql("select kind from tickets where email='zed@example.com'") == 'code', 'sign-in trouble stored as kind code')
s, d = fn('ticket-create', {'name': 'Zed', 'email': 'bad', 'message': ''}); t(s == 400, 'invalid ticket refused')
s, tk = call('GET', '/rest/v1/tickets?select=id,status,message&email=eq.zed@example.com', tok=ADM); tid = tk[0]['id']; t(tk[0]['message'] == 'I did not get my code', 'admin sees the ticket')
s, d = fn('ticket-reply', {'id': tid, 'text': 'Try again now'}, INV); t(s == 403, 'investor cannot reply as admin')
s, d = fn('ticket-reply', {'id': tid, 'text': 'Try again now'}, ADM); t(s == 200 and any(m.get('to') == 'zed@example.com' and 'Re:' in m['subject'] for m in mail()), 'admin reply is emailed'); t(psql(f"select status from tickets where id='{tid}'") == 'answered', 'ticket marked answered')
s, d = call('POST', '/rest/v1/rpc/admin_set_ticket_status', {'p_id': tid, 'p_status': 'closed'}, tok=ADM); t(s in (200, 204), 'admin can close a ticket')
s, d = call('POST', '/rest/v1/rpc/admin_set_ticket_status', {'p_id': tid, 'p_status': 'closed'}, tok=INV); t(s >= 400, 'investor cannot close tickets')
s, sf = call('GET', '/rest/v1/safes?select=id', tok=ADM); s, d = call('POST', '/rest/v1/rpc/admin_set_safe_status', {'p_id': sf[0]['id'], 'p_status': 'countersigned'}, tok=ADM); t(s in (200, 204) and psql("select status from safes") == 'countersigned', 'admin can mark a SAFE countersigned')
s, d = call('POST', '/rest/v1/rpc/admin_audit', {'p_action': 'test', 'p_detail': 'x'}, tok=ADM); t(s in (200, 204), 'admin can write audit entries')
s, d = call('POST', '/rest/v1/rpc/admin_audit', {'p_action': 'test', 'p_detail': 'x'}, tok=INV); t(s >= 400, 'investor cannot write audit entries')
s, au = call('GET', '/rest/v1/audit_log?select=action', tok=ADM); t(len(au) > 3, 'audit log has entries (' + str(len(au)) + ')')
s, d = call('GET', '/rest/v1/audit_log?select=action', tok=INV); t(d == [] or s >= 400, 'investor cannot read the audit log')
s, d = call('PATCH', '/rest/v1/audit_log?action=eq.test', {'action': 'x'}, tok=ADM); t(s >= 400 or psql("select count(*) from audit_log where action='x'") == '0', 'audit log cannot be edited')
s, d = call('POST', '/rest/v1/settings', [{'key': 'calendar', 'value': [], 'is_public': True}], tok=ADM, headers={'Prefer': 'resolution=merge-duplicates,return=minimal'}); t(s in (200, 201, 204), 'admin can save settings')
s, d = call('GET', '/rest/v1/settings?select=key,value'); t(any(r['key'] == 'supportEmail' for r in d), 'anyone can read the public settings')

print('Waitlist and contact (database functions)')
s, d = call('POST', '/rest/v1/rpc/join_waitlist', {'p_name': 'W', 'p_email': 'w@example.com', 'p_age_ok': True}); t(s == 200, 'waitlist join works')
s, d = call('POST', '/rest/v1/rpc/join_waitlist', {'p_name': 'W', 'p_email': 'w@example.com', 'p_age_ok': True}); t(s == 200, 'duplicate join gives the same answer')
s, d = call('POST', '/rest/v1/rpc/join_waitlist', {'p_name': 'W', 'p_email': 'w@example.com', 'p_age_ok': False}); t(s >= 400, 'must confirm 18+')
s, d = call('GET', '/rest/v1/waitlist?select=*'); t(d == [] or s >= 400, 'public cannot read the waitlist')
s, d = call('GET', '/rest/v1/waitlist?select=email', tok=ADM); t(len(d) == 1, 'admin can read the waitlist')
s, d = call('POST', '/rest/v1/rpc/send_contact', {'p_name': 'C', 'p_email': 'c@example.com', 'p_message': 'hello'}); t(s == 200, 'contact message saved')
s, d = fn('notify', {'type': 'INSERT', 'table': 'waitlist', 'record': {'name': 'W', 'email': 'w@example.com'}}); t(s in (401, 403), 'notify refuses calls without the webhook secret')
s, d = call('POST', '/functions/v1/notify', {'type': 'INSERT', 'table': 'waitlist', 'record': {'name': 'W', 'email': 'w@example.com'}}, headers={'x-webhook-secret': 'whs'}); t(s == 200, 'notify accepts the webhook (' + str(s) + ')')

print('Revoking an invitation')
s, d = fn('admin-invite', {'action': 'revoke', 'code': CODE}, ADM); t(s == 200 and d['revoked'] == 1, 'invitation revoked')
s, d = fn('survey-record', {'answers': {'impression': 'x'}}, INV); t(s == 401, 'a revoked investor who was signed in is shut out')
fn('investor-start', {'code': CODE, 'email': 'ivy@example.com'}); t(len([m for m in mail() if m.get('kind') == 'auth-otp' and m['to'] == 'ivy@example.com']) == 2, 'a revoked investor gets no new sign-in code')
s, d = call('GET', '/rest/v1/investors?select=email&email=eq.ivy@example.com', tok=ADM); t(len(d) == 1, 'their saved record is kept for the admins')

print('Abuse limits')
r = [fn('investor-lookup', {'code': 'ABCDEFG'})[0] for _ in range(25)]; t(429 in r, 'repeated code lookups are rate limited')
r = [fn('ticket-create', {'name': 'a', 'email': 'rl@example.com', 'message': 'x'})[0] for _ in range(8)]; t(429 in r, 'repeated tickets are rate limited')
t(len(fn('health')) == 2 and fn('health')[0] == 200, 'health check')
print(f'\n{ok} passed, {bad} failed'); sys.exit(1 if bad else 0)
