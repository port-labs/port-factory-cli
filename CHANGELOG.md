# Changelog

All notable changes to this project will be documented in this file.

## Unreleased

## 0.1.0 (2026-12-08)

### Added

- `install` command to install or update Port Software Factory lines, Claude managed agents and environments, shared blueprints, workflows, blueprint permissions, Jira intake resources, service accounts, and GitHub MCP configuration from YAML, with `--dry-run` planning and pre-install line size limit checks.
- `install-skills` command to publish local `SKILL.md` folders and tracked resource files to the `_ai_skill` catalog.
- `template` command to export a live factory line and its Claude agents and environments to installable YAML.
- `uninstall` command to delete a factory line (and optionally its work items via `--delete-work-items --yes`).
- `validate-devin-port-mcp` command and install preflight checks for Devin Port MCP configuration.
- Support for `github.mcp.headers` to pass extra headers (such as `X-MCP-Toolsets`) to the GitHub MCP server.
- Automatic retry with a fresh Port access token on HTTP 401 responses.
- Updating existing declared Anthropic environments to match the YAML definition during `install`.
