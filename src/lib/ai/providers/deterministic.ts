import { parseVerificationOutput } from "../output";
import type { AiProviderConfig, VerificationInput, VerificationProvider } from "../types";

export function createDeterministicProvider(config: AiProviderConfig): VerificationProvider {
  return {
    id: "deterministic", model: config.model, mode: "DEMO",
    async assess(input: VerificationInput) {
      const result = {
        summary: "Deterministic demo check; no generative model was called. Human review is required.",
        results: input.criteria.map((criterion) => {
          const texts = input.evidence.filter((item) => item.extractedText?.trim());
          const normalizedExpected = normalize(criterion.expectedCondition);
          const matching = texts.map((item) => ({ item, excerpt: findExactExcerpt(item.extractedText!, normalizedExpected) })).find(({ excerpt }) => excerpt !== null);
          if (matching?.excerpt) return {
            criterionId: criterion.id, status: "SUPPORTED" as const,
            explanation: "Demo rule: the expected condition appears as an exact case-insensitive phrase in extracted text. This is not semantic verification.",
            confidenceEstimate: null, missingInformation: [], suggestedAction: "A human reviewer should inspect the cited source file.",
            evidence: [{ evidenceId: matching.item.id, locator: "exact phrase in extracted text", excerpt: matching.excerpt }],
          };
          const textSource = texts[0];
          if (textSource) return {
            criterionId: criterion.id, status: "NOT_FOUND" as const,
            explanation: "Demo rule: the exact expected phrase was not found in extracted text. Synonyms and meaning are not assessed.",
            confidenceEstimate: null, missingInformation: ["The deterministic check only searches exact phrases."],
            suggestedAction: "Review the evidence manually or try a configured AI provider.",
            evidence: [{ evidenceId: textSource.id, locator: "extracted text checked", excerpt: textSource.extractedText!.slice(0, 1000) || "(empty extracted text)" }],
          };
          const image = input.evidence.find((item) => item.type.startsWith("image/"));
          return {
            criterionId: criterion.id, status: "INCONCLUSIVE" as const,
            explanation: "The deterministic demo cannot inspect image bytes or assess meaning.",
            confidenceEstimate: null, missingInformation: ["No extractable text is available to check."],
            suggestedAction: "Review the image manually or configure a vision-capable provider.",
            evidence: image ? [{ evidenceId: image.id, locator: "image attached; not inspected by deterministic mode", excerpt: "Image contents were not inspected." }] : [],
          };
        }),
      };
      return parseVerificationOutput(result);
    },
  };
}

function normalize(value: string) { return value.trim().replace(/\s+/g, " ").toLocaleLowerCase(); }

function findExactExcerpt(text: string, normalizedPhrase: string) {
  if (!normalizedPhrase) return null;
  const normalizedText = text.toLocaleLowerCase();
  const index = normalizedText.indexOf(normalizedPhrase);
  return index >= 0 ? text.slice(index, index + normalizedPhrase.length) : null;
}
