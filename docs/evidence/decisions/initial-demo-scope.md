# Decision: browser-local deterministic demo as the first runnable slice

**Date:** 2026-12-13
**Status:** Interim implementation decision

## Context

The user authorized implementation and supplied a requirement for a usable credential-free demo mode. The repository has no authentication, database URL, storage credentials, OpenAI key, or deployment project. A public unauthenticated application that claims to store or analyze sensitive files would misrepresent its behavior and create avoidable risk.

## Decision

Implement a browser-local demo for the first runnable slice. It persists task and evidence metadata in local storage, never uploads file bytes, and uses a deterministic rule that reports only whether evidence metadata is linked to a criterion. It makes no AI accuracy/confidence claim. Human review remains an explicit separate action. The UI and README disclose that the data is local, not private/shared, and not suitable for confidential evidence.

Add PostgreSQL Prisma schema and provider packages as groundwork, but do not claim runtime integrations are connected. Do not deploy publicly until authentication, server-side authorization, persistence, private storage, and validation are implemented.

## Consequences

- Judges can explore a functional local flow without external credentials.
- The browser demo does not satisfy production persistence, evidence storage, AI verification, multi-user authorization, or durable audit requirements.
- Real integrations and associated failure/security tests remain high-priority implementation work.
