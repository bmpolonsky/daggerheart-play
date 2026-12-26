#!/bin/bash
set -eu
cd "$(dirname "$0")"
if [ -s "$HOME/.nvm/nvm.sh" ]; then
  source "$HOME/.nvm/nvm.sh" --no-use
  nvm use --silent 24
fi
exec node scripts/preview-roomstep-local.mjs
