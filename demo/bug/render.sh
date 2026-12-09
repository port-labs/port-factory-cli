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
# Overlay 3: /port review loop (Matar, 12-09). Fix opens a draft PR and waits on GitHub: a `/port <feedback>` comment
# sends it back to Fix with that text; marking the PR Ready for review moves on to Release (Port approval, then merge).
# githubPullRequest.pending_agent_feedback(_at) come from an extra github-ocean pull-request block with includeComments.
# The agent signs every PR comment "Port agent:", which clears the pending feedback. max_tries 3 -> 6, timeout 1h -> 1d.
python3 - "$out" <<'P'
import sys; p=sys.argv[1]; s=open(p).read()
def rep(old, new):
    global s
    assert s.count(old) == 1, "template fix stage changed; update render.sh overlay 3: " + old[:60]
    s = s.replace(old, new)
I = "        "
rep(I+"1. Check out the pull request's branch and read the rejection feedback and PR comments via GitHub MCP (github_pull_request_read).\n"
    +I+"2. Address each point on that branch, re-run verification checks, commit, and push.\n",
    I+"1. Check out the pull request's branch and read the rejection feedback and PR comments via GitHub MCP (github_pull_request_read). Feedback from a `/port <feedback>` comment on the pull request arrives as the rejection reason of the previous try.\n"
    +I+"2. Address each point on that branch, re-run verification checks, commit, and push. Keep the pull request a draft.\n")
rep(I+"4. If the PR was closed without merging",
    I+"4. After pushing, post one comment on the pull request that starts with `Port agent:` (github_add_issue_comment, or a COMMENT review via github_pull_request_review_write when that tool isn't available) and lists what you changed with the short commit SHA. This comment tells Port the feedback was handled; never skip it.\n"
    +I+"5. If the PR was closed without merging")
rep(I+"5. Commit, push, and open a pull request via GitHub MCP (github_create_pull_request) summarizing the root cause, fix, and verification.\n",
    I+"5. Commit, push, and open a draft pull request via GitHub MCP (github_create_pull_request with draft: true) summarizing the root cause, fix, and verification. End the description with: \"Comment `/port <feedback>` to send this back to the agent, or mark it Ready for review to move on to release approval.\"\n"
    +"\n"+I+"Every comment or reply you write on the pull request starts with `Port agent:` and never starts with `/port`.\n")
rep("""          expression: '(.workItem.artifacts.pr_url // "") | startswith("https://github.com/port-demo/acme-desk/pull/")'
      max_tries: 3
      timeout: 1h
""", """          expression: '(.workItem.artifacts.pr_url // "") | startswith("https://github.com/port-demo/acme-desk/pull/")'
        - identifier: pr_review
          type: entity_condition
          title: Review on GitHub (/port feedback or Ready for review)
          on: output
          entity:
            blueprint: githubPullRequest
            match:
              link: '{{ .workItem.artifacts.pr_url }}'
          pass_when:
            combinator: and
            rules:
              - {property: isDraft, operator: '=', value: false}
              - {property: pending_agent_feedback, operator: isEmpty}
          reject_when:
            - query:
                combinator: and
                rules:
                  - {property: pending_agent_feedback, operator: isNotEmpty}
                  - {property: pending_agent_feedback_at, operator: '>', value: '{{ .stageRun.startedAt }}'}
              reason: |-
                Review feedback on {{ .entity.properties.link }} (a /port comment): {{ .entity.properties.pending_agent_feedback }}

                Address it on the same branch, push, then post a `Port agent:` comment on the pull request.
          progress: 'Waiting for review on GitHub: comment `/port <feedback>` on {{ .entity.properties.link // .workItem.artifacts.pr_url }} to send it back to the agent, or mark it Ready for review to move on to Release.'
      max_tries: 6
      timeout: 1d
""")
open(p,'w').write(s)
P
grep -q 'identifier: pr_review' "$out"
# Overlay (intake): Jira label factory-bug + status "In Progress" files the issue on this line.
python3 "$here/../_shared/intake.py" "$here/bug-line.yaml" factory-bug
