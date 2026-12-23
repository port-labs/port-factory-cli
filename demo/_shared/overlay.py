#!/usr/bin/env python3
"""Shared overlays for our template-style lines (incident, support): fills placeholders and applies the demo-org
choices. Usage: overlay.py <template.yaml> <out.yaml> <team> <service-account-local-part> <review-stage> <reject-to> <drop-agent>..."""
import re, sys
src, out, team, bot, review, reject_to, *drop = sys.argv[1:]
s = open(src).read()
notes = []
s = s.replace("https://github.com/<org>/<repo>", "https://github.com/port-demo/acme-desk").replace("<org>/<repo>", "port-demo/acme-desk")
notes.append("<org>/<repo> -> port-demo/acme-desk")
s = s.replace("[platform_team]", f"[{team}]"); notes.append(f"owner/reviewers {team}")
s = s.replace("factory-bot@serviceaccounts", f"{bot}@serviceaccounts").replace("title: Factory Bot", "title: " + bot.replace("-", " ").title())
notes.append(f"service account {bot}")
old = "# github:\n#   token_secret: __GITHUB_OCEAN_<INSTALLATION>_<ORG>_ACCESS_TOKEN"
assert old in s, "github block changed"
s = s.replace(old, "github:\n  token_secret: ACME_DESK_GIT_TOKEN\n  mcp: {}"); notes.append("github token_secret ACME_DESK_GIT_TOKEN")
for a in drop:  # reuse the registry's existing Anthropic agent of that name instead of redefining it
    s, n = re.subn(rf"\n  {re.escape(a)}:\n(?:    .*\n|\n)*?(?=\n  \S|\nservice_accounts:)", "\n", s)
    assert n == 1, f"agent {a} not found"; notes.append(f"reuse existing agent {a}")
# Review completes from GitHub: replace the review stage's human approval with a PR-merged entity_condition.
m = re.search(rf"(    - identifier: {review}\n(?:      .*\n)*?      checkpoints:\n)((?:        .*\n)+?)(?=\n    - identifier:|\Z)", s)
assert m or review == "-", "review stage not found"  # "-": the template carries its own merge gate
cp = f"""        - identifier: pr_merged
          type: entity_condition
          title: Review and merge the pull request
          entity:
            blueprint: _pull_request
            match: {{ url: '{{{{ .workItem.artifacts.pr_url }}}}' }}
          pass_when:
            combinator: and
            rules:
              - {{ property: provider_status, operator: '=', value: merged }}
          reject_when:
            - query:
                combinator: and
                rules:
                  - {{ property: provider_status, operator: '=', value: closed }}
              reason: 'The pull request was closed without merging.'
          progress: 'Waiting for the pull request to be merged in GitHub (now {{{{ .entity.properties.provider_status // "not synced yet" }}}}).'
          reject_to: {reject_to}
"""
if m: head = re.sub(r"      description: .*\n", "      description: Reviewed in GitHub. Merging the pull request completes this stage; closing it without merging sends the item back to " + reject_to.replace("_", " ").title() + ".\n", m.group(1), count=1)
if m: s = s[:m.start(1)] + head + cp + s[m.end(2):]; notes.append(f"{review} completes on PR merge")
hdr = f"# GENERATED from {src.split('/')[-1]} by render.sh. Overlay: {'; '.join(notes)}.\n# Regenerate with ./render.sh; never edit by hand.\n"
open(out, "w").write(hdr + s)
