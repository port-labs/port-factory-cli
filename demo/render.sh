#!/usr/bin/env bash
# Re-renders every template-based line in demo/ (Cloud is hand-written and has no render step).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
for line in bug vulnerability incident support ticket; do bash "$here/$line/render.sh"; done
