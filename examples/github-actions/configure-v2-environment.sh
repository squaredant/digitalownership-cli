#!/usr/bin/env bash
set -euo pipefail

# Configure the GitHub Environment used by release-evidence-v2-delegated.yml.
# This script never prints credentials or device-key material.

usage() {
  cat <<'EOF'
Usage:
  configure-v2-environment.sh --repo OWNER/REPOSITORY --environment NAME \
    --device-file PATH [options]

Required:
  --repo OWNER/REPOSITORY       Repository containing the workflow.
  --environment NAME            GitHub Environment used by the workflow.
  --device-file PATH            Encrypted Delegated device JSON file.

Optional public V2 configuration:
  --api-url URL                 Pipeline API URL ending in /api/v1.
  --chain-id ID                 EVM chain ID (default: 421614).
  --directory ADDRESS           V2 Account Key Directory address.
  --registry ADDRESS            V2 Registry address.
  --rpc-url URL                 Read-only chain RPC URL.
  --directory-event-from-block N  Directory deployment block for lifecycle lookup.
  --verify-url URL              Public DigitalOwnership verifier URL.

The script asks privately for DIGITALOWNERSHIP_PIPELINE_CREDENTIAL and
DIGITALOWNERSHIP_DEVICE_PASSPHRASE. It optionally asks for the read-only
DigitalOwnership CLI source token used by the checked-in workflow template.
EOF
}

repo=""
environment=""
device_file=""
api_url="https://stagingdigitalownership.squaredant.com/api/credit/api/v1"
chain_id="421614"
directory=""
registry=""
rpc_url="https://sepolia-rollup.arbitrum.io/rpc"
directory_event_from_block=""
verify_url="https://stagingdigitalownership.squaredant.com/verify"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --repo) repo="${2:?missing value for --repo}"; shift 2 ;;
    --environment) environment="${2:?missing value for --environment}"; shift 2 ;;
    --device-file) device_file="${2:?missing value for --device-file}"; shift 2 ;;
    --api-url) api_url="${2:?missing value for --api-url}"; shift 2 ;;
    --chain-id) chain_id="${2:?missing value for --chain-id}"; shift 2 ;;
    --directory) directory="${2:?missing value for --directory}"; shift 2 ;;
    --registry) registry="${2:?missing value for --registry}"; shift 2 ;;
    --rpc-url) rpc_url="${2:?missing value for --rpc-url}"; shift 2 ;;
    --directory-event-from-block) directory_event_from_block="${2:?missing value for --directory-event-from-block}"; shift 2 ;;
    --verify-url) verify_url="${2:?missing value for --verify-url}"; shift 2 ;;
    --help|-h) usage; exit 0 ;;
    *) printf 'Unknown option: %s\n\n' "$1" >&2; usage >&2; exit 2 ;;
  esac
done

for value in repo environment device_file directory registry; do
  if [ -z "${!value}" ]; then
    printf 'Missing required --%s.\n\n' "${value//_/-}" >&2
    usage >&2
    exit 2
  fi
done

if [ ! -f "$device_file" ]; then
  printf 'Device file does not exist: %s\n' "$device_file" >&2
  exit 2
fi

command -v gh >/dev/null || { printf 'GitHub CLI (gh) is required.\n' >&2; exit 2; }
command -v node >/dev/null || { printf 'Node.js is required to Base64 encode the device file.\n' >&2; exit 2; }
gh auth status >/dev/null

printf 'GitHub repository: %s\nEnvironment: %s\nDevice file: %s\n' "$repo" "$environment" "$device_file"
printf 'V2 directory: %s\nV2 registry: %s\n' "$directory" "$registry"
read -r -p 'Continue and update this GitHub Environment? [y/N] ' answer
case "$answer" in y|Y|yes|YES) ;; *) printf 'No changes made.\n'; exit 0 ;; esac

read -r -s -p 'DigitalOwnership pipeline credential (do_pi_...): ' pipeline_credential
printf '\n'
read -r -s -p 'Delegated device-file passphrase: ' device_passphrase
printf '\n'
read -r -s -p 'Optional read-only CLI-source token (press Enter to skip): ' source_read_token
printf '\n'

if [ -z "$pipeline_credential" ] || [ -z "$device_passphrase" ]; then
  printf 'Pipeline credential and device-file passphrase are required.\n' >&2
  exit 2
fi

device_key_base64="$(node -e 'process.stdout.write(require("node:fs").readFileSync(process.argv[1]).toString("base64"))' "$device_file")"

set_secret() {
  printf '%s' "$2" | gh secret set "$1" --repo "$repo" --env "$environment"
}

set_variable() {
  gh variable set "$1" --repo "$repo" --env "$environment" --body "$2"
}

set_secret DIGITALOWNERSHIP_PIPELINE_CREDENTIAL "$pipeline_credential"
set_secret DIGITALOWNERSHIP_DEVICE_KEY_BASE64 "$device_key_base64"
set_secret DIGITALOWNERSHIP_DEVICE_PASSPHRASE "$device_passphrase"
if [ -n "$source_read_token" ]; then
  set_secret DIGITALOWNERSHIP_SOURCE_READ_TOKEN "$source_read_token"
fi

set_variable DIGITALOWNERSHIP_PIPELINE_API_URL "$api_url"
set_variable DIGITALOWNERSHIP_V2_CHAIN_ID "$chain_id"
set_variable DIGITALOWNERSHIP_V2_ACCOUNT_KEY_DIRECTORY_ADDRESS "$directory"
set_variable DIGITALOWNERSHIP_V2_REGISTRY_ADDRESS "$registry"
set_variable DIGITALOWNERSHIP_V2_RPC_URL "$rpc_url"
set_variable DIGITALOWNERSHIP_PUBLIC_VERIFY_URL "$verify_url"
if [ -n "$directory_event_from_block" ]; then
  set_variable DIGITALOWNERSHIP_V2_DIRECTORY_EVENT_FROM_BLOCK "$directory_event_from_block"
fi

unset pipeline_credential device_passphrase source_read_token device_key_base64
printf 'GitHub Environment configured. Confirm the environment protection rules before publishing a release.\n'
