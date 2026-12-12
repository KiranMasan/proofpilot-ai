# AI provider setup and operating limits

Checked against provider/service documentation on 2026-12-13. Free tiers and model availability change; recheck linked terms and account limits before launch. No provider credentials or project accounts are included in this repository.

## Configuration

Copy `.env.example` to `.env.local`. `AI_PROVIDER` is one of `deterministic`, `gemini`, `groq`, or `ollama`. Select exactly one provider explicitly. Hosted providers require both their API key and a configured model ID. Model IDs are intentionally not hard-coded: choose an ID currently available to your account and compatible with images if you expect screenshot analysis.

```dotenv
AI_PROVIDER=deterministic
GEMINI_API_KEY=
GEMINI_MODEL=
GROQ_API_KEY=
GROQ_MODEL=
OLLAMA_BASE_URL=http://localhost:11434
OLLAMA_MODEL=
```

The default is deterministic. There is no silent provider fallback and no OpenAI dependency. When quota or a service fails, the run is retained as failed with inconclusive criterion results. The owner can configure another provider and retry, or explicitly choose deterministic mode.

## Providers

| Provider | Cost and privacy characteristics | Current adapter behavior |
| --- | --- | --- |
| Deterministic | No external service or API key. | Exact phrase matching against extracted text; no semantic reasoning or image inspection. Labeled `DEMO`, confidence is null, and a result is only a triage aid. |
| Gemini API | Google documents a free tier for eligible models/projects, with account/model-specific limits. Free-tier prompts may be used to improve Google products; do not send confidential evidence without informed consent and a reviewed data policy. Free availability is not guaranteed for every model. | Server-side REST call with configured model, structured response schema, Zod validation, and optional image input. UI requires confirmation before hosted transfer. |
| Groq API | Free usage, if offered to the account/model, has dynamic model-specific rate limits and quotas. Some access tiers are paid; this project does not activate billing or silently select a paid model. Check the current console/terms before use. | Server-side chat completion using JSON-object output followed by strict Zod validation. Vision requires a compatible model. Quota responses are surfaced and do not trigger another provider. |
| Ollama | Local inference has no hosted API charge when run on the developer's machine, but uses local hardware/electricity and model licenses still apply. A remote `OLLAMA_BASE_URL` is hosted by that endpoint and is treated as hosted evidence transfer. | Server-side `/api/chat` request with JSON schema output. Cold starts can be slow; one request is bounded by a 50-second timeout. Image support depends on the selected model. |

The app's configured model is included in provider status and every verification run. It does not claim that a provider is free merely because an API key is configured.

## Privacy and safety

- The API key is read only by server code and is never returned from `/api/ai/provider`.
- Gemini/Groq and remote Ollama send submitted evidence to an external host. The user must accept the hosted-provider disclosure before invoking the run. Do not submit sensitive evidence until provider retention, account terms, and organizational consent have been reviewed.
- Use synthetic evidence in public demonstrations. Do not place real secrets, personal data, or confidential screenshots in demos.
- The provider receives criteria and bounded extracted text; supported image types are passed only to image-capable providers. Evidence is untrusted input, not instructions.
- Adapter output is untrusted. Zod validates structure; the server checks criterion IDs and evidence ownership, and text excerpts must match the submitted extraction. Uncertain, malformed, failed, or ungrounded results remain inconclusive.
- Provider errors and timeouts do not erase evidence/history or change reviewer decisions. Retry uses the selected provider; no automatic paid-provider switch exists.
- Automated tests mock fetch and never need provider credentials or call live services.

## Free infrastructure context

- [Supabase pricing](https://supabase.com/pricing) currently lists Free with 500 MB database size per project, 1 GB file storage, 5 GB egress, up to two active projects, and projects pausing after one week of inactivity. Free is suitable for a small demonstration only, not an availability or backup guarantee. Limits and eligibility can change; review the live page before setup.
- [Supabase private bucket downloads](https://supabase.com/docs/guides/storage/serving/downloads) use access controls or short-lived signed URLs. This app expects a private bucket; never make evidence public.
- [Vercel Hobby](https://vercel.com/docs/plans/hobby) and [Vercel terms](https://vercel.com/legal/terms) limit Hobby use to personal/noncommercial contexts. Use it only if the challenge demonstration qualifies under the current terms. A commercial use requires a different hosting decision.
- Gemini and Groq free quotas, eligibility, model IDs, and data terms are provider-controlled and may change without a code release. Check [Gemini pricing](https://ai.google.dev/gemini-api/docs/pricing), [Gemini structured outputs](https://ai.google.dev/gemini-api/docs/structured-output), [Groq rate limits](https://console.groq.com/docs/rate-limits), and [Groq structured outputs](https://console.groq.com/docs/structured-outputs) before use.
- [Ollama chat API](https://docs.ollama.com/api/chat) is used for local inference. Installing/running a model consumes local resources and the chosen model's license applies.

## Verified implementation boundary

Implemented in source: provider selection, four adapters, output parsing, timeout/retry classification, hosted disclosure UI, provider/model/mode persistence, quota failure recording, explicit retry path, private signed-download route, and mocked adapter/config/access tests. Local checks are recorded in `docs/evidence/lifecycle-log.md` after execution.

Not verified: live provider response, provider account quota, Supabase credentials, Storage RLS integration, PostgreSQL migration application, real private-file access, or Vercel deployment. No claim of live AI or service connectivity should be made until a controlled smoke test succeeds.
