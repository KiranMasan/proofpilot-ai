import { verificationOutputSchema, type VerificationOutput } from "../../../lib/verification/contract";
import { AiProviderError } from "./types";

export function parseVerificationOutput(value: unknown): VerificationOutput {
  const result = verificationOutputSchema.safeParse(value);
  if (!result.success) throw new AiProviderError("INVALID_OUTPUT");
  return result.data;
}
