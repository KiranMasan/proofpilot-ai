# Supabase integration-test plan

This is a preparation plan; **no live Supabase integration test has run or passed**. Run only against a dedicated, disposable, newly created test project. Never target production or a project containing evidence that must be preserved. Keep all credentials in ignored local `.env.local` or CI secret storage; never print them in test output.

## Test environments

### Deterministic CI

- Existing Vitest domain/adapter tests use fixtures and mocked provider `fetch`; retain these with no Supabase keys and no network calls.
- Add handler/service tests with mocked Supabase Auth, Prisma, and Storage for fast authorization/error coverage.
- Add an optional `test:integration` suite gated on explicit test-only connection variables. It must refuse to run if project/environment identity is production or if the dedicated test marker is absent.
- Do not place real user credentials or project secrets in `.env.example` or ordinary CI logs.

### Dedicated live Supabase project

1. Owner creates and confirms a new isolated project. The current environment has no connected project-creation control.
2. Configure URL/anon key and separate runtime/migration database URLs only in ignored `.env.local` or CI secret storage.
3. Inspect the new project's schema and migration status, then apply the reviewed migrations in [migration-order.md](migration-order.md) to this empty test project only. Do not reset it as a shortcut.
4. Create a private evidence bucket with the reviewed MIME and size restrictions. Apply the Storage policy SQL only after bucket ID/path rules are reconciled.
5. Use two test Auth accounts, User A and User B, and synthetic task/evidence content. Use a disposable test mailbox or an explicitly configured test confirmation flow. Do not disable confirmation in the challenge/demo project merely to simplify tests.
6. Cleanup only test-created rows/objects using the test application or a project known to be disposable. Preserve audit history during assertions; delete the entire dedicated project only through a separately intended owner action.

## Required scenarios

| Area | Setup/action | Expected result |
| --- | --- | --- |
| Registration | Register A and B; follow confirmation links when enabled. | One Auth identity per account; dashboard session established after confirmation/sign-in; no secrets in errors/logs. |
| Login | Valid and invalid credentials. | Valid session reaches dashboard; invalid credentials return a generic error. |
| Session restore | Reload and navigate after login; exercise token refresh in HTTPS. | Server `getUser()` still authenticates, Proxy refreshes cookies, expired/invalid tokens cannot access APIs. |
| Logout | POST logout, then revisit dashboard/API. | Session is cleared and protected endpoint returns unauthenticated/redirects. Cross-origin logout should be rejected after L-1 fix. |
| First workspace | First API/dashboard request for both users; include concurrent first requests. | Each user gets exactly one primary workspace and active membership; workspace IDs differ. |
| Workspace isolation | A creates task, uploads evidence, verifies, and reads activity. B requests each A task/submission/evidence/activity ID. | B receives non-disclosing 404/403; no title, file name, activity, storage path, or signed URL leaks. B cannot change/archive/review A's task. |
| Task create/edit | Create a task and criteria; edit draft/allowed task and create a criteria revision. | Server validation applies; prior criteria/results remain historical; current view shows only current revision. |
| Submission/archive | Upload evidence, submit, archive; retry archive. | Submission version and audit event persist; archive is soft and history remains; task is excluded from normal active list. |
| Upload validation | Valid PNG/JPEG/WEBP/PDF/TXT/CSV; empty file, wrong signature/MIME, oversized/chunked multipart, multiple files, PDF > page limit, corrupt PDF. | Valid object stored privately; bad/oversized requests rejected; no orphan object/row remains after failed DB write. Verify bucket restrictions also block direct Storage API bypass. |
| Signed download | A downloads own stored evidence; A requests pending/failed/deleted evidence; B requests A evidence; wait >60 seconds and reuse URL. | Only A's stored evidence redirects; non-members get 404; signed URL expires; no public object URL works. |
| Deterministic verification | Configure `AI_PROVIDER=deterministic`; assess synthetic extracted text and image-only evidence. | Exact phrase behavior labeled `DEMO`; no network/provider call; image-only remains inconclusive; criterion citations point to submitted evidence; human review still required. |
| Ollama | Start local test model and configure an image-capable model only for image case. | Local run records provider/model/mode and validated output; timeout/unavailable path is inconclusive; local URL makes no hosted-consent prompt. Remote Ollama requires disclosure. |
| Gemini/Groq | **Opt-in only:** synthetic non-sensitive text, current eligible model, explicit hosted disclosure; run one request each. | Provider/model recorded; validated and grounded criterion results; quota/timeout/malformed responses remain failed/inconclusive; no auto-switch. This may use quota or incur cost depending on account and model. Never run by default CI. |
| Consent | Call hosted verification without consent, with false consent, and with true consent. | First two are rejected before Storage download or provider request; successful request writes consent acknowledgement in audit metadata. |
| Review | Complete run, request changes, resubmit/reverify, approve. Approve unresolved required criteria with/without override. Attempt review while retry is running and submit two concurrent review requests. | Explicit actor/time/submission/run recorded; unresolved required criterion needs a sufficiently long reason; in-progress run is not reviewable; only one decision wins. |
| Audit integrity | Perform each write action and compare response with task activity history; cross-workspace activity query; attempt mutation of audit endpoints/rows through app roles. | One event per successful mutation, none for rejected requests, no cross-workspace read; app has no audit edit/delete route. Document whether database-level tamper prevention is required. |
| Provider configuration | Missing key/model, unknown provider, 429, 5xx, timeout, malformed output. | Safe configuration/error state, bounded retry, no key/body in output/log, run status preserved, no silent paid/provider fallback. |

## Migration and Storage checks

- Apply only to empty test project and verify migration order/status and schema matches `prisma/schema.prisma`.
- Confirm every app table has RLS enabled and `anon`/`authenticated` table grants are revoked as intended. Verify Data API reads/writes deny access.
- Verify the actual Prisma runtime role and whether it bypasses RLS; do not infer from table flags.
- Verify private bucket settings, current bucket ID alignment, RLS SELECT/INSERT/DELETE behavior, MIME/size constraints, and direct upload attempts.
- Use User B and a removed/disabled membership to test Storage access. Test signed URL expiry and ensure no public URL is issued.
- Do not run `migrate reset`, `db push`, `TRUNCATE`, or destructive cleanup against any shared or non-disposable project.

## Reporting

For each run, record command, date, tested project label (never project secrets), account roles A/B, test count, pass/fail, and any skipped hosted checks. State explicitly whether it was mocked, local Ollama, or live Supabase/provider. A passing mocked test is not a passing live integration test. Do not report successful setup until the relevant live test actually runs.
