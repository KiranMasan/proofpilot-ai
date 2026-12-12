export function canReadEvidence(
  evidence: { workspaceId: string; uploadStatus: string },
  authenticatedWorkspaceId: string,
) {
  return evidence.workspaceId === authenticatedWorkspaceId && evidence.uploadStatus === "STORED";
}
