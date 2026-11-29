#!/usr/bin/env bash
# Create an API token for the dev ADMIN user and save it to .env as
# FILEBROWSER_ADMIN_TOKEN. Only test setup / cleanup uses this token; the MCP
# server itself uses the non-admin FILEBROWSER_TOKEN (create-test-user.sh).
# Run inside the dev container:
#   docker compose exec dev ./dev/scripts/create-token.sh [token-name] [days] [permissions]
# permissions: comma-separated global permissions for the token (default "api,share").
set -euo pipefail
cd "$(dirname "$0")/../.."
# shellcheck source=dev/scripts/lib.sh
source dev/scripts/lib.sh

NAME="${1:-mcp-admin-$(date +%Y%m%d%H%M%S)}"
DAYS="${2:-30}"
PERMS="${3:-api,share}"

read_admin_credentials
JWT="$(login "$ADMIN_USER" "$ADMIN_PASS")"
AUTH="$(header_file admin-auth "Authorization: Bearer $JWT")"

TOKEN="$(fb_request POST "/api/auth/token?name=$(enc "$NAME")&days=$DAYS&permissions=$(enc "$PERMS")" "$AUTH" \
  | jq -r '.token // empty')"
if [[ -z "$TOKEN" ]]; then
  echo "error: /api/auth/token did not return a token" >&2
  exit 1
fi

save_env FILEBROWSER_ADMIN_TOKEN "$TOKEN"

echo "Created admin API token \"$NAME\" (permissions: $PERMS, valid for $DAYS days) and saved it to .env (FILEBROWSER_ADMIN_TOKEN)."
echo "Recreate the dev container to load it: docker compose up -d dev"
