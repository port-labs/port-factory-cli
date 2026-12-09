#!/usr/bin/env bash
# Renders Kevin's Feature Delivery template (port-labs/port-factory-cli PR #4, examples/feature-line.yaml @ 775aa54, not
# merged yet; pinned copy in feature-line.template.yaml) into ticket-line.yaml: Kevin's aligned "Idea to Production"
# line (`ticket`, stages Plan, Execute, Release). Release follows Kevin's bug-line.yaml (PR #6): Port human approval,
# then an agent merges. The template is the source of truth; every change below is an overlay.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); src="$here/feature-line.template.yaml"; out="$here/ticket-line.yaml"
{ echo "# GENERATED from port-labs/port-factory-cli examples/feature-line.yaml @ 775aa54 (PR #4). Overlay: line ticket \"Idea to Production\" with stages plan/execute/release; release = Port approval then feature-releaser merges (as in PR #6 bug-line.yaml); Kevin's agents feature-planner/feature-builder plus feature-releaser; stage execute titled Build; <org>/<repo> -> port-demo/acme-desk; owner and approvers acme_desk_app_team; service account acme-ticket-bot; github token_secret ACME_DESK_GIT_TOKEN."
  echo "# Regenerate with ./render.sh; never edit by hand."
  sed 's#https://github.com/<org>/<repo>#https://github.com/port-demo/acme-desk#g; s#<org>/<repo>#port-demo/acme-desk#g; s#factory-bot@serviceaccounts#acme-ticket-bot@serviceaccounts#g; s#title: Factory Bot#title: Acme Ticket Bot#; s#\[platform_team\]#[acme_desk_app_team]#g' "$src"; } > "$out"
python3 - "$out" <<'P'
import re, sys; p=sys.argv[1]; s=open(p).read()
def sub(old, new, n=1):
    global s
    assert s.count(old)==n, old; s=s.replace(old,new)
sub("# github:\n#   token_secret: __GITHUB_OCEAN_<INSTALLATION>_<ORG>_ACCESS_TOKEN", "github:\n  token_secret: ACME_DESK_GIT_TOKEN\n  mcp: {}")
# Line identity (Kevin's aligned names)
sub("  identifier: features\n  title: Feature Delivery\n", "  identifier: ticket\n  title: Idea to Production\n")
sub("""    Turns a feature request into a human-approved implementation plan, an agent-built pull request
    with tests, and a reviewed change ready to merge.""", """    Takes an idea from a human-approved implementation plan to an agent-built pull request with tests,
    then a human approval in Port, after which an agent merges it.""")
# Kevin's agents stay as he named them (feature-planner, feature-builder); the Release agent follows his naming.
sub("    port_mcp: true\n\nservice_accounts:", """    port_mcp: true

  feature-releaser:
    description: Verifies a human-approved pull request is ready and merges it via GitHub MCP.
    system_prompt: |
      You are a release agent merging human-approved pull requests in a Port Software Factory line.

      Call get_work_item first, inspect the pull request via GitHub MCP tools to confirm it is
      open, conflict-free, and passing checks, then merge it. Never modify code or force-merge a
      pull request with failing checks or conflicts.

      Always finish by calling report_work_item with your outcome and structured artifacts.
    port_mcp: true

service_accounts:""")
# Implement -> Execute
sub("    - identifier: implement\n      title: Implement\n", "    - identifier: execute\n      title: Build\n")  # Matar: title "Build", id stays execute (Kevin)
# Review -> Release (Kevin's PR #6 pattern)
i = s.index("    - identifier: review\n")
s = s[:i] + """    - identifier: release
      title: Release
      description: Waits for human approval of the pull request in Port, then verifies checks and merges it via GitHub MCP.
      executor: claude_managed_agent
      agent: feature-releaser
      executor_settings:
        execution_identity:
          type: service_account
          identifier: acme-ticket-bot@serviceaccounts.getport.io
      instructions: |
        Merge the approved pull request at {{ .workItem.artifacts.pr_url }} in https://github.com/port-demo/acme-desk.

        1. Call get_work_item to confirm the latest pr_url and approval state.
        2. Inspect the pull request via GitHub MCP (github_pull_request_read) to verify it is open, mergeable, and checks pass.
        3. If the pull request is already merged, report success with its merge commit SHA or URL.
        4. If the pull request has failing checks, merge conflicts, or was closed without merging, report failed with a clear reason instead of force-merging.
        5. Merge the pull request via GitHub MCP (github_merge_pull_request) and call report_work_item with outcome success and:
           - merge_result: merge commit SHA or URL confirming the merge (required)
      checkpoints:
        - identifier: approve_pr
          type: human_input
          kind: approval
          title: Review and approve the pull request
          on: input
          responders:
            teams: [acme_desk_app_team]
          notify:
            email: true
          message: |
            Review the pull request for **{{ .workItem.title }}** against the approved plan before merging.

            - **Pull request:** {{ .workItem.artifacts.pr_url }}

            ### Implementation summary
            {{ .workItem.artifacts.implementation_summary }}

            ### Verification
            {{ .workItem.artifacts.verification }}

            Approve to merge this pull request, or reject with feedback to send it back to Build.
          show_artifacts: []
          reject_to: execute
        - identifier: artifacts
          type: schema
          on: output
          schema:
            properties:
              merge_result:
                type: string
                title: Merge result
                description: Merge commit SHA or URL confirming the pull request was merged
            required: [merge_result]
      max_tries: 2
      timeout: 15m
"""
open(p,'w').write(s)
P
grep -q '^  identifier: ticket$' "$out"; ! grep -v '^#' "$out" | grep -q '<org>\|platform_team\|pr-releaser\|spec-writer'
# Overlay (intake): Jira label factory-idea + status "In Progress" files the issue on this line.
python3 "$here/../_shared/intake.py" "$here/ticket-line.yaml" factory-idea
