# Contributing

Thank you for contributing to Memmix!

## Getting Started

1. Fork the repository and create a branch from `main` (`feat/...`, `fix/...`, `docs/...`).
2. Install dependencies and run local checks before opening a PR:
   - `pnpm build:packages`
   - `pnpm typecheck`
   - `pnpm --filter @memmix/core test`
   - `python -m pytest packages/python/tests`
3. Keep PR titles aligned with [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `chore:`, `docs:`, `ci:`, `refactor:`).

## Pull Request Checklist

- [ ] Changes are scoped and tested (Node & Python parity preserved where applicable)
- [ ] No secrets, tokens, or `.env` files are committed
- [ ] Documentation (`README.md` / `llms.txt`) updated if CLI commands or behavior changed
