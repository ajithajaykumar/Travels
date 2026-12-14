#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "Usage: $0 <path-to-backup.dump.gz.gcm> [target-db]" >&2
  exit 1
fi

BACKUP_FILE="$1"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${ROOT_DIR}/.env"
PYTHON_BIN="${ROOT_DIR}/backend/.venv/bin/python3"
if [[ ! -x "${PYTHON_BIN}" ]]; then
  PYTHON_BIN="python3"
fi

# Parse .env safely without executing values as shell code
while IFS= read -r line || [[ -n "$line" ]]; do
  [[ -z "$line" || "$line" == \#* ]] && continue
  if [[ "$line" =~ ^([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]]; then
    key="${BASH_REMATCH[1]}"
    val="${BASH_REMATCH[2]}"
    val="${val%\"}"
    val="${val#\"}"
    val="${val%\'}"
    val="${val#\'}"
    export "$key=$val"
  fi
done < "${ENV_FILE}"

TARGET_DB="${2:-${POSTGRES_DB}}"

echo "Restoring ${BACKUP_FILE} into database ${TARGET_DB}..."
if [[ "${BACKUP_FILE}" == *.gcm ]]; then
  if [[ -z "${BACKUP_ENCRYPTION_KEY:-}" ]]; then
    echo "BACKUP_ENCRYPTION_KEY must be set in .env to decrypt and authenticate ${BACKUP_FILE}." >&2
    exit 1
  fi
  "${PYTHON_BIN}" "${ROOT_DIR}/scripts/backup_crypto.py" decrypt "${BACKUP_FILE}" \
    | gunzip -c \
    | docker exec -i aurelia-postgres pg_restore -U "${POSTGRES_OWNER_USER}" -d "${TARGET_DB}" --clean --if-exists --no-owner
elif [[ "${BACKUP_FILE}" == *.enc ]]; then
  echo "Legacy unauthenticated .enc format rejected. Re-encrypt with AES-256-GCM (.gcm)." >&2
  exit 1
else
  gunzip -c "${BACKUP_FILE}" \
    | docker exec -i aurelia-postgres pg_restore -U "${POSTGRES_OWNER_USER}" -d "${TARGET_DB}" --clean --if-exists --no-owner
fi
echo "Restore complete."
