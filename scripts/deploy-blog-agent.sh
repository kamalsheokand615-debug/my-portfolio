#!/usr/bin/env bash
#
# Deploy the blog-agent Supabase Edge Function.
#
# The token is read with hidden input and only exported for this process.
# It is never written to a file, echoed, or passed as a command-line argument.

set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"
cd "$REPO_ROOT"

PROJECT_REF="zmzaagojbcdzrpmakddf"
FUNCTION_NAME="blog-agent"
FUNCTION_ENTRY="supabase/functions/${FUNCTION_NAME}/index.ts"

cleanup() {
  unset SUPABASE_ACCESS_TOKEN 2>/dev/null || true
}
trap cleanup EXIT INT TERM

if ! command -v npx >/dev/null 2>&1; then
  echo "Error: npx nahi mila. Pehle Node.js/NPM install karo." >&2
  exit 1
fi

if [[ ! -f "$FUNCTION_ENTRY" ]]; then
  echo "Error: $FUNCTION_ENTRY nahi mila. Script repo root ke andar se chalao." >&2
  exit 1
fi

SUPABASE_ACCESS_TOKEN=""

# Hidden input: the token is not shown on screen.
if [[ -t 0 ]]; then
  IFS= read -r -s -p "Supabase access token paste karo: " SUPABASE_ACCESS_TOKEN || true
  printf '\n' >&2
else
  # Also allow piping the token in automation, still without echoing it.
  IFS= read -r -s SUPABASE_ACCESS_TOKEN || true
fi

# Trim leading/trailing spaces, tabs, CR and newlines.
SUPABASE_ACCESS_TOKEN="${SUPABASE_ACCESS_TOKEN#"${SUPABASE_ACCESS_TOKEN%%[![:space:]]*}"}"
SUPABASE_ACCESS_TOKEN="${SUPABASE_ACCESS_TOKEN%"${SUPABASE_ACCESS_TOKEN##*[![:space:]]}"}"

if [[ -z "$SUPABASE_ACCESS_TOKEN" ]]; then
  echo "Error: Token khaali hai. Dobara script chalao aur token paste karo." >&2
  exit 1
fi

if [[ "$SUPABASE_ACCESS_TOKEN" != sbp_* ]]; then
  echo "Ye token sahi nahi lag raha, sbp_ se shuru hona chahiye" >&2
  exit 1
fi

export SUPABASE_ACCESS_TOKEN

echo "Token OK. Supabase project link kar raha hoon..."
npx supabase link --project-ref "$PROJECT_REF"

echo "Blog Agent Edge Function deploy kar raha hoon..."
npx supabase functions deploy "$FUNCTION_NAME" --use-api

# Never leave the token in the shell environment after this script.
unset SUPABASE_ACCESS_TOKEN
trap - EXIT INT TERM

echo "Deploy complete. Ab verify karo: node scripts/check-setup.js"
