import "server-only";

import type { AiProviderConfig, AiProviderId, VerificationProvider } from "./types";
import { AiProviderError } from "./types";
import { selectProvider, type AiProviderEnvironment } from "./config";
import { createGeminiProvider } from "./providers/gemini";
import { createGroqProvider } from "./providers/groq";
import { createOllamaProvider } from "./providers/ollama";
import { createDeterministicProvider } from "./providers/deterministic";

export function readProviderConfig(environment: AiProviderEnvironment = process.env): AiProviderConfig {
  const selection = selectProvider(environment);
  if (!selection.id || !selection.model || !selection.mode || !selection.ready) throw new AiProviderError("NOT_CONFIGURED");
  const apiKey = selection.id === "gemini" ? environment.GEMINI_API_KEY : selection.id === "groq" ? environment.GROQ_API_KEY : undefined;
  const baseUrl = selection.id === "ollama" ? environment.OLLAMA_BASE_URL || "http://localhost:11434" : undefined;
  return { id: selection.id, model: selection.model, mode: selection.mode, hosted: selection.hosted, apiKey, baseUrl };
}

export function createProvider(config = readProviderConfig()): VerificationProvider {
  switch (config.id as AiProviderId) {
    case "gemini": return createGeminiProvider(config);
    case "groq": return createGroqProvider(config);
    case "ollama": return createOllamaProvider(config);
    case "deterministic": return createDeterministicProvider(config);
  }
}
