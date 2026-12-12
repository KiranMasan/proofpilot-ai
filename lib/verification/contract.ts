import { z } from "zod";

export const verificationOutputSchema = z.object({
  summary: z.string().max(1200),
  results: z.array(z.object({
    criterionId: z.string().uuid(),
    status: z.enum(["SUPPORTED", "PARTIALLY_SUPPORTED", "NOT_FOUND", "INCONCLUSIVE", "CONTRADICTED"]),
    explanation: z.string().max(3000),
    confidenceEstimate: z.number().min(0).max(1).nullable(),
    missingInformation: z.array(z.string().max(500)).max(10),
    suggestedAction: z.string().max(1000),
    evidence: z.array(z.object({
      evidenceId: z.string().uuid(),
      locator: z.string().max(500),
      excerpt: z.string().max(1000),
    })).max(10),
  }).strict()).max(30),
}).strict();

export type VerificationOutput = z.infer<typeof verificationOutputSchema>;
