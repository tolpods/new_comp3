# Going live: click-by-click

Nothing here needs you to paste a secret into chat. Secrets are typed only into the Supabase / Resend / Replit screens named below, or into a local file that is never uploaded.

What is already done for you: the site, the database design, 17 server functions, the investor portal and admin screens wired to them, and tests (see part 5).
What only you can do: create the accounts, run the SQL, deploy the functions, and point the email domain.

## Part 1: upload v28 (same as always)
Unzip `tolpods-complete-v28.zip` → GitHub Desktop → repository `new_comp2` → Show in Explorer → delete everything except the hidden `.git` → paste the contents of `tolpod-web` → summary "Tolpods site v28" → Commit to main → Push origin.

Until part 3 is finished the investor and admin pages show their sign-in screens but sign-in will not work. The home page, waitlist and contact form are unaffected.

## Part 2: Supabase dashboard (project tolpods-dev)
1. **SQL Editor → New query →** paste the whole file `supabase/migrations/0004_live.sql` → choose **Run without RLS** (it creates no tables). Expect "Success".
2. **Authentication → Sign In / Providers → Email:** Enable, "Confirm email" on, **Email OTP Length 6**. Under **Multi-Factor**, TOTP must be enabled (it is by default).
3. **Authentication → Emails → Templates:** open **Confirm sign up** and **Magic Link**. In both, the body must show the code. Replace the body with:

       <h2>Your Tolpods sign-in code</h2>
       <p>Enter this code to continue:</p>
       <p style="font-size:28px;letter-spacing:6px"><b>{{ .Token }}</b></p>
       <p>It expires in 10 minutes. If you did not ask for it, ignore this email.</p>
4. **Authentication → URL Configuration:** Site URL = `https://tolpods.github.io/new_comp2/` ; add the same address and your Replit address under Redirect URLs.
5. **Project Settings → Authentication → SMTP Settings → Enable custom SMTP** (needed: the built-in sender allows only a few emails an hour). Host `smtp.resend.com`, port `465`, username `resend`, password = your Resend API key (typed here only), sender `investors@tolpods.com`. This needs the domain verified in Resend first (part 4).
6. **Authentication → Rate Limits:** leave the defaults; our functions add their own limits.

## Part 3: deploy the server functions (on your Windows PC)
Needs Node.js (nodejs.org, the "LTS" installer). This installs nothing else: the Supabase tool is run with `npx`.

1. In File Explorer open the `tolpod-web` folder, click the address bar, type `powershell`, press Enter.
2. `npx supabase login` (a browser tab opens; approve).
3. `npx supabase link --project-ref zpprvnxjzfrpkyxuilvp`
4. Create a file `supabase\.env.secrets` in Notepad (it is git-ignored, never uploaded) with these lines, filling the right-hand side yourself:

       RESEND_API_KEY=
       EMAIL_FROM=Tolpods <investors@tolpods.com>
       SITE_URL=https://tolpods.github.io
       SITE_PATH=/new_comp2
       ALLOWED_ORIGINS=https://tolpods.github.io,https://YOUR-REPLIT-ADDRESS
       NOTIFY_TO=your-team@tolpods.com
       WEBHOOK_SECRET=(make up a long random string)

   `ALLOWED_ORIGINS` are origins only (no path). Add `https://tolpods.com,https://www.tolpods.com` once the new site moves there.
5. `npx supabase secrets set --env-file supabase\.env.secrets`
6. `npx supabase functions deploy`
7. Check: open `https://zpprvnxjzfrpkyxuilvp.supabase.co/functions/v1/health` in a browser tab; the page may say "method not allowed" (it answers POST). A 404 means the deploy did not work.
8. **Database → Webhooks → Create:** table `waitlist`, event Insert, type "Supabase Edge Functions", function `notify`, add header `x-webhook-secret` with the same `WEBHOOK_SECRET`. Repeat for table `contact_messages`.
9. **SQL Editor:** run `supabase/admin_seed.sql` after putting the real admin emails in it (KJ, Mahesh, Yashwanth). Only these emails can ever sign in to the admin.

## Part 4: Resend (email)
1. resend.com → Domains → Add `tolpods.com` → add the DNS records it shows at wherever tolpods.com's DNS is managed (this is the step I need you to tell me about: where is that?).
2. API Keys → Create (sending access only). Put it in `.env.secrets` (part 3) and in Supabase SMTP (part 2). Never in chat.

## Part 5: Replit (static site with the security headers)
Replit's plain static deployment cannot set security headers. Use the small server in the project: deployment type **Autoscale** (or Reserved VM), run command `node server.mjs`, nothing to install. It serves only the public pages and adds the same headers as `_headers`. Check it afterwards at securityheaders.com. (Cloudflare Pages is a free alternative that reads `_headers` itself.)

## Part 6: test it live (30 minutes)
Do these in order; tick each.
- [ ] Waitlist form on the home page: submit; row appears in Supabase → Table Editor → waitlist; team email arrives.
- [ ] Contact form: same.
- [ ] `/investors/admin.html`: your admin email → code email arrives within a minute → enter it → scan the QR with an authenticator app → enter its code → you are in. Sign out and in again (this time it only asks for the app code).
- [ ] Invite yourself with a second email: invitation email arrives, the link fills the code; sign in; the code email arrives.
- [ ] Details, NDA (draw a signature on your phone too), the presentation, the final slide, survey, SAFE. After each of NDA and SAFE the emails arrive with PDFs that open.
- [ ] Dashboard: the row, the PDF download buttons, mark SAFE countersigned, the Activity tab.
- [ ] "Trouble with your code?" from the sign-in page → receipt email → reply from the Support inbox → reply email arrives.
- [ ] Revoke the test invitation; confirm that investor can no longer sign in.
- [ ] Try a wrong code 6 times; confirm you are slowed down, not locked out forever.
- [ ] Open the browser console on each page: no red errors.

## What the automated tests cover and do not
Covered (106 + 50 checks, `tests/live`): every server function, the database permission rules, two-factor gating, locked details after the NDA, revoke, rate limits, and the real pages end to end in Chromium including PDF creation, downloads and the Content-Security-Policy.
Not covered (needs the real services, so only part 6 can prove it): email delivery and spam placement, Supabase's own sign-in and token timing, real authenticator apps, CORS from your real addresses, Replit headers, phones, and anything on a real network.
Before real investors: lawyer review of the NDA, SAFE and legal pages (they are drafts), Supabase Pro for daily backups, and one real restore rehearsal (docs/ROLLBACK_AND_BACKUPS.md).
