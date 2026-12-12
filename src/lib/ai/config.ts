import { z } from "zod";
import type { AiProviderId, VerificationMode } from "./types";

const providerIdSchema = z.enum(["gemini", "groq", "ollama", "deterministic"]);
export type AiProviderEnvironment = Record<string, string | undefined>;
export type ProviderSelection = { id: AiProviderId | null; model: string | null; mode: VerificationMode | null; hosted: boolean; ready: boolean };

export function selectProvider(environment: AiProviderEnvironment = process.env): ProviderSelection {
  const parsed = providerIdSchema.safeParse(environment.AI_PROVIDER || "deterministic");
  if (!parsed.success) return { id: null, model: null, mode: null, hosted: false, ready: false };
  const id = parsed.data;
  const model = id === "gemini" ? environment.GEMINI_MODEL
    : id === "groq" ? environment.GROQ_MODEL
    : id === "ollama" ? environment.OLLAMA_MODEL
    : "deterministic-rules-v1";
  let hosted = id === "gemini" || id === "groq";
  const credentialReady = id === "gemini" ? Boolean(environment.GEMINI_API_KEY)
    : id === "groq" ? Boolean(environment.GROQ_API_KEY) : true;
  let baseUrlReady = true;
  if (id === "ollama") {
    const baseUrl = environment.OLLAMA_BASE_URL || "http://localhost:11434";
    try {
      const url = new URL(baseUrl);
      baseUrlReady = ["http:", "https:"].includes(url.protocol);
      hosted = !["localhost", "127.0.0.1", "::1"].includes(url.hostname);
    }
    catch { baseUrlReady = false; }
  }
  const ready = id === "deterministic" || Boolean(model && credentialReady && baseUrlReady);
  return { id, model: model ?? null, mode: id === "deterministic" ? "DEMO" : "AI", hosted, ready };
}
