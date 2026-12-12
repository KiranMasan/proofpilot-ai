ALTER TABLE "Task" ADD COLUMN "archivedAt" TIMESTAMP(3);

CREATE INDEX "Task_workspaceId_archivedAt_updatedAt_idx" ON "Task"("workspaceId", "archivedAt", "updatedAt");

ALTER TABLE "Evidence" ADD COLUMN "extractedText" TEXT;
