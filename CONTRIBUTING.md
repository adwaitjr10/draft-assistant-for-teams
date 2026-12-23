# Contributing

Thank you for helping. Open an issue before a large change. This project has a
[code of conduct](CODE_OF_CONDUCT.md).

```sh
npm install
npm run check     # no-send check, lint, types and tests
npm run build
```
`npm run check` must pass. Read [docs/architecture.md](docs/architecture.md) first.

## What happens to a pull request
1. Bots check it first: lint, types, tests, the no-send check and the build, new
   dependencies (known vulnerabilities and licenses), and a CodeQL security
   scan. For your first contribution the maintainer has to start them.
2. A failed check shows the reason in its log. Push a fix to the same branch.
3. When everything is green, the maintainer reviews and merges.

Link the issue with "Fixes #123" so it closes by itself.

## Rules that do not change
- Only `send-button.ts` may click Send, and only for automatic replies that the user
  turned on. No code may simulate keys or submit a form in Teams.
- The agent only gets read-only tools, inside the folders of the open chat.
- No feature may depend on one agent vendor.
- Messages, drafts and file contents are never logged.

## Code
- Strict TypeScript, no `any`, explicit return types, functions of at most 40 lines.
- Full words in names, kebab-case file names, double quotes, 2 spaces.
- Every Teams selector belongs in `extension/teams-selectors.ts`. Do not guess
  selectors: use "Page outline" in the panel, which saves the page structure
  without names or text. Check that file before you share it.
- Test data must be invented. Never commit real messages, names, chat IDs or
  page copies.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org).
