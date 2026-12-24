# Live-backend tests (local)

These run the **real** server functions and the **real** database rules on your own machine, with a small stand-in for Supabase
(`gw.ts`: sign-in codes, two-factor, file storage, email capture). They prove our code works; they cannot prove the hosted services
(email delivery, Supabase's own sign-in, your DNS) are set up, which is what `docs/DEPLOY_LIVE.md` part 5 is for.

Needs: Postgres 16, PostgREST, Deno, Playwright (the paths in `run.sh` and `mkdb.sh` are for the build machine; adjust them).

    bash tests/live/run.sh                   # 106 checks: functions + row-level security, no browser
    bash tests/live/run.sh browser_flow.py   # 50 checks: the real pages in Chromium (admin sign-in with two-factor, investor, NDA, SAFE, dashboard)
