# demo/

The lines we run in the **AI Software Factory** demo org (Port EU), all working on the demo repo `port-demo/acme-desk`
(`app/` Next.js, `infra/` Terraform). Nothing here changes `../examples`.

| Line | File | Owner team | Stages | Review |
| --- | --- | --- | --- | --- |
| Bugs (`bug`) | `bug-line.yaml` (generated from `../examples/bug-line.yaml` by `render.sh`) | `acme_desk_app_team` | Triage (bug-triager) → Reproduce (workflow) → Fix (bug-fixer, PR) → Review | PR merged in GitHub |
| Growth Experiments (`growth_experiments`) | `growth-line.yaml` | `acme_desk_app_team` | Experiment Design (spec-writer) → Build Behind Flag (coder, PR) → PM Review | PR merged in GitHub |
| Integrations (`integrations`) | `integrations-line.yaml` | `platform_team` | Plan (spec-writer) → Tech Spec (architect) → Build (coder, PR) → Dev Review | PR merged in GitHub |
| Cloud Provisioning (`cloud_provisioning`) | `cloud-line.yaml` | `platform_team` | Validate Request (platform-agent) → Terraform Plan (platform-agent, PR on `infra/`) → Platform Approval | Platform team approves in Port only for production or high risk (`when`), then PR merged in GitHub |

Bugs comes from Kevin's onboarding template and is rendered with overlays. Growth, Integrations and Cloud have no
template yet, so their YAML is hand-written here; when a template lands, switch the line to a `render.sh` overlay.
Kevin's Incident, Support and Vulnerabilities lines are added when they land in `../examples`.

## Intake

Every line uses the native factory intake: the line's **Work items** tab → **+ Factory Work item** (title + description).
The line descriptions say what to put in the description (for example hypothesis, page, metric and audience for Growth).
Bugs also files Jira issues labelled `factory-test` (the template's Jira intake). No custom self-service actions.

## Persona and ownership

The demo user is a developer on the **Acme Desk app team** (`acme_desk_app_team`), which owns Bugs and Growth.
`permissions.yaml` lets that team (and each owning team) file work items on every line, while gates stay with each
line's owning team. Teams needed in the org: `acme_desk_app_team`, `platform_team`, `sre_team`, `security_team`,
`support_team`.

## Files

| File | What it is |
| --- | --- |
| `render.sh` | Renders `../examples/bug-line.yaml` into `bug-line.yaml` with the overlays listed below. |
| `bug-line.yaml` | Generated. Don't edit by hand; change `render.sh` and re-run it. |
| `growth-line.yaml`, `integrations-line.yaml`, `cloud-line.yaml` | Our lines (hand-written). |
| `permissions.yaml` | `_factory_work_item`: each line's service account can update/register; the teams above can file work items. |

## Bugs overlays (in `render.sh`)

1. Repo `<org>/<repo>` → `port-demo/acme-desk`; service account `test-bot` → `acme-bug-bot` (the template name is taken).
2. Enables the template's optional `github:` section (GitHub MCP server through Port + the stages' git token).
3. Customer-facing names: `bug-triager`, `bug-fixer`, "Reproduce a bug" (no "demo" in anything a customer sees).
4. Review: the human approval is replaced by an `entity_condition` on `_pull_request` (matched by the `pr_url` artifact). It passes when the PR is merged and sends the bug back to Fix when the PR is closed unmerged.
5. GitHub token: the Port secret **`ACME_DESK_GIT_TOKEN`** (referenced by name). It is a fine-grained token with resource owner `port-demo` (not a user), only `acme-desk`, Contents + Pull requests read/write, lifetime ≤ 366 days (enterprise policy). The GitHub Ocean app token is Contents: read only, so it can't push.
6. Owner: `acme_desk_app_team` instead of `platform_team`.

Our lines use the same pattern: Claude managed agents through the `claude-mngd-agnts` integration, one service account
per line (`acme-growth-bot@`, `acme-integrations-bot@`, `acme-cloud-bot@`), `ACME_DESK_GIT_TOKEN`, and review on merge.

## Render and install into the demo org

```bash
./demo/render.sh
# Credentials of the demo org and keys, from your own environment (never commit them):
#   PORT_CLIENT_ID, PORT_CLIENT_SECRET, ANTHROPIC_API_KEY
for f in bug-line growth-line integrations-line cloud-line; do
  node bin/factory-cli.js install demo/$f.yaml --dry-run && node bin/factory-cli.js install demo/$f.yaml
done
node bin/factory-cli.js install demo/permissions.yaml   # after the lines, so their service accounts exist
```

Before the first install, the demo org needs the GitHub Ocean integration on `port-demo`, the `ACME_DESK_GIT_TOKEN`
secret and the teams above.

## Contributing (SEs)

- Add a template line: add its name to the `for f in ...` loop in `render.sh` (or a new overlay block), re-run `render.sh`, commit the script and the output.
- Add one of our lines: add a `<line>-line.yaml`, add its service account to `permissions.yaml`, and add a row above.
- Change a template line: change an overlay, never the generated YAML or `../examples`.
- Never commit secret values, client IDs, tokens or personal paths; reference Port secrets by name only.
- Open a PR against this folder.
