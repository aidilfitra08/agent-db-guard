# Contributing to agent-db-guard

Thank you for helping make AI coding agents safer around databases!

## Development Setup

`agent-db-guard` uses **zero external npm dependencies** so it runs fast and auditably on Node.js 18+ across Windows, macOS, and Linux.

```bash
git clone https://github.com/aidilfitra08/agent-db-guard.git
cd agent-db-guard
npm test
```

## Guidelines for Pull Requests

1. **Zero runtime dependencies:** Keep `templates/runtime/*` and `src/*` limited to built-in `node:*` modules.
2. **Fail closed:** Any new parser or hook adapter must fail closed (`exit 2` or `deny`) on malformed input.
3. **Never weaken human-only locks:** AI agents must never be allowed to edit `.db-guard/policy.json`, hook files, or invoke `policy-cli.mjs` non-interactively.
4. **Add tests:** Every new database dialect, ORM CLI pattern, or AI agent hook protocol must include passing test cases in `test/guardrail.test.mjs`.
5. **Conventional Commits:** Use clear commit prefixes (`feat:`, `fix:`, `docs:`, `test:`, `chore:`).
