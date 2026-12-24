set -e
B=/usr/lib/postgresql/16/bin; P="$B/psql -h /tmp -p 5544 -U pgt -q -v ON_ERROR_STOP=1"
$B/psql -h /tmp -p 5544 -U pgt -d postgres -q -c "drop database if exists live" -c "create database live"
$P -d live -f /tmp/stub.sql
cd /mnt/user-data/outputs/tolpod-web/supabase
for f in migrations/0001_schema.sql migrations/0002_security.sql migrations/0003_storage.sql migrations/0004_live.sql; do $P -d live -f $f; done
$P -d live -c "grant all on all tables in schema public to service_role; grant all on all functions in schema public to service_role; grant all on all sequences in schema public to service_role;"
echo db-ready
