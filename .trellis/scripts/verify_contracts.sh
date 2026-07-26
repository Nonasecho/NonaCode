#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/../.."
exec node .trellis/scripts/verify_contracts.mjs "$@"
