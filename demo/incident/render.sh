#!/usr/bin/env bash
# Renders incident-line.template.yaml (written in the style of port-factory-cli examples) into incident-line.yaml.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
python3 "$here/../_shared/overlay.py" "$here/incident-line.template.yaml" "$here/incident-line.yaml" sre_team acme-sre-bot verify mitigate
# Overlay (intake): Jira label factory-incident + status "In Progress" files the issue on this line.
python3 "$here/../_shared/intake.py" "$here/incident-line.yaml" factory-incident
