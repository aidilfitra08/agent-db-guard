## Summary

<!-- Briefly describe what this PR changes and why. -->

## Security & Guardrail Impact Checklist

- [ ] `npm test` passes locally across all agent protocols
- [ ] No weakening of default `read_only` behavior or `failClosed` hook handling
- [ ] Human-only anti-tamper protections on `.db-guard/policy.json`, agent hooks, and `policy-cli.mjs` remain intact
- [ ] New SQL/NoSQL dialect or ORM CLI patterns include regression tests in `test/guardrail.test.mjs`
