import { z } from "zod";

export const taskInputSchema = z.object({
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(4000).default(""),
  objective: z.string().trim().max(2000).default(""),
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).default("MEDIUM"),
  dueDate: z.iso.datetime().nullable().optional(),
  criteria: z.array(z.object({
    title: z.string().trim().min(1).max(160),
    expectedCondition: z.string().trim().min(1).max(2000),
    validationInstructions: z.string().trim().max(2000).default(""),
    required: z.boolean().default(true),
  })).min(1).max(30),
});

export const taskUpdateSchema = taskInputSchema.partial();

export type TaskInput = z.infer<typeof taskInputSchema>;
