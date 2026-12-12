import "server-only";

import type { VerificationOutput } from "../../../lib/verification/contract";
import { createProvider, readProviderConfig } from "./provider";
import type { VerificationInput } from "./types";

export { AiProviderError } from "./types";
export { readProviderConfig } from "./provider";
export type { AiProviderId, VerificationInput } from "./types";

export async function verifyEvidence(input: VerificationInput): Promise<VerificationOutput> {
  const provider = createProvider(readProviderConfig());
  return provider.assess(input);
}
