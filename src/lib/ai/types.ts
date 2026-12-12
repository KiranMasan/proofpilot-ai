import type { VerificationOutput } from "../../../lib/verification/contract";

export type AiProviderId = "gemini" | "groq" | "ollama" | "deterministic";
export type VerificationMode = "AI" | "DEMO";

export type VerificationInput = {
  criteria: Array<{ id: string; title: string; expectedCondition: string; validationInstructions: string }>;
  evidence: Array<{ id: string; type: string; extractedText: string | null; bytes?: Uint8Array }>;
};

export type AiProviderConfig = {
  id: AiProviderId;
  model: string;
  mode: VerificationMode;
  hosted: boolean;
  apiKey?: string;
  baseUrl?: string;
};

export interface VerificationProvider {
  readonly id: AiProviderId;
  readonly model: string;
  readonly mode: VerificationMode;
  assess(input: VerificationInput): Promise<VerificationOutput>;
}

export type AiProviderErrorCode =
  | "NOT_CONFIGURED"
  | "QUOTA_EXHAUSTED"
  | "TIMEOUT"
  | "UNAVAILABLE"
  | "AUTHENTICATION"
  | "INVALID_OUTPUT"
  | "REQUEST_FAILED";

export class AiProviderError extends Error {
  constructor(readonly code: AiProviderErrorCode) {
    super(code);
    this.name = "AiProviderError";
  }
}
