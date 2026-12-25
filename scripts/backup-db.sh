#!/usr/bin/env bash
# Encrypted MongoDB backup, checked by restoring it into a throwaway database.
#
#   BACKUP_MONGODB_URI=... BACKUP_PASSPHRASE=... scripts/backup-db.sh out.archive.gz.gpg
#
# Needs docker and gpg. The dump is encrypted as it streams, so readable data is never written to disk.
set -euo pipefail

out="${1:?Usage: backup-db.sh <output file>}"
: "${BACKUP_MONGODB_URI:?Set BACKUP_MONGODB_URI (with the database name in it)}"
: "${BACKUP_PASSPHRASE:?Set BACKUP_PASSPHRASE}"
if [ "${#BACKUP_PASSPHRASE}" -lt 20 ]; then
  echo "BACKUP_PASSPHRASE must be at least 20 characters" >&2
  exit 1
fi

image="mongo:7.0"
export BACKUP_MONGODB_URI

# Sign-in codes, sessions and rate limits are short-lived, so they are left out. After a restore,
# people sign in again.
docker run --rm --network host -e BACKUP_MONGODB_URI "$image" bash -c '
  mongodump --uri="$BACKUP_MONGODB_URI" --archive --gzip \
    --excludeCollection=otpchallenges \
    --excludeCollection=refreshtokens \
    --excludeCollection=ratelimitbuckets' |
  gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-fd 3 \
    --symmetric --cipher-algo AES256 --output "$out" 3<<<"$BACKUP_PASSPHRASE"

# A backup only counts if it restores: decrypt it, load it, and count the donors.
check="$(docker run -d --rm "$image")"
trap 'docker rm -f "$check" >/dev/null' EXIT
for _ in $(seq 1 30); do
  docker exec "$check" mongosh --quiet --eval 'db.runCommand({ ping: 1 }).ok' >/dev/null 2>&1 && break
  sleep 1
done
gpg --batch --quiet --pinentry-mode loopback --passphrase-fd 3 --decrypt "$out" 3<<<"$BACKUP_PASSPHRASE" |
  docker exec -i "$check" mongorestore --quiet --archive --gzip
donors="$(docker exec "$check" mongosh --quiet --eval '
  const names = db.adminCommand({ listDatabases: 1 }).databases.map((d) => d.name);
  const total = names
    .filter((n) => !["admin", "config", "local"].includes(n))
    .reduce((sum, n) => sum + db.getSiblingDB(n).donors.countDocuments(), 0);
  print(total);')"
if ! [ "$donors" -gt 0 ] 2>/dev/null; then
  echo "The backup restored without any donors, so it can't be trusted" >&2
  exit 1
fi
echo "Backup restores correctly ($(du -h "$out" | cut -f1) encrypted)"
