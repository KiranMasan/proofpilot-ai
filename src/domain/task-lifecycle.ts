export type TaskState =
  | "DRAFT"
  | "IN_PROGRESS"
  | "SUBMITTED"
  | "UNDER_VERIFICATION"
  | "NEEDS_CHANGES"
  | "VERIFIED"
  | "REJECTED";

const allowedTransitions: Record<TaskState, readonly TaskState[]> = {
  DRAFT: ["IN_PROGRESS"],
  IN_PROGRESS: ["UNDER_VERIFICATION"],
  SUBMITTED: ["UNDER_VERIFICATION"],
  UNDER_VERIFICATION: ["IN_PROGRESS", "NEEDS_CHANGES", "VERIFIED", "REJECTED"],
  NEEDS_CHANGES: ["IN_PROGRESS"],
  VERIFIED: [],
  REJECTED: [],
};

export function canTransitionTask(from: TaskState, to: TaskState): boolean {
  return allowedTransitions[from].includes(to);
}
