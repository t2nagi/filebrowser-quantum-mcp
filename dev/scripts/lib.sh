# shellcheck shell=bash
# Shared helpers for the dev scripts. Source this file; do not run it.
#
# Secrets (passwords, JWTs) are passed to curl through files in a private temp
# directory, never on the command line, so they do not show up in `ps`.
# On failure only the HTTP status is printed, never the response body.

set -euo pipefail
umask 077

BASE_URL="${FILEBROWSER_URL:-http://filebrowser}"
CONFIG="dev/filebrowser/config.yaml"

FB_TMP="$(mktemp -d)"
cleanup() { rm -rf "$FB_TMP"; rm -f .env.tmp; }
trap cleanup EXIT

# URL-encode a value. The value goes through an environment variable, not argv,
# so it does not show up in `ps` (environment variables are readable only by the
# same user).
enc() { V="$1" jq -rn 'env.V|@uri'; }

# Read the throwaway admin credentials from the dev config.
read_admin_credentials() {
  ADMIN_USER="$(sed -n 's/^ *adminUsername: *"\(.*\)"/\1/p' "$CONFIG")"
  ADMIN_PASS="$(sed -n 's/^ *adminPassword: *"\(.*\)"/\1/p' "$CONFIG")"
  if [[ -z "$ADMIN_USER" || -z "$ADMIN_PASS" ]]; then
    echo "error: could not read admin credentials from $CONFIG" >&2
    exit 1
  fi
}

# fb_request METHOD PATH HEADER_FILE [BODY_FILE]
# Prints the response body on 2xx; otherwise prints the status and fails.
fb_request() {
  local method=$1 path=$2 headers=$3 body=${4:-}
  local out="$FB_TMP/response" code
  local args=(-sS -o "$out" -w '%{http_code}' -X "$method" -H "@$headers")
  if [[ -n "$body" ]]; then
    args+=(-H "Content-Type: application/json" --data-binary "@$body")
  fi
  code="$(curl "${args[@]}" "$BASE_URL$path")"
  if [[ "$code" != 2* ]]; then
    echo "error: $method ${path%%\?*} returned HTTP $code" >&2
    return 1
  fi
  cat "$out"
}

# header_file NAME LINE... : write header lines to a private file and print its path.
header_file() {
  local file="$FB_TMP/$1"; shift
  printf '%s\n' "$@" > "$file"
  printf '%s' "$file"
}

# login USER PASSWORD : print a JWT for the user.
login() {
  local h
  h="$(header_file "login-$1" "X-Password: $(enc "$2")")"
  fb_request POST "/api/auth/login?username=$(enc "$1")" "$h"
}

# save_env KEY VALUE : replace or append KEY=VALUE in .env (owner-only).
save_env() {
  touch .env
  chmod 600 .env
  grep -v "^$1=" .env > .env.tmp || true
  printf '%s=%s\n' "$1" "$2" >> .env.tmp
  mv .env.tmp .env
  chmod 600 .env
}
