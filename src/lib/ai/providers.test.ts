import { describe, expect, it, vi } from "vitest";
import { selectProvider } from "./config";
import { createGeminiProvider } from "./providers/gemini";
import { createGroqProvider } from "./providers/groq";
import { createOllamaProvider } from "./providers/ollama";
import { createDeterministicProvider } from "./providers/deterministic";
import { AiProviderError } from "./types";

const criterionId = "a59d1f7e-fac1-4a50-b54a-19dfb8e2b307";
const evidenceId = "d22a6817-5a89-42a8-88ca-c281db8cf58e";
const input = {
  criteria: [{ id: criterionId, title: "Condition", expectedCondition: "Exact condition", validationInstructions: "" }],
  evidence: [{ id: evidenceId, type: "text/plain", extractedText: "The Exact condition is present." }],
};
const output = {
  summary: "The text contains the expected phrase.",
  results: [{ criterionId, status: "SUPPORTED", explanation: "The expected phrase is visible.", confidenceEstimate: 0.8,
    missingInformation: [], suggestedAction: "Review the evidence.",
    evidence: [{ evidenceId, locator: "text", excerpt: "Exact condition" }] }],
};
const ok = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });
const config = (id: "gemini" | "groq" | "ollama" | "deterministic") => ({
  id, model: "model-from-env", mode: id === "deterministic" ? "DEMO" as const : "AI" as const,
  hosted: id === "gemini" || id === "groq", apiKey: id === "gemini" ? "test-gemini-key" : id === "groq" ? "test-groq-key" : undefined,
  baseUrl: id === "ollama" ? "http://localhost:11434" : undefined,
});

describe("provider selection", () => {
  it("uses deterministic mode without credentials by default", () => {
    expect(selectProvider({})).toMatchObject({ id: "deterministic", mode: "DEMO", ready: true, hosted: false });
  });

  it("requires a key and configurable model for hosted providers", () => {
    expect(selectProvider({ AI_PROVIDER: "gemini", GEMINI_MODEL: "chosen-model" }).ready).toBe(false);
    expect(selectProvider({ AI_PROVIDER: "groq", GROQ_API_KEY: "test", GROQ_MODEL: "chosen-model" })).toMatchObject({ id: "groq", model: "chosen-model", ready: true });
    expect(selectProvider({ AI_PROVIDER: "unknown" }).id).toBeNull();
  });

  it("requires Ollama model and identifies a remote endpoint as hosted", () => {
    expect(selectProvider({ AI_PROVIDER: "ollama", OLLAMA_MODEL: "local-model" })).toMatchObject({ hosted: false, ready: true });
    expect(selectProvider({ AI_PROVIDER: "ollama", OLLAMA_MODEL: "remote-model", OLLAMA_BASE_URL: "https://ollama.example.test" })).toMatchObject({ hosted: true, ready: true });
  });
});

describe("provider adapters with mocked responses", () => {
  it("parses Gemini structured response and keeps the key out of the URL", async () => {
    const fetcher = vi.fn(async (url: string | URL | Request) => {
      expect(String(url)).not.toContain("test-gemini-key");
      return ok({ candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(output) }] } }] });
    }) as unknown as typeof fetch;
    await expect(createGeminiProvider(config("gemini"), fetcher).assess(input)).resolves.toMatchObject(output);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("validates Groq JSON-mode output with Zod", async () => {
    const fetcher = vi.fn(async () => ok({ choices: [{ message: { content: JSON.stringify(output) } }] })) as unknown as typeof fetch;
    await expect(createGroqProvider(config("groq"), fetcher).assess(input)).resolves.toMatchObject(output);
  });

  it("sends Ollama a JSON schema and parses local responses", async () => {
    const fetcher = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { format?: unknown; stream?: boolean };
      expect(body.stream).toBe(false);
      expect(body.format).toBeTruthy();
      return ok({ done: true, message: { content: JSON.stringify(output) } });
    }) as unknown as typeof fetch;
    await expect(createOllamaProvider(config("ollama"), fetcher).assess(input)).resolves.toMatchObject(output);
  });

  it("uses deterministic text matching as an explicitly labeled fallback", async () => {
    const provider = createDeterministicProvider(config("deterministic"));
    const result = await provider.assess(input);
    expect(provider.mode).toBe("DEMO");
    expect(result.results[0]).toMatchObject({ status: "SUPPORTED", confidenceEstimate: null, evidence: [{ evidenceId }] });
  });

  it("rejects malformed model output instead of accepting a decision", async () => {
    const invalid = { ...output, decision: "APPROVED" };
    const fetcher = vi.fn(async () => ok({ choices: [{ message: { content: JSON.stringify(invalid) } }] })) as unknown as typeof fetch;
    await expect(createGroqProvider(config("groq"), fetcher).assess(input)).rejects.toMatchObject({ code: "INVALID_OUTPUT" });
  });

  it("surfaces quota exhaustion after one bounded retry", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ error: { message: "rate limit" } }), { status: 429, headers: { "retry-after": "0" } })) as unknown as typeof fetch;
    const assessment = createGroqProvider(config("groq"), fetcher).assess(input);
    await expect(assessment).rejects.toBeInstanceOf(AiProviderError);
    await expect(assessment).rejects.toMatchObject({ code: "QUOTA_EXHAUSTED" });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("classifies provider timeouts without making a real request", async () => {
    const fetcher = vi.fn(async () => { throw new DOMException("timed out", "TimeoutError"); }) as unknown as typeof fetch;
    await expect(createOllamaProvider(config("ollama"), fetcher).assess(input)).rejects.toMatchObject({ code: "TIMEOUT" });
  });
});
