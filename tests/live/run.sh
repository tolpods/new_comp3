#!/bin/bash
# Fresh local database + stand-in Supabase, then run the flow tests. Needs Postgres 16, PostgREST, Deno (see README.md).
set -e
H=/tmp/h; mkdir -p $H; cp "$(dirname "$0")"/{gw.ts,pgrst.conf} $H/; cp "$(dirname "$0")"/stub.sql /tmp/stub.sql
pkill postgrest 2>/dev/null || true; pkill -f "deno run -A gw.ts" 2>/dev/null || true; sleep 1
bash "$(dirname "$0")/mkdb.sh" | tail -1
(cd $H && setsid nohup /tmp/tools/postgrest pgrst.conf > pgrst.log 2>&1 < /dev/null &)
(cd $H && setsid nohup /tmp/tools/deno run -A gw.ts > gw.log 2>&1 < /dev/null &)
for i in $(seq 1 40); do curl -s localhost:54321/__keys >/dev/null 2>&1 && break; sleep 1; done
python3 "$(dirname "$0")/${1:-api_flow.py}"
