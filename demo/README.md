# demo/

The lines we run in the **AI Software Factory** demo org (Port EU), all working on the demo repo `port-demo/acme-desk`
(`app/` Next.js, `infra/` Terraform). Ids, stage names and titles follow Kevin's aligned set. Nothing here changes `../examples`.

| Line (id) | Folder | Owner team | Stages (agent) | Gate |
| --- | --- | --- | --- | --- |
| Bug Resolution (`bug`) | `bug/` (rendered from PR #6 `examples/bug-line.yaml`) | `acme_desk_app_team` | Triage (bug-triager) → Fix (bug-fixer, PR) → Release (bug-releaser) | Kevin's: approval in Port, then the agent merges |
| Idea to Production (`ticket`) | `ticket/` (rendered from PR #4 `examples/feature-line.yaml`) | `acme_desk_app_team` | Plan (feature-planner, plan approval in Port) → Build (stage id `execute`; feature-builder, PR) → Release (feature-releaser) | Kevin's: approval in Port, then the agent merges |
| Vulnerability Remediation (`vulnerability`) | `vulnerability/` (rendered from PR #4 `examples/vulnerability-line.yaml`) | `security_team` | Triage (vulnerability-assessor) → Remediate (vulnerability-remediator, PR) → Release (vulnerability-releaser) | Kevin's: his `approve_remediation` in Port, then the agent merges |
| Incident Remediation (`incident`) | `incident/` (our template; Kevin has no incident template yet) | `sre_team` | Triage (incident-triager, incl. root cause) → Mitigate (incident-mitigator, PR) → Verify | Ours: on-call merges the PR in GitHub |
| Support Escalations (`support`) | `support/` (our template; Kevin has no support template yet) | `support_team` | Triage (support-triager) → Resolve (support-resolver, PR) → Close (support-closer writes the reply) | Ours: Close completes when the support lead merges the PR |
| Cloud Provisioning (`cloud_provisioning`) | `cloud/` (hand-written, our one extra line) | `platform_team` | Validate Request (cloud-planner) → Terraform Plan (cloud-provisioner, PR on `infra/`) → Platform Approval | Approval in Port only for production or high risk (`when`), then PR merged in GitHub |

**Gates.** Kevin's Release for the code-change lines (Bug, Vulnerability, Idea to Production) is "human approval in Port,
then the agent merges", and all three use it. Vulnerability has no releaser agent in Kevin's PR #4 yet (his Security Review
is approval only), so `vulnerability-releaser` copies his `bug-releaser` from PR #6. Kevin has no Incident or Support
template, so those keep our merge-based gate (an `entity_condition` on `_pull_request`, matched by the `pr_url` artifact:
merged passes, closed unmerged sends the item back one stage) until his land.

**`/port` review loop (Bug Resolution).** Fix opens a draft PR and waits on GitHub (`pr_review`, an `entity_condition` on `githubPullRequest`). A PR comment `/port <feedback>` sends the item back to Fix with that text; marking the PR Ready for review moves it on to Release (approval in Port, then bug-releaser merges). The flag comes from an extra github-ocean block (`bug/github-ocean-port-feedback.yaml`); the agent signs its PR comments `Port agent:`, which clears it.

**Known limit.** Support handles the fix path only: Resolve requires a pull request, so a reply-only ticket stops there.

## Intake

Every line uses the native factory intake: the line's **Work items** tab → **+ Factory Work item** (title + description).
Each line's description says what to put in the description. No custom self-service actions.

## Persona and ownership

The demo user is a developer on the **Acme Desk app team** (`acme_desk_app_team`), which owns Bug Resolution and Idea to
Production. `_shared/permissions.yaml` lets that team (and each owning team) file work items on every line; gates stay
with each line's owning team. Teams needed in the org: `acme_desk_app_team`, `platform_team`, `sre_team`,
`security_team`, `support_team`. One service account per line: `acme-bug-bot@`, `acme-ticket-bot@`, `acme-security-bot@`,
`acme-sre-bot@`, `acme-support-bot@`, `acme-cloud-bot@`.

## Files

| File | What it is |
| --- | --- |
| `<line>/render.sh` | Renders the line's pinned template (`*.template.yaml`) into `<line>-line.yaml` with overlays; the header of the output lists them. |
| `<line>/<line>-line.yaml` | Generated (except `cloud/`). Don't edit by hand; change the overlay and re-run. |
| `_shared/overlay.py` | Shared overlay for Incident and Support (repo, owner, service account, GitHub token, merge gate). |
| `_shared/permissions.yaml` | `_factory_work_item`: each line's service account can update/register; the teams above can file work items. |
| `render.sh` | Re-renders all template-based lines. |

Common overlays: repo `<org>/<repo>` → `port-demo/acme-desk`; `platform_team` → the owning team; `factory-bot@` → the
line's service account; the optional `github:` section enabled with the Port secret **`ACME_DESK_GIT_TOKEN`** (referenced
by name; a fine-grained token owned by `port-demo`, only `acme-desk`, Contents + Pull requests read/write).

**Agents.** Every line has its own agents, one per stage. Where Kevin's template names them we keep his names
(`bug-*`, `vulnerability-assessor`/`vulnerability-remediator`, `feature-planner`/`feature-builder`); otherwise we follow his
`<line>-<role>` pattern (`vulnerability-releaser`, `feature-releaser`, `incident-*`, `support-*`, `cloud-*`). No shared or generic agents.

## Render and install into the demo org

```bash
./demo/render.sh
# Credentials of the demo org and keys, from your own environment (never commit them):
#   PORT_CLIENT_ID, PORT_CLIENT_SECRET, ANTHROPIC_API_KEY
for f in bug/bug-line ticket/ticket-line vulnerability/vulnerability-line incident/incident-line support/support-line cloud/cloud-line; do
  node bin/factory-cli.js install demo/$f.yaml --dry-run && node bin/factory-cli.js install demo/$f.yaml
done
node bin/factory-cli.js install demo/_shared/permissions.yaml   # after the lines, so their service accounts exist
```

An update never removes stages; to change a line's stage list, delete the old stages first (or uninstall and reinstall).
Before the first install, the demo org needs the GitHub Ocean integration on `port-demo`, the `ACME_DESK_GIT_TOKEN`
secret and the teams above.

## Contributing (SEs)

- Change a template line: change its overlay in `<line>/render.sh`, never the generated YAML or `../examples`.
- When Kevin's template for a line lands in `../examples`, re-pin `<line>/*.template.yaml` and re-run `render.sh`.
- Add a line: add a `<line>/` folder, add its service account to `_shared/permissions.yaml`, and add a row above.
- Never commit secret values, client IDs, tokens or personal paths; reference Port secrets by name only.
