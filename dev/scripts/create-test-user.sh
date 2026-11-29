#!/usr/bin/env bash
# Create (or recreate) the two non-admin test users on the dev FileBrowser and
# save their API tokens to .env.
#
#   mcp-tester  -> FILEBROWSER_TOKEN          (the token the MCP server uses)
#     fixtures: view, download / scratch: view, download, modify, create, delete
#     global  : api, share
#   mcp-limited -> FILEBROWSER_LIMITED_TOKEN  (for permission-error tests)
#     fixtures: view, download / scratch: view, download, modify, create (no delete)
#     global  : api only (no share)
#
# Passwords are random, used once to create the tokens, and not saved.
#
# Run inside the dev container:
#   docker compose exec dev ./dev/scripts/create-test-user.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
# shellcheck source=dev/scripts/lib.sh
source dev/scripts/lib.sh

read_admin_credentials
ADMIN_JWT="$(login "$ADMIN_USER" "$ADMIN_PASS")"
# User management also needs the admin's own password in X-Password.
ADMIN_H="$(header_file admin "Authorization: Bearer $ADMIN_JWT" "X-Password: $(enc "$ADMIN_PASS")")"

# create_user NAME SCRATCH_DELETE(true|false) GLOBAL_SHARE(true|false) TOKEN_PERMS ENV_KEY
create_user() {
  local name=$1 del=$2 share=$3 perms=$4 key=$5
  local pass body user_jwt user_h token
  pass="test-$(head -c 18 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 24)"

  # Recreate the user so its permissions always match this script.
  fb_request DELETE "/api/users?username=$name" "$ADMIN_H" >/dev/null 2>&1 || true

  # The password reaches jq through the environment, not argv.
  body="$FB_TMP/user-$name.json"
  U_NAME="$name" U_PASS="$pass" U_DEL="$del" U_SHARE="$share" jq -n '{
    which: [],
    data: {
      username: env.U_NAME,
      password: env.U_PASS,
      permissions: {api: true, share: (env.U_SHARE == "true"), admin: false, realtime: false},
      scopes: [
        {name: "fixtures", scope: "/", permissions: {view: true, download: true, modify: false, create: false, delete: false}},
        {name: "scratch",  scope: "/", permissions: {view: true, download: true, modify: true, create: true, delete: (env.U_DEL == "true")}}
      ]
    }
  }' > "$body"
  fb_request POST "/api/users" "$ADMIN_H" "$body" >/dev/null

  user_jwt="$(login "$name" "$pass")"
  user_h="$(header_file "auth-$name" "Authorization: Bearer $user_jwt")"
  token="$(fb_request POST "/api/auth/token?name=mcp-test&days=30&permissions=$(enc "$perms")" "$user_h" \
    | jq -r '.token // empty')"
  if [[ -z "$token" ]]; then
    echo "error: failed to create a token for $name" >&2
    exit 1
  fi
  save_env "$key" "$token"
  echo "Created test user \"$name\" and saved its token to .env ($key)."
}

create_user mcp-tester  true  true  "api,share" FILEBROWSER_TOKEN
create_user mcp-limited false false "api"       FILEBROWSER_LIMITED_TOKEN

# Remove keys written by older versions of the dev scripts.
grep -v -e '^FILEBROWSER_TEST_PASSWORD=' -e '^FILEBROWSER_TEST_TOKEN=' .env > .env.tmp || true
mv .env.tmp .env
chmod 600 .env

echo "Recreate the dev container to load the tokens: docker compose up -d dev"
