#!/usr/bin/env bash
# Renders support-line.template.yaml (written in the style of port-factory-cli examples) into support-line.yaml.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
python3 "$here/../_shared/overlay.py" "$here/support-line.template.yaml" "$here/support-line.yaml" support_team acme-support-bot - resolve coder
