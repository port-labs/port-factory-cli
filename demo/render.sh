#!/usr/bin/env bash
# Renders the onboarding template lines in ../examples into demo/ for the AI Software Factory demo org (repo port-demo/acme-desk).
# The templates in ../examples stay untouched; every demo change is an overlay below.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); cli="$here/.."; ref=$(git -C "$cli" log -1 --format=%h -- examples)  # last template commit, stable across demo/ commits
for f in bug-line; do
  { echo "# GENERATED from port-labs/port-factory-cli examples/$f.yaml @ $ref. Overlay: <org>/<repo> -> port-demo/acme-desk; service accounts -> acme-* (template names are taken in another Port org)."
    echo "# Regenerate with ./render.sh; never edit by hand."
    sed 's#https://github.com/<org>/<repo>#https://github.com/port-demo/acme-desk#; s#<org>/<repo>#port-demo/acme-desk#g; s#test-bot@serviceaccounts#acme-bug-bot@serviceaccounts#g; s#factory-ux@serviceaccounts#acme-ux-bot@serviceaccounts#g' "$cli/examples/$f.yaml"; } > "$here/$f.yaml"
done
# Overlay 2: enable the template's optional GitHub section with the demo org's GitHub app token (Ocean installation github-ocean, org port-demo).
python3 - "$here/bug-line.yaml" <<'P'
import sys; p=sys.argv[1]; s=open(p).read()
old="# github:\n#   token_secret: __GITHUB_OCEAN_<INSTALLATION>_<ORG>_ACCESS_TOKEN"
assert old in s, "template github block changed; update render.sh"
s=s.replace(old,"github:\n  token_secret: __GITHUB_OCEAN_GITHUB_OCEAN_PORT_DEMO_ACCESS_TOKEN\n  mcp: {}")
s=s.replace("Overlay: <org>/<repo>","Overlay: github token_secret enabled; <org>/<repo>",1)
open(p,'w').write(s)
P
# Overlay 3: customer-facing names (nothing visible says "demo"). port-demo (GitHub org / secret name) can't change.
sed -i -E 's/\bdemo-bug-triager\b/bug-triager/g; s/\bdemo-bug-fixer\b/bug-fixer/g; s/Reproduce a bug \(demo\)/Reproduce a bug/; s/ \(a demo here\)//' "$here/bug-line.yaml"
sed -i '1s/Overlay: /Overlay: agent names without demo- prefix; /' "$here/bug-line.yaml"
# Overlay 4: Review completes from GitHub. Merging the PR passes the review stage; closing it unmerged sends the bug back to Fix.
python3 - "$here/bug-line.yaml" <<'P'
import sys
p=sys.argv[1]; s=open(p).read()
old="""      description: A person reviews the fix. A rejection sends the bug back to the fix with the reason.
      executor: none
      executor_settings: {}
      checkpoints:
        - identifier: approve_fix
          type: human_input
          kind: approval
          title: Review the fix
          on: input
          responders: { teams: [platform_team] }
          reject_to: fix
"""
new="""      description: A person reviews the fix in GitHub. Merging the pull request completes the review; closing it without merging sends the bug back to the fix.
      executor: none
      executor_settings: {}
      checkpoints:
        - identifier: pr_merged
          type: entity_condition
          title: Review the fix
          entity:
            blueprint: _pull_request
            match: { url: '{{ .workItem.artifacts.pr_url }}' }
          pass_when:
            combinator: and
            rules:
              - { property: provider_status, operator: '=', value: merged }
          reject_when:
            - query:
                combinator: and
                rules:
                  - { property: provider_status, operator: '=', value: closed }
              reason: 'The pull request was closed without merging.'
          progress: 'Waiting for the pull request to be merged in GitHub (now {{ .entity.properties.provider_status // "not synced yet" }}).'
          reject_to: fix
"""
assert old in s, "review stage block not found"
open(p,"w").write(s.replace(old,new))
P
sed -i '1s/Overlay: /Overlay: review completes on PR merge; /' "$here/bug-line.yaml"
# Overlay 5: GitHub token = fine-grained token for port-demo/acme-desk (Contents + PRs read/write); the Ocean app token is Contents: read only, so it can't push.
sed -i 's/^  token_secret: __GITHUB_OCEAN_GITHUB_OCEAN_PORT_DEMO_ACCESS_TOKEN$/  token_secret: ACME_DESK_GIT_TOKEN/' "$here/bug-line.yaml"
grep -q '^  token_secret: ACME_DESK_GIT_TOKEN$' "$here/bug-line.yaml"
sed -i '1s/Overlay: /Overlay: github token_secret -> ACME_DESK_GIT_TOKEN; /' "$here/bug-line.yaml"
# Overlay 6: ownership. The developer persona's team (Acme Desk app team) owns Bugs; anyone in it can file work items
# on every line (demo/permissions.yaml), and approvals stay with each line's owning team.
sed -i 's/^  team: \[platform_team\]$/  team: [acme_desk_app_team]/' "$here/bug-line.yaml"
grep -q '^  team: \[acme_desk_app_team\]$' "$here/bug-line.yaml"
sed -i '1s/Overlay: /Overlay: owner acme_desk_app_team; /' "$here/bug-line.yaml"
