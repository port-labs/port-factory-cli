# Port Factory CLI

Install and manage Port Software Factory lines from YAML.

> **Beta:** Port Software Factory and this CLI are in beta. YAML fields and CLI flags may change between releases.

`install` is idempotent: it updates declared agents, environments, and lines in place and reuses existing integrations and service accounts.

## Quick start

Requires Node.js 22+.

**Without cloning:**

```bash
export PORT_CLIENT_ID=... PORT_CLIENT_SECRET=...
export ANTHROPIC_API_KEY=sk-ant-...

# Run directly from GitHub
npx github:port-labs/port-factory-cli install path/to/line.yaml --dry-run

# Or install globally from GitHub, then run `factory-cli` anywhere
npm install -g github:port-labs/port-factory-cli
factory-cli install path/to/line.yaml
```

**From a cloned repo:**

```bash
git clone https://github.com/port-labs/port-factory-cli.git
cd port-factory-cli
npm ci

npx factory-cli install examples/bug-line.yaml --dry-run
npx factory-cli install examples/bug-line.yaml
```

The CLI does not read `.env` files automatically. Pass one via Node's `--env-file`:

```bash
node --env-file=.env bin/factory-cli.js install examples/bug-line.yaml --dry-run
```

## Prerequisites

- **Port org setup:** Port support must enable the `SOFTWARE_FACTORY` feature flag, and an org admin must install the factory blueprints (`POST /v1/blueprints/system/software-factory`). `install` checks both before writing.
- **Custom workflows:** Workflows used by `custom_workflow` stages must exist in Port or be declared under `workflows` in the same file.
- **Devin stages:** Lines using `devin_managed_agent` stages or `enablePortMcp` workflow nodes need a Devin Ocean integration (with actions processing enabled) and Port MCP configured in Devin Customize with `Authorization` set to `Bearer ${MCP_PORT_TOKEN}`.
- **Cursor stages:** Lines using `cursor_managed_agent` stages need a Cursor Cloud Agents integration (`cursor-cloud-agents`, with actions processing enabled). Each stage must set `executor_settings.repository` or `executor_settings.prUrl` and `executor_settings.execution_identity` (so Port can inject Port MCP).
- **Foundry stages:** Lines using `foundry_managed_agent` stages need an Azure Ocean integration (`azure`, with actions processing enabled). Each stage must set `executor_settings.project_arm_id` and `executor_settings.agent_id` (and `executor_settings.execution_identity` when `enable_port_mcp` is enabled).
- **Factory.ai stages:** Lines using `factory_ai_managed_agent` stages need a Factory.ai Ocean integration (`factory-ai`, with actions processing enabled). Each stage must set either `executor_settings.environment_id` or `executor_settings.computer_id` (not both). Port MCP must be configured in Factory.ai for the Droid because the integration does not inject a Port token.

## Commands

Run commands with `npx github:port-labs/port-factory-cli <command>` (without cloning), `factory-cli <command>` (after `npm install -g github:port-labs/port-factory-cli`), or `npx factory-cli <command>` (inside a cloned repo).

| Command | Flags | Description |
| --- | --- | --- |
| `factory-cli install <file>` | `--dry-run`, `--installation-id <id>` | Plan or apply a line file or shared file (`blueprints`, `workflows`, `permissions`). |
| `factory-cli install-skills <folders...>` | `--dry-run` | Publish git-tracked `SKILL.md` folders to the org's `_ai_skill` catalog. |
| `factory-cli template <line>` | `-o, --output <file>` | Export a live line and its Claude agents and environments to YAML. |
| `factory-cli uninstall <line>` | `--delete-work-items`, `--yes`, `--dry-run` | Delete a factory line in Port. Needs `--yes` to apply and `--delete-work-items` if work items exist. |
| `factory-cli validate-devin-port-mcp <file>` | - | Run the Devin Port MCP preflight check without installing. |

- **Dry runs and size limits:** `install --dry-run` prints planned actions and rendered line/intake JSON (using `<new:name>` for uncreated resources) without writing to Port or Anthropic. Both dry runs and real installs fail before writing if any Port limit is exceeded: titles max 200 chars; line/stage `description` and stage `instructions` max 20,000 chars; `status_reason` max 500 chars; max 30 stages and 30 checkpoints per stage; `max_tries` from 1 to 10 (`src/lineLimits.ts`).
- **Template and uninstall scope:** `template` copies `session.vault_ids` as references only (never creates Anthropic vaults) and skips blueprints and permissions. `uninstall` calls `DELETE /v1/factory/lines/:line` until complete and leaves Anthropic agents, environments, vaults, the Claude integration, blueprints, and permissions intact.

## Environment variables

| Variable | Required | Description |
| --- | --- | --- |
| `PORT_CLIENT_ID`, `PORT_CLIENT_SECRET` | Yes | Port org admin credentials. |
| `ANTHROPIC_API_KEY` | For Claude | Needed for `template` and for `install` when YAML uses `agents`, `environments`, or `claude_managed_agent` stages. Not needed for non-Claude executors (`devin_managed_agent`, `cursor_managed_agent`, `foundry_managed_agent`, `factory_ai_managed_agent`) or shared files. |
| `PORT_REGION` | No | `eu` (default) or `us`. |
| `PORT_API_URL`, `PORT_MCP_URL` | No | Override the region's API or MCP URL. |
| `GITHUB_TOKEN` | No | Fallback GitHub token when installing the Claude integration without a `github` section. |
| `DEVIN_API_KEY`, `DEVIN_ORG_ID` | For Devin | Needed for Devin Port MCP preflight. `DEVIN_API_KEY` is a `cog_` key that lists org MCP servers; omit `DEVIN_ORG_ID` if Port's Devin integration already sets `devinOrgId`. |
| `DEVIN_API_HOST` | No | Devin API host (default `https://api.devin.ai`). |

## YAML reference

A file is either a **line file** (defines `line`) or a **shared file** (omits `line`, `agents`, `environments`, and `intake` to manage org-wide `blueprints`, `workflows`, and `permissions`).

| Top-level key | File type | Purpose |
| --- | --- | --- |
| `integration` | Line | Pin `installation_id` for the Claude integration. |
| `defaults` | Line | Default `model` (`claude-sonnet-5-5`) and `environment` for Claude agents and stages. |
| `environments` | Line | Anthropic cloud environments, keyed by name. |
| `agents` | Line | Anthropic managed agents, keyed by name. |
| `workflows` | Line or shared | Port workflows, keyed by identifier. |
| `service_accounts` | Line | Port service accounts (`*@serviceaccounts.getport.io`) with optional `role` and `title`. |
| `github` | Line | Org secret for GitHub MCP tools and mounted repo access. |
| `intake` | Line | Jira integration mappings that create `_factory_work_item` entities. |
| `line` | Line | Software Factory line and stage definitions. |
| `blueprints` | Shared only | Org-wide blueprints used by shared workflows. |
| `permissions` | Shared only | Entity permissions for `_factory_*` or other org-wide blueprints. |

<details>
<summary>Full line YAML reference</summary>

```yaml
integration:
  installation_id: my-factory-claude   # optional; overridden by --installation-id

defaults:
  model: claude-sonnet-5-5             # default model for new agents
  environment: factory                 # default environment for Claude stages

environments:
  factory: {}                          # optional: description, scope (organization | account), config
                                       # default config: { type: cloud, networking: { type: unrestricted } }

agents:
  demo-bug-triager:
    system_prompt: You triage bug reports...
    skills: [triage-bugs]              # optional _ai_skill identifiers
    # optional: model, description, port_mcp (default true), config (Anthropic agent params)
    config:
      tools:                           # optional: restrict Port MCP tools
        - type: agent_toolset_20260401
        - type: mcp_toolset
          mcp_server_name: mcp.port.io # host of PORT_MCP_URL, or custom server name with that URL
          default_config: { enabled: false }
          configs:
            - { name: get_work_item, enabled: true, permission_policy: { type: always_allow } }
            - { name: report_work_item, enabled: true, permission_policy: { type: always_allow } }

workflows:
  bug_reproduce:
    title: Reproduce a bug
    nodes: [...]                       # sent to POST/PUT /v1/workflows as-is
    connections: [...]

service_accounts:
  claude-user@serviceaccounts.getport.io:
    role: Member                       # default Member; title defaults to local part before @

github:
  token_secret: __GITHUB_OCEAN_<INSTALLATION>_<ORG>_ACCESS_TOKEN
  # mcp: false                         # skip GitHub MCP server setup
  # mcp:
  #   identifier: github               # default; Port MCP prefixes tools with <identifier>_
  #   title: GitHub                    # default
  #   url: https://api.githubcopilot.com/mcp/
  #   allowed_tools: [create_pull_request, pull_request_read, ...]
  #   headers: { X-MCP-Toolsets: "default,actions" }  # extra headers (not Authorization)

intake:
  - type: jira
    query: .fields.issuetype.name == "Bug"   # required jq filter
    jql: project = BUG                       # optional; narrows Jira sync
    # optional: installation_id (defaults to org's only Jira integration), title, description, source_url

line:
  identifier: bug
  title: Bugs
  team: [platform_team]
  stages:
    - identifier: triage
      executor: claude_managed_agent
      agent: demo-bug-triager          # or agent_id: agent_...
      environment: factory             # or environment_id: env_...
      instructions: Triage this bug...
      session: {}                      # optional; passed to the session as-is
      executor_settings:
        execution_identity:
          type: service_account
          identifier: claude-user@serviceaccounts.getport.io
      checkpoints: [...]
    - identifier: review
      executor: none
      executor_settings: {}
      checkpoints: [...]
```

</details>

### Agents, stages, and workflows

- **Agents and environments:** `install` creates or updates declared entries by name. Referenced but undeclared names reuse an existing Anthropic resource or create one with defaults.
- **Port MCP:** Enabled on agents by default (`port_mcp: true`). A custom `config.mcp_servers` entry matching `PORT_MCP_URL` keeps its name without duplication, and a custom `mcp_toolset` for it replaces the default allow-all toolset.
- **Agent skills:** Each identifier in `agents.<name>.skills` must exist as an `_ai_skill` entity before install (warns and continues if the org has no `_ai_skill` blueprint). Stored in agent metadata as comma-separated `port_skills` (max 512 chars); does not change the prompt or MCP access.
- **Claude stages:** Compiles `agent`, `environment`, `session`, and `installation_id` into `executor_settings`; keeps `instructions` top-level. Other stage types and keys pass to Port unchanged. Updating a line never deletes stages (extra stages in Port trigger a warning).
- **Workflows:** Creates or replaces workflows via `PUT` before the line, defaulting `allowAnyoneToViewRuns: true`, and replaces `${PORT_API_URL}` in all strings (since `{{ }}` belongs to workflow templates). Factory `custom_workflow` workflows receive `work_item`, `stage_run`, and `prompt` inputs and report results to `${PORT_API_URL}/v1/factory/work-items/<work_item>/report` (signed by Port; no auth header needed).

### Claude integration

- With `--installation-id` or `integration.installation_id` (flag wins), the CLI uses that integration and installs it if missing.
- Without one, it reuses the org's only Claude integration, installs `claude-mngd-agnts` if none exists, or prompts you to pick one when multiple exist.

### Service accounts and execution identity

A Claude stage's `executor_settings.execution_identity` names the service account that Port mints a short-lived token for when a session runs.

- **Required to report:** Without `execution_identity`, the agent gets no Port credential, cannot call Port MCP or report, and times out. Use a literal `*@serviceaccounts.getport.io` email (not a `{{ }}` template). Changing it starts the next try in a new session.
- **Auto-creation:** `install` creates missing service accounts listed under `service_accounts` or referenced by stage `execution_identity` before saving the line. Existing users stay unchanged; a non-service-account email aborts the install.
- **Permissions:** New accounts default to `Member`, which cannot update `_factory_work_item` to report. Grant update access to the account or its team via a `permissions` file, or set `role: Admin` under `service_accounts`.
- **Credentials:** The CLI uses newly created client credentials in memory only (to connect GitHub MCP) and never prints or saves them.

### GitHub

`github.token_secret` names an org secret holding a GitHub token (for Port's rotating GitHub app secret, `__GITHUB_OCEAN_<INSTALLATION>_<ORG>_ACCESS_TOKEN`; system secrets resolved by MCP must end in `_ACCESS_TOKEN`). During `install`:

1. **GitHub MCP server** (unless `mcp: false`): Upserts `_mcp_server` (`github` by default) pointing to `https://api.githubcopilot.com/mcp/` with `Authorization: {{ .secrets["<token_secret>"] }}`, `allowed_tools` (defaults to PR tools), optional `headers`, and `exposed: true`. Because `allowed_tools` only filters tools the server exposes, enable non-default toolsets (such as Actions) via `mcp.headers` (for example `X-MCP-Toolsets: "default,actions"`). To share one server across multiple lines without each line overwriting its tools/headers, define `github` in a shared file (no `line`) and set `github.mcp: { identifier: <server>, existing: true }` in each line file.
2. **Account connections:** Connects every service account in the file to the MCP server and verifies usability. Rotates client credentials (`POST /v1/rotate-credentials/<email>`) for existing accounts to authenticate the connection; factory runs still mint short-lived tokens.
3. **Repo mounts:** Sets `executor_settings.git_access_token: <token_secret>` on every Claude and Foundry stage without one, so mounted repos clone and push with the fresh secret.

### Jira intake

`intake` adds or replaces one `issue` resource per line on each referenced Jira integration (one entry per Jira integration per line), leaving other resources untouched.

- **Mapped fields:** `jira-<key>` identifier, `title` (default `.fields.summary`), plain-text `description`, `source_system`, `source_id`, `source_url`, line, and `requested_by` (reporter email lookup; unknown reporters do not create users). Through the Atlassian gateway (`.self` starts with `api.atlassian.com`), set `source_url` explicitly (for example `'"https://my-site.atlassian.net/browse/" + .key'`).
- **Unmapped by design:** `state` (defaults to `queued`, verified by preflight; re-run `POST /v1/blueprints/system/software-factory` if missing), `team` (inherited from the line on start), and `assignee` (preserved across resyncs). Sets `enableDelete: false` so closing tickets does not delete work items. Keep queries disjoint across lines.

### Shared files: blueprints and permissions

`blueprints` and `permissions` are org-wide and must live in a file without `line` (they can share a file with `workflows`).

```yaml
blueprints:
  my_blueprint:
    title: My blueprint
    schema:
      properties:
        note: { type: string, title: Note }
      required: []
    relations: {}

permissions:
  _factory_work_item:
    update:                                  # read, register, update, or unregister
      roles: [Admin, _factory_work_item-moderator]
      users: [claude-user@serviceaccounts.getport.io]
      # optional: teams, ownedByTeam, policy
    # optional per-field maps: updateProperties, updateRelations, readProperties
```

- **Blueprints:** `install` upserts blueprints via `PUT` before `workflows` and `permissions` in the same file. Updates replace the entire blueprint, so `install` refuses if any existing property or relation would be removed.
- **Permissions:** Apply to `_factory_*` or any blueprint that exists in Port or the same file. Listed fields on listed actions replace existing values; omitted actions and fields stay as-is (to revoke a grant, list the action with the remaining principals). Referenced roles, users, and teams must exist in Port.

## Skills

`install-skills` publishes each folder as an `_ai_skill` entity (`expose_through_port_mcp: true`, `expose_through_port_ai: false`) so agents load it with `load_skill({ name })` and companion files with `load_skill({ name, resource })`. Needs only Port credentials.

- **Layout:** Each folder must contain a git-tracked `SKILL.md` whose frontmatter `name` matches the folder name (lowercase letters, digits, single hyphens, max 64 chars). Other git-tracked files in the folder upload under `files` (`git add` new files first).
- **Frontmatter:** Maps `name`, `description` (1 to 1024 chars), `license`, `compatibility` (max 500 chars), `allowed-tools`, and `metadata`; the markdown body becomes `instructions`. Unmapped keys warn and are skipped.
- **Apply behavior:** Validates all folders before calling Port, replaces changed entities whole (`merge=false`), and never deletes removed folders. Publish skills before installing lines whose agents reference them.

## Examples

- [examples/bug-line.yaml](examples/bug-line.yaml) - Full Claude line with workflows, optional GitHub MCP, and Jira intake
- [examples/devin-line.yaml](examples/devin-line.yaml) - Minimal Devin line
- [examples/cursor-line.yaml](examples/cursor-line.yaml) - Minimal Cursor Cloud Agents line
- [examples/foundry-line.yaml](examples/foundry-line.yaml) - Minimal Azure AI Foundry line
- [examples/factory-ai-line.yaml](examples/factory-ai-line.yaml) - Minimal Factory.ai Droid line
- [examples/ux-improvements.yaml](examples/ux-improvements.yaml) - Multi-stage Claude line
- [examples/blueprints.yaml](examples/blueprints.yaml) - Shared org-wide blueprints
- [examples/permissions.yaml](examples/permissions.yaml) - Shared blueprint permissions

## License

MIT. See [LICENSE](LICENSE).
