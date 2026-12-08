# Port Factory CLI

CLI for installing and managing Port Software Factory lines from YAML.

> **Beta:** Port Software Factory and this CLI are in beta. YAML fields and CLI flags may change between releases.

It reads one YAML file and, using Port's public APIs:

1. When the YAML needs Claude (`agents`, `environments`, or `claude_managed_agent` stages): creates the Claude managed agents and their environments in Anthropic (with Port MCP on every agent), installs or reuses the Claude integration in Port, creates Port service accounts the stages run as, and configures GitHub MCP when needed.
2. When the YAML has `devin_managed_agent` stages: checks that a Devin Ocean integration is installed with actions processing on (no Anthropic key).
3. When the file has no `line` block: upserts shared `blueprints`, `workflows`, and `permissions`.
4. Creates or updates the factory line when the file defines one.

Running it again is safe: agents and environments are matched by name, and the ones the file declares are updated to match it. The integration and existing service accounts are reused, and an existing line is updated.

## Installation

Requires Node.js 22 or later.

```bash
git clone https://github.com/port-labs/port-factory-cli.git
cd port-factory-cli
npm ci
```

Or run directly from GitHub:

```bash
npx github:port-labs/port-factory-cli --help
```

## Usage

```bash
export ANTHROPIC_API_KEY=sk-ant-...
export PORT_CLIENT_ID=... PORT_CLIENT_SECRET=...

npx factory-cli install examples/bug-line.yaml --dry-run   # show what would change
npx factory-cli install examples/bug-line.yaml

# Export a live line (agents + environments + stages) into install YAML
npx factory-cli template ux_improvements -o examples/ux-improvements.yaml

# Publish skill folders to the org's _ai_skill catalog, where load_skill finds them
npx factory-cli install-skills skills/my-skill skills/other-skill --dry-run
npx factory-cli install-skills skills/my-skill

# Delete a line (work items optional). Agents / environments / vaults / Claude integration stay.
npx factory-cli uninstall ux_improvements --dry-run
npx factory-cli uninstall ux_improvements --delete-work-items --yes
```

`--dry-run` reads from Anthropic and Port, prints what it would create, update or reuse, and the line it would send. Agents and environments that don't exist yet show as `<new:name>` in the line. It also checks the org's `SOFTWARE_FACTORY` flag, that the factory blueprints exist, and whether the line exists already, using the Port API only.

Both `--dry-run` and a real install first check the size limits that Port puts on a line, and stop before they change anything when one is over: a stage's `instructions` or `description` and the line's `description` at most 20000 characters, titles at most 200, `status_reason` at most 500, at most 30 stages and 30 checkpoints per stage, and `max_tries` from 1 to 10 (see `src/lineLimits.ts`). Port checks them only when it saves the line, after the agents and workflows were already written, so without this check a line that is too big would leave a half-applied install.

`template` reads an existing line from Port, fetches each Claude `agent_id` / `environment_id` from Anthropic, and writes a YAML file that `install` can consume. Stage `session.vault_ids` are copied as references only — the CLI never creates Anthropic vaults.

`uninstall` calls `DELETE /v1/factory/lines/:line` (and loops while the API returns `deleting: true`). A line with work items needs `--delete-work-items`. Pass `--yes` to actually delete. It does not tear down Anthropic agents, environments, vaults, or the Claude integration.

### Environment variables

| Variable | |
| --- | --- |
| `ANTHROPIC_API_KEY` | Required when the YAML declares Claude agents or environments, or any `claude_managed_agent` stage. Devin-only lines (for example `examples/devin-line.yaml`) do not need it. |
| `PORT_CLIENT_ID`, `PORT_CLIENT_SECRET` | Required. Admin credentials of the Port organization. |
| `PORT_REGION` | `eu` (default) or `us`. |
| `PORT_API_URL`, `PORT_MCP_URL` | Optional overrides of the region's URLs. |
| `GITHUB_TOKEN` | Optional, and not needed with a `github` section. Becomes the integration's GitHub token when the CLI installs the integration. |
| `DEVIN_API_KEY`, `DEVIN_ORG_ID` | Required for install preflight when the YAML has Devin stages or `enablePortMcp` workflow nodes. `DEVIN_API_KEY` is a `cog_` key that can list org MCP servers; `DEVIN_ORG_ID` can be omitted if the Port Devin integration config already has `devinOrgId` (the CLI reads it from Port). |
| `DEVIN_API_HOST` | Optional Devin API host (default `https://api.devin.ai`). |

Devin Customize must bind Port MCP `Authorization` to the fixed session secret `Bearer ${MCP_PORT_TOKEN}` (not configurable via env).

The CLI doesn't read a `.env` file by itself. To keep the variables in one, run the CLI with Node's `--env-file` (requires Node 22 or later):

```bash
node --env-file=.env bin/factory-cli.js install examples/bug-line.yaml --dry-run
```

### Before you start

- Port support must enable the `SOFTWARE_FACTORY` feature flag on the organization, and an org admin must enable the software factory blueprints (`POST /v1/blueprints/system/software-factory`). The CLI doesn't do either; it checks both and stops before it changes anything.
- Workflows used by `custom_workflow` stages must exist already, or be defined under `workflows` in the file. The CLI warns when one is neither.
- Any `devin_managed_agent` stage (or YAML workflow with `enablePortMcp`) needs Port MCP in Devin Customize once per org. `install` and `install --dry-run` call Devin's API when `DEVIN_API_KEY` is set and fail with a setup guide when Customize is wrong or creds are missing. Same check: `npx factory-cli validate-devin-port-mcp path/to/line.yaml`.

## Skills

`install-skills` publishes each folder as one `_ai_skill` entity, the first place `load_skill` looks, so an agent loads it with `load_skill({ name: "<name>" })` and a file beside `SKILL.md` with `load_skill({ name: "<name>", resource: "<path>" })`. It needs only the Port variables.

- The folder's `SKILL.md` frontmatter `name` is the entity's identifier and title, and must equal the folder's name (lowercase letters, digits and single hyphens, at most 64 characters).
- The frontmatter's `name`, `description` (1 to 1024 characters), `license`, `compatibility` (at most 500), `allowed-tools` and `metadata` become the entity's properties, and the body becomes `instructions`. Keys without a property (Claude Code's `argument-hint`, `disable-model-invocation`) are left out with a warning.
- Every other file git tracks in the folder becomes `{ path, content }` in `files`, so a local run publishes what CI publishes from the commit. `git add` a new file first.
- Exposed through Port MCP only (`expose_through_port_mcp: true`, `expose_through_port_ai: false`).
- Every folder is read and checked before Port is called. `--dry-run` prints each skill as `create`, `unchanged`, or `update` with the fields and files that differ from the live entity.
- An entity is replaced whole when it changes (`merge=false`), so edit the folder, not the entity in Port. Nothing is deleted: a skill whose folder is gone stays in Port until deleted by hand.
- `install` checks that the skills an agent lists under `skills` exist, so publish them before installing the line.

## The YAML file

```yaml
integration:
  installation_id: my-factory-claude   # optional, see "Which Claude integration" below

defaults:
  model: claude-sonnet-5-5             # default model of new agents
  environment: factory                 # environment of Claude stages that don't name one

environments:
  factory: {}                          # map key = Anthropic name
  # description, scope (organization | account), config (passed to Anthropic;
  # default { type: cloud, networking: { type: unrestricted } })

agents:
  demo-bug-triager:                    # map key = Anthropic name
    system_prompt: You triage bug reports...
    skills: [triage-bugs]              # optional, identifiers of _ai_skill entities
    # model, description,
    # port_mcp: true (default) adds the Port MCP server and an always-allowed toolset for it,
    # config: anything else Anthropic's create agent takes (tools, mcp_servers, skills, ...)
    config:
      tools:                           # optional, limits the Port MCP tools the agent can call
        - type: agent_toolset_20260401
        - type: mcp_toolset
          mcp_server_name: mcp.port.io # the host of PORT_MCP_URL, or your name for a server with that URL
          default_config: { enabled: false }
          configs:
            - { name: get_work_item, enabled: true, permission_policy: { type: always_allow } }
            - { name: report_work_item, enabled: true, permission_policy: { type: always_allow } }

workflows:                             # optional, workflows for custom_workflow stages
  bug_reproduce:                       # map key = workflow identifier
    title: Reproduce a bug
    nodes: [...]                       # sent to POST /v1/workflows as is
    connections: [...]

service_accounts:                      # optional, see "Execution identity" below
  claude-user@serviceaccounts.getport.io:
    role: Member                       # default Member; title defaults to the part before @

github:                                # optional, see "GitHub" below
  token_secret: __GITHUB_OCEAN_<INSTALLATION>_<ORG>_ACCESS_TOKEN
  # mcp: false                         # skip the MCP server
  # mcp:
  #   identifier: github               # default; Port MCP prefixes the tools with it: github_create_pull_request
  #   allowed_tools: [create_pull_request, pull_request_read, ...]   # default: the pull request tools
  #   headers: { X-MCP-Toolsets: "default,actions" }                 # extra headers, e.g. GitHub toolsets; not Authorization

intake:                                # optional, see "Intake" below
  - type: jira
    query: any(.fields.labels[]?; . == "factory-test")

line:                                  # the Software Factory line spec (omit for shared files, see "Permissions")
  identifier: bug
  title: Bugs
  team: [platform_team]
  stages:
    - identifier: triage
      executor: claude_managed_agent
      agent: demo-bug-triager          # or agent_id: agent_... to use an agent as is
      environment: factory             # or environment_id: env_...; defaults to defaults.environment
      instructions: Triage this bug...
      session: {}                      # optional, passed to the session as is
      executor_settings:
        execution_identity:            # optional, see "Execution identity" below
          type: service_account
          identifier: claude-user@serviceaccounts.getport.io
      checkpoints: [...]
    - identifier: review
      executor: none
      executor_settings: {}
      checkpoints: [...]
```

- **Declared agents** (under `agents`) are created, or updated when an agent with that name exists, so the file stays the source of truth.
- **Port MCP** is recognized by its URL: a server you declare in `config.mcp_servers` with the Port MCP URL keeps its name, and isn't added a second time. A `mcp_toolset` you declare for it replaces the always-allowed one, so you can allow only some tools.
- **Workflows** are created, or replaced with `PUT` when they exist, before the line, and get `allowAnyoneToViewRuns: true` unless they set it. `${PORT_API_URL}` in any string is replaced with the org's API URL, since `{{ }}` belongs to workflow templates. A factory workflow takes the inputs `work_item`, `stage_run` and `prompt`, and must report its own result to `${PORT_API_URL}/v1/factory/work-items/<work_item>/report`. Port signs that call, so it needs no authorization header. See the `workflows` section above for the structure.
- **Shared files** omit `line` (and agents / environments / intake). `install` then only upserts the `blueprints` and `workflows` and applies the `permissions` of the file, which is useful for org-wide things that every factory line relies on. See "Blueprints" and "Permissions".
- **Skills** must exist as `_ai_skill` entities in the org. The CLI checks them before it changes anything and stops if a skill is missing. If the org has no `_ai_skill` blueprint, it only warns and continues. They're stored in the agent's metadata as `port_skills` (comma-separated, at most 512 characters). They don't change the agent's prompt or what it can load through Port MCP.
- **Referenced but not declared** agents and environments are reused when one with that name exists in Anthropic, and otherwise created with the defaults (the default model, Port MCP and a generic system prompt).
- **Claude stages**: the CLI turns `agent`, `environment`, `session` and `installation_id` into `executor_settings`. `instructions` stays a top-level stage property. Every other stage, and every other key, is sent to Port unchanged, and Port validates it.
- **Updating a line** never removes stages. The CLI warns about stages that exist in Port but not in the file.

### Which Claude integration

- **With an installation id** (`--installation-id <id>`, or `integration.installation_id` in the file; the flag wins): the CLI uses that integration, and installs it when the org doesn't have it, even when the org has another one.
- **Without one:** the CLI reuses the org's only Claude integration, or installs `claude-mngd-agnts` when there is none. When the org has several, it asks you to choose one.

The agent definition only holds the Port MCP URL. The credential that lets a session call Port MCP comes with the integration's `trigger_agent` action when the session starts, and acts as the stage's execution identity.

### Execution identity

A Claude stage's `executor_settings.execution_identity` names the service account that the agent's Port API and Port MCP calls act as. The CLI doesn't change it: it sends it to Port with the rest of `executor_settings`. From there:

1. Port checks it when the line is saved. It must be a service account of the org (`"…" does not exist` or `"…" is not a service account` otherwise), and a literal email, not a `{{ }}` template. Only admins can set or change it. The CLI's client credentials count as an admin, so this only stops changes made by people.
2. The system workflow passes it to the `run_claude` node as its `executionIdentity`.
3. When the integration claims the run, Port mints a short-lived token for that service account and hands it to the session.

The service account needs rights to what the agent does through Port MCP. To report, it must be allowed to update the line's work items, which by default means an admin, or a moderator of `_factory_work_item`. The CLI creates accounts as `Member`, so a new account can't report until you grant it that right, for example to a team it belongs to. To do so without using the UI, see "Permissions".

A stage without `execution_identity` gets no Port credential, so its agent can't call Port MCP, including to report, and the stage times out. Changing a stage's identity starts the next try in a new session, since the integration only continues a session as the identity that started it.

### Service accounts

`install` creates every service account the file names that the org doesn't have yet: each stage's `execution_identity`, and each key of the optional `service_accounts` map. It creates them before the line, since Port checks the identities when the line is saved.

- **New accounts** are created as active `_user` entities of type `Service Account` with the role `Member`, the least-privileged role. A member can't update the line's work items, so grant that right to the account, or to a team it belongs to, with a `permissions` file (see "Permissions"). Set `role` (and `title`) under `service_accounts` to change the role, for example to `Admin` when you want the account to report without a grant.
- **Existing users** are reused as they are: the CLI never changes their role or title. A user with that email that isn't a service account stops the install before anything changes.
- **Emails** must end with `@serviceaccounts.getport.io`; the file is rejected otherwise.
- **Credentials:** Port returns the new account's client ID and secret only once. The CLI uses them in memory to connect the account to the GitHub MCP server (see below), and never prints or saves them.

`--dry-run` lists each service account as `create` or `reuse`.

### GitHub

With a `github` section, agents open and merge pull requests through Port MCP, with a GitHub token Port keeps fresh. No vault or personal token is needed.

`token_secret` names an org secret with a GitHub token, usually the one Port's GitHub app rotates: `__GITHUB_OCEAN_<INSTALLATION>_<ORG>_ACCESS_TOKEN` (Port resolves system secrets in an MCP server only when their name ends in `_ACCESS_TOKEN`). `install` then:

1. **Creates or updates the `_mcp_server` entity** (`github` by default): GitHub's MCP server (`https://api.githubcopilot.com/mcp/`), the header `Authorization: {{ .secrets["<token_secret>"] }}`, the allowed tools and `exposed: true`. Port resolves the secret on every call, so a rotated token is picked up right away. Referencing a system secret needs an admin.
2. **Connects every service account in the file to it**, the way the "Connect" button in Port does, signed in as that account. A new account uses the credentials Port just returned. **An existing account gets new client credentials** (`POST /v1/rotate-credentials/<email>`), since Port shows them only once; the factory doesn't use them, as the integration mints a token for each run. It then checks that Port can use the server as that account.

Port MCP then lists the server's tools for the agents that run as these accounts (`github_create_pull_request`, `github_merge_pull_request`, ...).

`allowed_tools` only filters: the server must also offer the tool. GitHub's server offers its default toolset at `https://api.githubcopilot.com/mcp/`; other tools, such as the Actions tools (`actions_list`, `actions_get`, `get_job_logs`), need their toolset turned on with the `X-MCP-Toolsets` header. Set it under `github.mcp.headers`. Install writes these headers with `Authorization`, which always comes from `token_secret` and can't be set there.

**Repo mounts.** A stage's `session.resources` repos are cloned and pushed with the same token. The CLI sets `executor_settings.git_access_token: <token_secret>` (the secret's name, not a template) on every Claude stage that doesn't set its own. The factory's system workflow reads that secret on every try and passes it to `trigger_agent` as `gitAccessToken`, so a rotating token is always fresh: no `GITHUB_TOKEN`, no integration-level GitHub token and no scheduled resync. Only admins can set it, which the CLI's credentials are.

### Intake

Integrations file work items by creating `_factory_work_item` entities, and the factory starts each one as soon as it's created. A line's `intake` list says which Jira issues it takes:

```yaml
intake:
  - type: jira
    query: .fields.issuetype.name == "Bug"   # required, jq
    jql: project = BUG                       # optional
    # installation_id: jira                  # optional; otherwise the org's only Jira integration
    # title, description, source_url: optional jq overrides
```

For each entry, `install` adds an `issue` resource to that Jira integration that files matching issues on this line, or replaces the one it added on an earlier run. The integration's other resources, including other lines' intake, stay as they are. Each Jira integration can appear once per line.

- **Filters:** `query` is jq and runs on every issue Jira returns. `jql` is optional and only narrows what Jira returns, so a resync fetches less.
- **Several lines:** every line adds its own resource, so keep their queries from matching the same issue. When two do, the issue is filed on whichever line's resource syncs first, and Port refuses the other's attempt to move it.
- **Mapped:**
  - the identifier `jira-<key>`, so a resync updates the same item;
  - the title (`.fields.summary` unless `title` overrides it);
  - the description (Jira's rich text turned into plain text, unless `description` overrides it);
  - `source_system`, `source_id` and `source_url`. The link takes its host from the issue's `.self`, which is the Jira
    site only when the integration reaches it directly. Through the Atlassian gateway `.self` starts with
    `api.atlassian.com`, so set `source_url` on the intake to a jq expression that names the site, for example
    `'"https://my-site.atlassian.net/browse/" + .key'`;
  - the line;
  - `requested_by`, found by the reporter's email. It's a search, so an unknown reporter doesn't create a Port user.
- **Not mapped:**
  - `state`, since the blueprint defaults it to `queued`;
  - `team`, since the item takes the line's teams when it starts;
  - `assignee`, since a resync would reset whatever triage set.
- **`enableDelete: false`:** closing or moving a ticket doesn't try to delete its work item. Port refuses to delete a started item anyway.
- **Before you start:** the CLI checks that `_factory_work_item.state` defaults to `queued`, which shows the platform accepts items from integrations. If it doesn't, an org admin re-runs `POST /v1/blueprints/system/software-factory`.

### Blueprints

A shared workflow that stores its own state (for example, which Slack thread belongs to which work item) needs a blueprint for it. Declare it under `blueprints` in a file without a `line`, keyed by identifier. The body is sent to the blueprints API as is, and Port validates it:

```yaml
blueprints:
  my_blueprint:
    title: My blueprint
    schema:
      properties:
        note: { type: string, title: Note }
      required: []
    relations: {}
```

```bash
npx factory-cli install examples/blueprints.yaml --dry-run   # which blueprints would be created or replaced
npx factory-cli install examples/blueprints.yaml
```

- **Created, or replaced with `PUT` when they exist,** before the workflows of the same file, so a workflow can use the blueprint.
- **An update replaces the whole blueprint,** so a property or relation that Port has and the file leaves out would be deleted with its data. The plan lists them and the install refuses, so the file always has to name everything the blueprint has.
- **Only without a line:** a file with both `line` and `blueprints` is refused, since blueprints are shared by every line.
- **Not exported or reverted:** `template` doesn't write blueprints, and `uninstall` doesn't delete them.

### Permissions

The factory blueprints (`_factory_line`, `_factory_stage`, `_factory_work_item`, `_factory_artifact`, `_factory_stage_run`) are shared by every line, so their permissions are org-wide too. So are the permissions of any other blueprint that lines share, such as one that an agent writes to through Port MCP: name it under `permissions` the same way. They go in their own file, without a `line`, under `permissions`:

```yaml
permissions:
  _factory_work_item:                    # a factory blueprint
    update:                              # read, register, update or unregister
      roles: [Admin, _factory_work_item-moderator]
      users: [claude-user@serviceaccounts.getport.io]
      # teams, ownedByTeam, policy: optional, passed to Port as is
    # updateProperties, updateRelations, readProperties: { <name>: { roles, users, teams } }
```

```bash
npx factory-cli install examples/permissions.yaml --dry-run   # which blueprints would change
npx factory-cli install examples/permissions.yaml
```

- **What a file does to a blueprint:** the fields you set on an action replace what's there. Fields and actions you don't list stay as they are, so `update: { users: [...] }` leaves the roles of `update` alone. A run with nothing to change writes nothing, so running it again is safe.
- **Not removed:** nothing the file doesn't mention is taken away. To revoke a grant, list the action with the principals it should keep.
- **Only without a line:** a file with both `line` and `permissions` is refused, so one line's install can't overwrite org-wide permissions that other lines rely on. A file can hold `permissions` together with `workflows` and `blueprints`.
- **Not exported or reverted:** `template` doesn't write permissions, and `uninstall` doesn't undo them.
- **Not created:** the roles, users and teams must exist in the org. Port rejects the ones that don't.
- **Any blueprint:** the key is a blueprint identifier, not only a `_factory_*` one. The blueprint must exist when the permissions are applied. A blueprint that the same file creates under `blueprints` is fine: it is created first, and its permissions are read and applied right after. A blueprint that is in neither the org nor the file stops the install before it changes anything. Permissions of another file's blueprint need that file installed first.
- **Admin only:** changing blueprint permissions needs the org admin credentials the CLI already uses.

## Examples

Primary line templates (safe to install side by side in the same org):

- [examples/bug-line.yaml](examples/bug-line.yaml): **Bug Resolution** (`triage` -> `fix` -> `review`), with clarifying questions during triage, regression-test-first PR fixes, and human approval before completion.
- [examples/vulnerability-line.yaml](examples/vulnerability-line.yaml): **Vulnerability Remediation** (`assess` -> `remediate` -> `security_review`), tailored for CVEs, dependency upgrades, and security patches.
- [examples/feature-line.yaml](examples/feature-line.yaml): **Feature Delivery** (`plan` -> `implement` -> `review`), gating on human plan approval before the builder writes code.

Additional examples:

- [examples/permissions.yaml](examples/permissions.yaml): org-wide factory blueprint permissions for service accounts.
- [examples/blueprints.yaml](examples/blueprints.yaml): shared org-wide blueprints for custom workflows.
- [examples/devin-line.yaml](examples/devin-line.yaml): minimal Devin-executor line.
- [examples/ux-improvements.yaml](examples/ux-improvements.yaml): UX proposal and PR workflow example.

## License

This project is licensed under the MIT License. See [LICENSE](LICENSE) for details.
