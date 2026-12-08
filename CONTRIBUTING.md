# Contributing to Port Factory CLI

Thank you for your interest in contributing to Port Factory CLI. This document covers local setup, verification, and the pull request process.

## Development Setup

### Prerequisites

- **Node.js 22+**: Required to run the CLI and test suite (`engines.node >= 22`)
- **npm**: Bundled with Node.js

### Getting Started

1. **Clone the repository**

```bash
git clone https://github.com/port-labs/port-factory-cli.git
cd port-factory-cli
```

2. **Install dependencies**

```bash
npm ci
```

3. **Run the CLI locally**

```bash
node bin/factory-cli.js --help
```

4. **Run typecheck and tests**

```bash
npm run typecheck
npm test
```

## Project Structure

```
port-factory-cli/
├── bin/
│   └── factory-cli.js       # Node CLI entrypoint (registers tsx/esm)
├── examples/                # Sample line, blueprint, and permission YAML files
├── src/
│   ├── index.ts             # Commander CLI commands (install, install-skills, template, uninstall, validate-devin-port-mcp)
│   ├── config.ts            # Environment variable configuration
│   ├── spec.ts              # Zod schemas and YAML spec loader
│   ├── lineLimits.ts        # Pre-install validation of Port line size limits
│   ├── permissions.ts       # Blueprint permission merge/diff helpers
│   ├── anthropic/           # Anthropic managed agent and environment planning/apply
│   ├── executors/           # Executor handlers (Claude, Devin) and preflight registry
│   ├── integrations/        # Port integration lookup helpers
│   ├── port/                # Port API client with token caching and 401 retry
│   ├── steps/               # Install/template/uninstall steps (blueprints, workflows, intake, skills, service accounts, GitHub MCP, permissions)
│   └── utils/               # Shared utilities
├── package.json
└── tsconfig.json
```

## Development Workflow

1. Create a branch from `main`: `git checkout -b feat/my-change`
2. Make your changes in TypeScript under `src/`
3. Add or update unit tests (`src/**/*.test.ts`) using `node:test` and `node:assert/strict`
4. Run `npm run typecheck` and `npm test`
5. Update `README.md` and `CHANGELOG.md` for user-facing changes
6. Commit using conventional commit messages and open a pull request

### Commit Message Format

Use conventional commits:

```
type(scope): subject
```

Common types: `feat`, `fix`, `docs`, `refactor`, `test`, `chore`.

Examples:

```
feat(github-mcp): support custom headers on GitHub MCP server
fix(port): retry once with a fresh token after 401
docs(readme): document installation from GitHub
```

## Code Style

- Keep TypeScript strict (`tsconfig.json` has `strict: true` and `verbatimModuleSyntax: true`)
- Use explicit `.ts` extensions on relative imports
- Keep preflight checks read-only so `--dry-run` never mutates Port or Anthropic
- Validate inputs with Zod schemas and return actionable error messages

## Pull Request Guidelines

- Include tests for new behavior and bug fixes
- Ensure CI (`npm run typecheck` and `npm test`) passes
- Do not commit credentials, tokens, or org-specific identifiers in code or example files
- Keep PRs focused and update `README.md` when flags or YAML fields change

## Getting Help

- **Issues**: Open an issue at https://github.com/port-labs/port-factory-cli/issues for bugs or feature requests

## License

By contributing, you agree that your contributions will be licensed under the MIT License. See [LICENSE](LICENSE).
