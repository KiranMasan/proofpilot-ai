import { z } from "zod";

export const idempotencyKeySchema = z.string().uuid();
