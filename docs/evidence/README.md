# ProofPilot AI lifecycle evidence

This folder records work and evidence that actually exists. It is intentionally candid about incomplete lifecycle stages. No public GitHub repository, live deployment, external service connection, customer validation, or production security review has been completed.

## Current status

| Stage | State | Evidence |
| --- | --- | --- |
| Understand | Documented from owner brief and repository inspection; no user research | `../understand/` |
| Plan | Proposed product requirements, architecture, data model, milestones | `../plan/` |
| Build | Initial browser-local demo and Prisma schema implemented | Git working tree and `decisions/initial-demo-scope.md` |
| Test | Three domain unit tests, one Playwright journey, typecheck, lint, build, schema validation and npm audit pass | `lifecycle-log.md` |
| Review | Initial self-review identified stale assessment review risk and browser-storage limitations; fixes/limitations recorded | `decisions/initial-demo-scope.md` |
| Document | README, AGENTS.md, product docs, evidence logs | Repository documentation |
| Ship | Not complete; no production deployment | Manual configuration required |
| Automate | GitHub Actions workflow authored; no remote workflow execution yet | `.github/workflows/ci.yml` |

## Evidence files

- `lifecycle-log.md`: stage-by-stage outcomes and actual check results.
- `codex-usage-log.md`: Codex capabilities used in this work.
- `model-usage-log.md`: model provenance known to this agent; no invented effort values.
- `decisions/`: material design choices and limitations.
- `screenshots/README.md`: screenshot capture status.

Update this pack as work continues. Link actual commits, CI runs, and deployment checks only after they exist.
