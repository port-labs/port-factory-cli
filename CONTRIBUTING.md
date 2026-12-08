# Contributing to Port Factory CLI

## Local setup

Requires Node.js 22+ (`engines.node >= 22`).

```bash
git clone https://github.com/port-labs/port-factory-cli.git
cd port-factory-cli
npm ci

node bin/factory-cli.js --help
npm run typecheck
npm test
```

## Project structure

```
bin/factory-cli.js   # CLI entrypoint (registers tsx/esm)
examples/            # Sample line, blueprint, and permission YAML files
src/
  index.ts           # Commander CLI commands
  config.ts          # Environment variable configuration
  spec.ts            # Zod schemas and YAML spec loader
  lineLimits.ts      # Pre-install Port line size limit checks
  permissions.ts     # Blueprint permission merge/diff helpers
  anthropic/         # Anthropic managed agent and environment planning/apply
  executors/         # Executor handlers (Claude, Devin) and preflight registry
  integrations/      # Port integration lookup helpers
  port/              # Port API client with token caching and 401 retry
  steps/             # Install, template, and uninstall step modules
  utils/             # Shared utilities
```

## Workflow and guidelines

1. Branch from `main` and make changes under `src/`.
2. Add or update unit tests (`src/**/*.test.ts`) using `node:test` and `node:assert/strict`.
3. Run `npm run typecheck` and `npm test`.
4. Update `README.md` and `CHANGELOG.md` for user-facing changes.
5. Use conventional commits (`type(scope): subject`, e.g., `feat`, `fix`, `docs`, `refactor`, `test`, `chore`) and open a focused pull request.

### Code standards

- Keep TypeScript strict (`strict: true`, `verbatimModuleSyntax: true`) with explicit `.ts` extensions on relative imports.
- Keep preflight checks read-only so `--dry-run` never mutates Port or Anthropic.
- Validate inputs with Zod schemas and return actionable error messages.
- Never commit credentials, tokens, or org-specific identifiers in code or example files.

## Issues and license

Open bugs or feature requests at https://github.com/port-labs/port-factory-cli/issues. Contributions are licensed under the MIT License; see [LICENSE](LICENSE).
