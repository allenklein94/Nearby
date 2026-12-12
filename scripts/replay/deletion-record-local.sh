#!/bin/bash
# Runs deletion-record-local.js (see there). LOCAL ONLY: DB=<KEEP=1 replay container at 20270465>, default nearby-replay.
# The outside store = Supabase's real Storage API S3 endpoint, in its OWN database (deletionstore) so losing the live
# database doesn't touch it. Made-up local keys; nothing reaches staging or production.
set -euo pipefail
DB=${DB:-nearby-replay}; W=$(cd "$(dirname "$0")/../.." && pwd); IMG=${STORAGE_IMAGE:-supabase/storage-api:v1.11.13}
NET=$(docker inspect -f '{{range $k,$v := .NetworkSettings.Networks}}{{$k}}{{end}}' "$DB")
IP=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$DB")
P() { docker exec -i -e PGPASSWORD=postgres "$DB" psql -h localhost -U supabase_admin -d "${1:-postgres}" -XAtq -v ON_ERROR_STOP=1; }
docker rm -f nearby-delstore >/dev/null 2>&1 || true
echo "drop database if exists deletionstore" | P; echo "create database deletionstore" | P
echo "alter role supabase_storage_admin with password 'postgres'; grant all on database deletionstore to supabase_storage_admin; alter role supabase_storage_admin in database deletionstore set search_path = storage; alter database deletionstore set search_path = storage, public" | P
echo "create schema if not exists storage authorization supabase_storage_admin" | P deletionstore
# the service runs each request as service_role and skips role setup (DB_INSTALL_ROLES=false): give it the schema + tables
echo "grant usage on schema storage to service_role; alter default privileges for role supabase_storage_admin in schema storage grant all on tables to service_role; alter default privileges for role supabase_storage_admin in schema storage grant all on sequences to service_role" | P deletionstore
SECRET=local-deletion-store-$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')
jwt() { node -e "const c=require('crypto');const s=process.argv[1];const h=Buffer.from(JSON.stringify({alg:'HS256',typ:'JWT'})).toString('base64url');const b=Buffer.from(JSON.stringify({role:process.argv[2],iat:Math.floor(Date.now()/1e3),exp:Math.floor(Date.now()/1e3)+86400})).toString('base64url');console.log(h+'.'+b+'.'+c.createHmac('sha256',s).update(h+'.'+b).digest('base64url'))" "$SECRET" "$1"; }
AK=localkey$(od -An -N6 -tx1 /dev/urandom | tr -d ' \n'); SK=$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')
docker rm -f nearby-delstore >/dev/null 2>&1 || true
trap 'docker rm -f nearby-delstore >/dev/null 2>&1 || true' EXIT   # also on a failed setup
docker run -d --name nearby-delstore --network "$NET" -e ANON_KEY="$(jwt anon)" -e SERVICE_KEY="$(jwt service_role)" \
  -e AUTH_JWT_SECRET="$SECRET" -e PGRST_JWT_SECRET="$SECRET" -e DATABASE_URL="postgres://supabase_storage_admin:postgres@$IP:5432/deletionstore" \
  -e STORAGE_BACKEND=file -e FILE_STORAGE_BACKEND_PATH=/var/lib/storage -e TENANT_ID=stub -e REGION=local -e GLOBAL_S3_BUCKET=stub \
  -e S3_PROTOCOL_ACCESS_KEY_ID="$AK" -e S3_PROTOCOL_ACCESS_KEY_SECRET="$SK" -e DATABASE_SEARCH_PATH=storage -e ENABLE_IMAGE_TRANSFORMATION=false -e DB_INSTALL_ROLES=false "$IMG" >/dev/null
for i in $(seq 1 60); do docker logs nearby-delstore 2>&1 | grep -q 'Started Successfully' && break; sleep 2; done
docker logs nearby-delstore 2>&1 | grep -q 'Started Successfully' || { docker logs nearby-delstore 2>&1 | tail -15; exit 1; }
SIP=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' nearby-delstore)
for i in $(seq 1 120); do  # the Storage API migrates its own schema after it starts listening
  curl -sf -X POST "http://$SIP:5000/bucket" -H "Authorization: Bearer $(jwt service_role)" -H 'Content-Type: application/json' -d '{"name":"deletion-record","public":false}' >/dev/null 2>&1 && break
  sleep 2; [ $i = 120 ] && { echo "bucket not created"; docker logs nearby-delstore 2>&1 | tail -20; exit 1; }
done
export DB W NEARBY_PG_MODULE=${NEARBY_PG_MODULE:-/workspaces/.nearby-verify/pgmod/node_modules/pg}
export LIVE_URL=postgres://supabase_admin:postgres@$IP:5432/postgres ADMIN_URL=postgres://supabase_admin:postgres@$IP:5432/postgres
export DELETION_RECORD_KEY=$(head -c 32 /dev/urandom | base64) DELETION_STORE_ENDPOINT=http://$SIP:5000/s3 DELETION_STORE_REGION=local
export DELETION_STORE_BUCKET=deletion-record DELETION_STORE_ACCESS_KEY_ID=$AK DELETION_STORE_SECRET_ACCESS_KEY=$SK
rc=0; node "$W/scripts/replay/deletion-record-local.js" || rc=$?
docker rm -f nearby-delstore >/dev/null 2>&1 || true; echo "drop database if exists deletionstore" | P
exit $rc
