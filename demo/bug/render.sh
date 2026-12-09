#!/usr/bin/env bash
# Renders Kevin's Bug Resolution template (port-labs/port-factory-cli PR #6, examples/bug-line.yaml @ 59e49b8, not merged
# yet; pinned copy in bug-line.template.yaml) into bug-line.yaml. Stages Triage, Fix, Release (Release = Port human
# approval, then the bug-releaser agent merges). The template is the source of truth; every change below is an overlay.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); src="$here/bug-line.template.yaml"; out="$here/bug-line.yaml"
# Overlay 1: placeholders. Repo port-demo/acme-desk; owner and Release approvers = the Acme Desk app team (the developer
# persona's team); service account acme-bug-bot (template names are taken in another Port org).
{ echo "# GENERATED from port-labs/port-factory-cli examples/bug-line.yaml @ 59e49b8 (PR #6). Overlay: <org>/<repo> -> port-demo/acme-desk; owner and approvers acme_desk_app_team; service account acme-bug-bot; github token_secret ACME_DESK_GIT_TOKEN."
  echo "# Regenerate with ./render.sh; never edit by hand."
  sed 's#https://github.com/<org>/<repo>#https://github.com/port-demo/acme-desk#g; s#<org>/<repo>#port-demo/acme-desk#g; s#factory-bot@serviceaccounts#acme-bug-bot@serviceaccounts#g; s#title: Factory Bot#title: Acme Bug Bot#; s#\[platform_team\]#[acme_desk_app_team]#g' "$src"; } > "$out"
# Overlay 2: GitHub section with the Port secret ACME_DESK_GIT_TOKEN (fine-grained token, port-demo/acme-desk, Contents + PRs RW).
python3 - "$out" <<'P'
import sys; p=sys.argv[1]; s=open(p).read()
old="# github:\n#   token_secret: __GITHUB_OCEAN_<INSTALLATION>_<ORG>_ACCESS_TOKEN"
assert old in s, "template github block changed; update render.sh"
open(p,'w').write(s.replace(old,"github:\n  token_secret: ACME_DESK_GIT_TOKEN\n  mcp: {}"))
P
grep -q '^  token_secret: ACME_DESK_GIT_TOKEN$' "$out"; grep -q '^  team: \[acme_desk_app_team\]$' "$out"; ! grep -v '^#' "$out" | grep -q '<org>\|platform_team'
