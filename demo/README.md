# demo/

The lines we run in the **AI Software Factory** demo org (Port EU), built from the templates in `../examples`.
Nothing here changes `../examples`: `render.sh` copies a template and applies demo overlays on top.

Today: the **Bugs** line (`bug-line.yaml`) on the demo repo `port-demo/acme-desk`.
A GitHub issue goes through Triage → Reproduce → Fix (PR with CI) → Review, and Review completes when the PR is merged in GitHub.

## Files

| File | What it is |
| --- | --- |
| `render.sh` | Renders `../examples/bug-line.yaml` into `bug-line.yaml` with the overlays listed below. |
| `bug-line.yaml` | Generated. Don't edit by hand; change `render.sh` and re-run it. |
| `permissions.yaml` | Lets the line's service account update and register work items. |

## Overlays (in `render.sh`)

1. Repo `<org>/<repo>` → `port-demo/acme-desk`; service account `test-bot` → `acme-bug-bot` (the template name is taken).
2. Enables the template's optional `github:` section (GitHub MCP server through Port + the stages' git token).
3. Customer-facing names: `bug-triager`, `bug-fixer`, "Reproduce a bug" (no "demo" in anything a customer sees).
4. Review: the human approval is replaced by an `entity_condition` on `_pull_request` (matched by the `pr_url` artifact). It passes when the PR is merged and sends the bug back to Fix when the PR is closed unmerged.
5. GitHub token: the Port secret **`ACME_DESK_GIT_TOKEN`** (referenced by name). It is a fine-grained token with resource owner `port-demo` (not a user), only `acme-desk`, Contents + Pull requests read/write, lifetime ≤ 366 days (enterprise policy). The GitHub Ocean app token is Contents: read only, so it can't push.

## Render and install into the demo org

```bash
./demo/render.sh
# Credentials of the demo org and keys, from your own environment (never commit them):
#   PORT_CLIENT_ID, PORT_CLIENT_SECRET, ANTHROPIC_API_KEY
node bin/factory-cli.js install demo/permissions.yaml
node bin/factory-cli.js install demo/bug-line.yaml --dry-run
node bin/factory-cli.js install demo/bug-line.yaml
```

Before the first install, the demo org needs the GitHub Ocean integration on `port-demo` and the `ACME_DESK_GIT_TOKEN` secret.

## Contributing (SEs)

- Add a line: add its template name to the `for f in ...` loop in `render.sh` (or a new overlay block), re-run `render.sh`, commit the script and the output.
- Change a line: change an overlay, never the generated YAML or `../examples`.
- Never commit secret values, client IDs, tokens or personal paths; reference Port secrets by name only.
- Open a PR against this folder.
