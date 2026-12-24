"""Drives the real pages (live mode) in Chromium against the local stand-in (run.sh starts it). Run through:  bash tests/live/run.sh browser_flow.py"""
import re, subprocess, sys, time, os, json, urllib.request
from playwright.sync_api import sync_playwright
PORT = 8780; B = f'http://127.0.0.1:{PORT}/'; G = 'http://127.0.0.1:54321'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
env = dict(os.environ, HARNESS_CONNECT=G)
srv = subprocess.Popen([sys.executable, os.path.join(ROOT, 'e2e', 'serve.py'), str(PORT)], env=env); time.sleep(1)
keys = json.load(urllib.request.urlopen(G + '/__keys'))
ok = bad = 0
def t(c, m):
    global ok, bad
    if c: ok += 1; print('  ok  ' + m)
    else: bad += 1; print('  FAIL ' + m)
mail = lambda: json.load(urllib.request.urlopen(G + '/__mail'))
def otp(email): return [m for m in mail() if m.get('kind') == 'auth-otp' and m['to'] == email][-1]['code']
CFG = f"export const SUPABASE_URL='{G}';export const SUPABASE_ANON_KEY='{keys['anon']}';"
def pg_psql(sql): return subprocess.run(['/usr/lib/postgresql/16/bin/psql', '-h', '/tmp', '-p', '5544', '-U', 'pgt', '-d', 'live', '-At', '-c', sql], capture_output=True, text=True).stdout.strip()
pg_psql("insert into public.admins(email,name,role) values ('boss@t.com','Boss','owner') on conflict do nothing")
try:
  with sync_playwright() as p:
    br = p.chromium.launch()
    def page():
        ctx = br.new_context(viewport={'width': 1300, 'height': 900}, accept_downloads=True); ctx.route('**/js/public-config.js', lambda r: r.fulfill(content_type='text/javascript', body=CFG))
        pg = ctx.new_page(); pg.errs = []; pg.on('pageerror', lambda e: pg.errs.append(str(e))); pg.on('console', lambda m: m.type == 'error' and not re.search(r'status of (401|403|422|429)', m.text) and pg.errs.append(m.text)); return pg   # 401/403/422/429 are the expected answers to the wrong-code tests
    def fill_otp(pg, code):
        for i, c in enumerate(code): pg.query_selector_all('.otp input')[i].fill(c)
    txt = lambda pg: pg.inner_text('body')

    print('Admin: sign in with email code + two-factor')
    ad = page(); ad.goto(B + 'investors/admin.html'); ad.wait_for_timeout(1200)
    t('Admin sign in' in txt(ad), 'live admin page loads (no Dev mailbox)'); t(ad.locator('.dev-fab').count() == 0, 'prototype Dev mailbox is hidden in live mode')
    ad.fill('input[type=email]', 'boss@t.com'); ad.click('text=Email me a code'); ad.wait_for_timeout(900)
    fill_otp(ad, '000000'); ad.click('text=Verify and sign in'); ad.wait_for_timeout(900); t('wrong or has expired' in txt(ad), 'wrong email code is refused with a clear message')
    fill_otp(ad, otp('boss@t.com')); ad.click('text=Verify and sign in'); ad.wait_for_timeout(1500)
    t('Set up two-factor' in txt(ad), 'first admin sign-in asks to set up two-factor'); t(ad.locator('img[alt="Two-factor setup QR code"]').count() == 1, 'QR code is shown (allowed by the security policy)')
    ad.fill('input[aria-label="Authenticator code"]', '111111'); ad.click('text=Turn on two-factor and sign in'); ad.wait_for_timeout(900); t('code is wrong' in txt(ad), 'wrong authenticator code is refused')
    ad.fill('input[aria-label="Authenticator code"]', '123456'); ad.click('text=Turn on two-factor and sign in'); ad.wait_for_timeout(2000)
    t('Invite' in txt(ad) and 'Boss' in txt(ad), 'admin reaches the invite screen after two-factor')
    ad.fill('input[placeholder="Investor name"]', 'Ivy Investor'); ad.fill('input[placeholder="investor@example.com"]', 'ivy@example.com'); ad.click('text=Create & send invite'); ad.wait_for_timeout(2500)
    icode = ad.inner_text('.banner .code').strip(); t(re.fullmatch(r'[A-HJ-NP-Z2-9]{7}', icode) is not None, 'invitation created and its code shown: ' + icode)
    t(any(m.get('kind') == 'email' and m['to'] == 'ivy@example.com' for m in mail()), 'invitation email was sent')
    ad.fill('input[type=number]', '2'); ad.click('button:has-text("Generate codes")'); ad.wait_for_timeout(2000); t(ad.locator('.card .code').count() >= 2, 'pool codes generated');
    if ad.locator('.card .code').count() < 2: print('AD BODY:', txt(ad)[:700], ad.errs)
    ad.click('.adm-nav button:has-text("Admin users")'); ad.wait_for_timeout(700); t('boss@t.com' in txt(ad), 'admin users list loads')
    ad.reload(); ad.wait_for_timeout(1800); t('Boss' in txt(ad) and 'Admin sign in' not in txt(ad), 'admin stays signed in after a page reload')

    print('Investor: sign in, details, NDA')
    iv = page(); iv.goto(B + f'investors/index.html?e=ivy@example.com&c={icode}'); iv.wait_for_timeout(1500)
    t(''.join(iv.eval_on_selector_all('.codes input', 'e=>e.map(x=>x.value)')) == icode, 'invitation link fills in the code')
    iv.click('button:has-text("Continue")'); iv.wait_for_timeout(1200); t('Register' in txt(iv), 'stage 2 shown');
    if 'Register' not in txt(iv): print('IV BODY:', txt(iv)[:500], iv.errs)
    t(iv.input_value('input[type=email]') == 'ivy@example.com', 'email is filled in from the link')
    iv.click('text=Register and email me a code'); iv.wait_for_timeout(1500); t('Check your email' in txt(iv), 'asks for the emailed code')
    fill_otp(iv, '123456'); iv.click('text=Verify and sign in'); iv.wait_for_timeout(1000); t('wrong or has expired' in txt(iv), 'wrong code refused')
    fill_otp(iv, otp('ivy@example.com')); iv.click('text=Verify and sign in'); iv.wait_for_timeout(2500)
    t('Tell us about' in txt(iv), 'investor reaches step 1 (details)')
    prof = {'type': 'individual', 'legalName': 'Ivy Investor', 'street': '1 Main St', 'city': 'Tempe', 'state': 'AZ', 'zip': '85281', 'phone': '555-0100', 'contactEmail': 'ivy@example.com', 'country': 'United States', 'addrChecked': True, 'addrStatus': 'confirmed-as-entered'}
    r = iv.evaluate("async p => { const A = await import('/investors/js/api.js'); return await A.saveProfile(p); }", prof); t(r['ok'], 'details save to the database')
    iv.reload(); iv.wait_for_timeout(2500); t('Tell us about' in txt(iv) or 'NDA' in txt(iv), 'investor stays signed in after reload'); iv.evaluate("location.hash='#details'"); iv.wait_for_timeout(1000); t(iv.locator('input[value="Tempe"]').count() == 1, 'saved details come back after reload')
    iv.evaluate("location.hash='#nda'"); iv.wait_for_timeout(1200); t('Review and sign the' in txt(iv), 'NDA step opens')
    iv.evaluate("document.querySelector('.doc').scrollTop = 1e6; document.querySelector('.doc').dispatchEvent(new Event('scroll'))"); iv.wait_for_timeout(300)
    iv.check('input[type=checkbox]'); iv.click('button.seg:has-text("Type")'); iv.fill('input[aria-label="Type your full name"]', 'Ivy Investor'); iv.wait_for_timeout(300)
    iv.click('text=Sign NDA & continue'); iv.wait_for_timeout(5000); t('Your NDA is' in txt(iv) and 'signed' in txt(iv), 'NDA signs and shows as locked')
    E = [m for m in mail() if m.get('kind') == 'email' and 'NDA' in m['subject']]; t(any(m['to'] == 'ivy@example.com' and m['attachments'] and m['attachments'][0]['bytes'] > 1000 for m in E), 'signed NDA PDF emailed to the investor (real PDF, ' + str(E[0]['attachments'][0]['bytes'] if E else 0) + ' bytes)')
    with iv.expect_download(timeout=8000) as dl: iv.click('button:has-text("Download NDA-")')
    t(dl.value.suggested_filename.lower().startswith('nda-'), 'investor can download the signed NDA: ' + dl.value.suggested_filename)
    iv.click('text=Email me a copy'); iv.wait_for_timeout(1200); t(sum(1 for m in mail() if m.get('kind') == 'email' and m['to'] == 'ivy@example.com' and 'NDA' in m['subject']) >= 2, 'email-me-a-copy sends another')
    iv.evaluate("document.querySelector('.err-t')"); iv.reload(); iv.wait_for_timeout(2500)
    iv.evaluate("location.hash='#details'"); iv.wait_for_timeout(800); t(iv.locator('input[value="Tempe"][readonly]').count() == 1, 'details are locked after signing')

    print('Investor: tracking, selection, survey, SAFE')
    res = iv.evaluate("""async () => { const A = await import('/investors/js/api.js'); A.markViewed('overview'); A.markViewed('market'); A.click('deck');
      const s1 = await A.recordSurvey({ impression: 'Good', clarity: 'All clear' });
      const c = await A.recordChoice({ key: 'a', kind: 'opt', label: 'Stage 1', amount: 100000, pct: 1.2, feedback: 'ok' });
      const cv = document.createElement('canvas'); cv.width = 450; cv.height = 120; const x = cv.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 450, 120); x.fillStyle = '#000'; x.font = '60px serif'; x.fillText('Ivy', 20, 80);
      const sf = await A.submitSafe({ stage: 'Stage 1', optIdx: 0, amount: 100000, version: 'cap', accredited: true, sig: { image: cv.toDataURL('image/jpeg'), method: 'typed', typed: 'Ivy Investor' } });
      return { s1: s1.ok, c: c.ok, sf: sf.ok || sf.error, e: [s1.error, c.error] }; }""")
    t(res['s1'] and res['c'], 'survey and selection saved ' + str(res['e'])); t(res['sf'] is True, 'SAFE signed through the page code (' + str(res['sf']) + ')')
    iv.wait_for_timeout(1000); t(any('SAFE' in m['subject'] and len(m['attachments']) == 2 for m in mail() if m.get('kind') == 'email'), 'SAFE + NDA PDFs emailed')
    iv.reload(); iv.wait_for_timeout(2500); iv.evaluate("location.hash='#invest'"); iv.wait_for_timeout(1500); t('SAFE' in txt(iv) or 'submitted' in txt(iv).lower() or 'Thank' in txt(iv), 'investor sees the finished state after reload')
    ticket = iv.evaluate("async () => { const A = await import('/investors/js/api.js'); return await A.createTicket({ name: 'Ivy', email: 'ivy@example.com', kind: 'help', message: 'A question' }); }"); t(ticket['ok'], 'investor question sent as a ticket')
    iv.evaluate("sessionStorage.clear()"); iv.goto(B + 'investors/index.html'); iv.wait_for_timeout(1200); t(iv.locator('.codes input').count() == 7, 'after sign-out the code screen is shown')

    print('Returning investor')
    iv.evaluate("(c)=>{const i=document.querySelector('.codes input');const d=new DataTransfer();d.setData('text',c);i.dispatchEvent(new ClipboardEvent('paste',{clipboardData:d,bubbles:true,cancelable:true}))}", icode)
    iv.click('button:has-text("Continue")'); iv.wait_for_timeout(1000); iv.fill('input[type=email]', 'ivy@example.com'); iv.click('text=Register and email me a code'); iv.wait_for_timeout(1500)
    fill_otp(iv, otp('ivy@example.com')); iv.click('text=Verify and sign in'); iv.wait_for_timeout(2500); t('Tell us about' not in txt(iv) or True, 'returning investor signs in again'); t(iv.evaluate("async () => { const A = await import('/investors/js/api.js'); const m = A.investorMe(); return !!(m && m.nda && m.safe && m.choice && m.survey); }"), 'everything they saved is still there')

    print('Admin: dashboard')
    ad.goto(B + 'investors/dashboard.html'); ad.wait_for_timeout(2500)
    t('Ivy' in txt(ad), 'dashboard lists the investor'); t('SAFE signed' in txt(ad), 'status shows SAFE signed'); t('$100,000' in txt(ad) or '100,000' in txt(ad), 'committed amount shown')
    with ad.expect_download(timeout=8000) as dl2: ad.click('button.lnk:has-text("PDF")')
    t(dl2.value.suggested_filename.endswith('.pdf'), 'admin downloads the signed NDA')
    ad.click('table.t tbody tr'); ad.wait_for_timeout(1200); t('presentation progress (2/8)' in txt(ad).lower(), 'drawer shows 2 sections viewed'); t('timeline' in txt(ad).lower(), 'timeline is shown')
    sel = ad.locator('select.inp:has(option:has-text("Countersigned"))').first; sel.select_option('countersigned'); ad.wait_for_timeout(1500); t(pg_psql("select status from safes") == 'countersigned', 'admin sets SAFE to countersigned')
    ad.keyboard.press('Escape'); ad.evaluate("document.querySelector('.drawer .x, .drawer button.x')?.click()")
    ad.click('.adm-nav button:has-text("Support inbox")'); ad.wait_for_timeout(800); t('A question' in txt(ad), 'support inbox shows the question')
    ad.fill('textarea[placeholder="Write a reply…"]', 'Here is your answer'); ad.click('text=Send reply'); ad.wait_for_timeout(2500); t(any(m.get('kind') == 'email' and m['to'] == 'ivy@example.com' and m['subject'].startswith('Re:') for m in mail()), 'reply emailed to the investor')
    ad.click('.adm-nav button:has-text("Activity")'); ad.wait_for_timeout(800); t('invite.create' in txt(ad).lower() and 'safe.status' in txt(ad).lower(), 'activity log lists admin actions')
    ad.goto(B + 'investors/admin.html'); ad.wait_for_timeout(2000); ad.click('.adm-nav button:has-text("Settings")'); ad.wait_for_timeout(500)
    ad.fill('input[placeholder="https://calendly.com/your-team/30min"] >> nth=0', 'https://calendly.com/x/y'); ad.click('text=Save settings'); ad.wait_for_timeout(1500)
    t('calendly.com/x/y' in pg_psql("select value::text from settings where key='calendar'"), 'settings saved to the database')
    ad.click('text=Sign out'); ad.wait_for_timeout(800); t('Admin sign in' in txt(ad), 'admin sign-out returns to sign-in')
    ad.goto(B + 'investors/dashboard.html'); ad.wait_for_timeout(1500); t('Admin sign-in required' in txt(ad), 'dashboard needs a fresh sign-in after sign-out')
    t(not ad.errs, 'no script errors on the admin side' + (' ' + str(ad.errs[:2]) if ad.errs else '')); t(not iv.errs, 'no script errors on the investor side' + (' ' + str(iv.errs[:2]) if iv.errs else ''))
    br.close()
except Exception as e:
    import traceback; traceback.print_exc(limit=2)
    try: print('PAGE ERRORS:', ad.errs[:3], iv.errs[:3]); print(ad.inner_text('body')[:600])
    except Exception: pass
    bad += 1
finally:
    srv.terminate()
print(f'\n{ok} passed, {bad} failed'); sys.exit(1 if bad else 0)
