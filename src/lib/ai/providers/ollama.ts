import { parseVerificationOutput } from "../output";
import type { AiProviderConfig, VerificationInput, VerificationProvider } from "../types";
import { AiProviderError } from "../types";
import { parseJsonText, postJson } from "../http";
import { VERIFICATION_INSTRUCTIONS, verificationPrompt } from "../prompt";

export function createOllamaProvider(config: AiProviderConfig, fetcher: typeof fetch = fetch): VerificationProvider {
  return {
    id: "ollama", model: config.model, mode: "AI",
    async assess(input: VerificationInput) {
      if (!config.baseUrl) throw new AiProviderError("NOT_CONFIGURED");
      const messages: Array<Record<string, unknown>> = [
        { role: "system", content: VERIFICATION_INSTRUCTIONS },
        { role: "user", content: verificationPrompt(input) },
      ];
      for (const item of input.evidence) {
        if (item.bytes && item.type.startsWith("image/")) messages.push({
          role: "user", content: `Image evidence ID: ${item.id}. Assess only visible details in this image.`,
          images: [Buffer.from(item.bytes).toString("base64")],
        });
      }
      const raw = await postJson(`${config.baseUrl.replace(/\/$/, "")}/api/chat`, {}, {
        model: config.model,
        stream: false,
        format: ollamaJsonSchema,
        messages,
        options: { temperature: 0 },
      }, fetcher, { timeoutMs: 50_000, maxAttempts: 1 });
      const envelope = raw as { message?: { content?: unknown }; done?: boolean };
      if (envelope.done === false) throw new AiProviderError("INVALID_OUTPUT");
      return parseVerificationOutput(parseJsonText(envelope.message?.content));
    },
  };
}

const ollamaJsonSchema = {
  type: "object", required: ["summary", "results"], additionalProperties: false,
  properties: {
    summary: { type: "string" },
    results: { type: "array", items: { type: "object", required: ["criterionId", "status", "explanation", "confidenceEstimate", "missingInformation", "suggestedAction", "evidence"], additionalProperties: false, properties: {
      criterionId: { type: "string" }, status: { type: "string", enum: ["SUPPORTED", "PARTIALLY_SUPPORTED", "NOT_FOUND", "INCONCLUSIVE", "CONTRADICTED"] },
      explanation: { type: "string" }, confidenceEstimate: { type: ["number", "null"] },
      missingInformation: { type: "array", items: { type: "string" } }, suggestedAction: { type: "string" },
      evidence: { type: "array", items: { type: "object", required: ["evidenceId", "locator", "excerpt"], additionalProperties: false, properties: {
        evidenceId: { type: "string" }, locator: { type: "string" }, excerpt: { type: "string" },
      } } },
    } } },
  },
};
