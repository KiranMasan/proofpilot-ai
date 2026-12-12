import { parseVerificationOutput } from "../output";
import type { AiProviderConfig, VerificationInput, VerificationProvider } from "../types";
import { AiProviderError } from "../types";
import { postJson } from "../http";
import { VERIFICATION_INSTRUCTIONS, verificationPrompt } from "../prompt";

const geminiResponseSchema = {
  type: "OBJECT",
  properties: {
    summary: { type: "STRING" },
    results: { type: "ARRAY", items: { type: "OBJECT", properties: {
      criterionId: { type: "STRING" },
      status: { type: "STRING", enum: ["SUPPORTED", "PARTIALLY_SUPPORTED", "NOT_FOUND", "INCONCLUSIVE", "CONTRADICTED"] },
      explanation: { type: "STRING" }, confidenceEstimate: { type: "NUMBER", nullable: true },
      missingInformation: { type: "ARRAY", items: { type: "STRING" } },
      suggestedAction: { type: "STRING" }, evidence: { type: "ARRAY", items: { type: "OBJECT", properties: {
        evidenceId: { type: "STRING" }, locator: { type: "STRING" }, excerpt: { type: "STRING" },
      }, required: ["evidenceId", "locator", "excerpt"] } },
    }, required: ["criterionId", "status", "explanation", "confidenceEstimate", "missingInformation", "suggestedAction", "evidence"] } },
  }, required: ["summary", "results"],
};

export function createGeminiProvider(config: AiProviderConfig, fetcher: typeof fetch = fetch): VerificationProvider {
  return {
    id: "gemini", model: config.model, mode: "AI",
    async assess(input: VerificationInput) {
      if (!config.apiKey) throw new AiProviderError("NOT_CONFIGURED");
      const parts: Array<Record<string, unknown>> = [{ text: verificationPrompt(input) }];
      for (const evidence of input.evidence) {
        if (evidence.bytes && evidence.type.startsWith("image/")) {
          parts.push({ text: `Image evidence ID: ${evidence.id}` });
          parts.push({ inlineData: { mimeType: evidence.type, data: Buffer.from(evidence.bytes).toString("base64") } });
        }
      }
      const raw = await postJson(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.model)}:generateContent`,
        { "x-goog-api-key": config.apiKey },
        { systemInstruction: { parts: [{ text: VERIFICATION_INSTRUCTIONS }] }, contents: [{ role: "user", parts }], generationConfig: { responseMimeType: "application/json", responseSchema: geminiResponseSchema } },
        fetcher,
      );
      const envelope = raw as { candidates?: Array<{ content?: { parts?: Array<{ text?: unknown }> }; finishReason?: string }> };
      const text = envelope.candidates?.[0]?.content?.parts?.map((part) => typeof part.text === "string" ? part.text : "").join("");
      if (!text || envelope.candidates?.[0]?.finishReason === "SAFETY") throw new AiProviderError("INVALID_OUTPUT");
      let decoded: unknown;
      try { decoded = JSON.parse(text) as unknown; }
      catch { throw new AiProviderError("INVALID_OUTPUT"); }
      return parseVerificationOutput(decoded);
    },
  };
}
