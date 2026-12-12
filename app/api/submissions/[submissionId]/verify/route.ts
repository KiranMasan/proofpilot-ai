import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth/current-user";
import { getWorkspaceForUser } from "@/lib/auth/workspace-access";
import { getPrismaClient } from "@/lib/db/client";
import { hasTrustedOrigin } from "@/lib/http/request";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { AiProviderError, readProviderConfig, type VerificationInput } from "@/src/lib/ai/verification";
import { verificationOutputSchema } from "@/lib/verification/contract";
import { uuidParamSchema } from "@/lib/http/params";
import { selectProvider } from "@/src/lib/ai/config";
import { createProvider } from "@/src/lib/ai/provider";
import { z } from "zod";

export const maxDuration = 60;
type Context = { params: Promise<{ submissionId: string }> };

export async function POST(request: Request, { params }: Context) {
  if (!hasTrustedOrigin(request)) return NextResponse.json({ error: "UNTRUSTED_ORIGIN" }, { status: 403 });
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  let body: unknown = {};
  try { body = await request.json(); } catch { return NextResponse.json({ error: "INVALID_REQUEST" }, { status: 400 }); }
  const requestData = z.object({ hostedDisclosureAccepted: z.boolean().optional() }).safeParse(body);
  if (!requestData.success) return NextResponse.json({ error: "INVALID_REQUEST" }, { status: 400 });
  const selection = selectProvider(process.env);
  if (!selection.id || !selection.ready || !selection.model || !selection.mode) return NextResponse.json({ error: "AI_PROVIDER_NOT_CONFIGURED" }, { status: 503 });
  if (selection.hosted && requestData.data.hostedDisclosureAccepted !== true) return NextResponse.json({ error: "HOSTED_AI_CONSENT_REQUIRED" }, { status: 400 });
  const bucket = process.env.SUPABASE_STORAGE_BUCKET;
  if (!bucket) return NextResponse.json({ error: "STORAGE_NOT_CONFIGURED" }, { status: 503 });
  const { submissionId } = await params;
  if (!uuidParamSchema.safeParse(submissionId).success) return NextResponse.json({ error: "SUBMISSION_NOT_FOUND" }, { status: 404 });

  try {
    const membership = await getWorkspaceForUser(user);
    if (!membership) return NextResponse.json({ error: "WORKSPACE_REQUIRED" }, { status: 403 });
    const prisma = getPrismaClient();
    const submission = await prisma.submission.findFirst({
      where: { id: submissionId, task: { workspaceId: membership.workspaceId, archivedAt: null } },
      include: {
        task: true,
        evidence: { where: { uploadStatus: "STORED" }, orderBy: { uploadedAt: "asc" } },
      },
    });
    if (!submission || !submission.evidence.length || submission.evidence.length > 10) return NextResponse.json({ error: "SUBMISSION_NOT_READY" }, { status: 404 });
    if (!["SUBMITTED", "UNDER_VERIFICATION"].includes(submission.task.status)) return NextResponse.json({ error: "TASK_NOT_SUBMITTED" }, { status: 409 });
    if (submission.task.status === "UNDER_VERIFICATION") {
      const latestRun = await prisma.verificationRun.findFirst({ where: { submissionId }, orderBy: { startedAt: "desc" }, select: { status: true } });
      if (latestRun?.status !== "FAILED") return NextResponse.json({ error: "VERIFICATION_ALREADY_RUNNING_OR_COMPLETE" }, { status: 409 });
    }
    const criteria = await prisma.acceptanceCriterion.findMany({
      where: { taskId: submission.taskId, revision: submission.criteriaRevision },
      orderBy: { displayOrder: "asc" },
    });
    if (!criteria.length || criteria.length > 30) return NextResponse.json({ error: "CRITERIA_NOT_READY" }, { status: 409 });

    const supabase = await createSupabaseServerClient();
    let totalBytes = 0;
    const evidenceForModel: VerificationInput["evidence"] = [];
    for (const item of submission.evidence) {
      if (!item.mimeType.startsWith("image/") && !item.extractedText) return NextResponse.json({ error: "EVIDENCE_NOT_EXTRACTED" }, { status: 409 });
      const { data, error } = await supabase.storage.from(bucket).download(item.storagePath);
      if (error || !data) throw new Error("EVIDENCE_DOWNLOAD_FAILED");
      const bytes = new Uint8Array(await data.arrayBuffer());
      totalBytes += bytes.byteLength;
      if (bytes.byteLength !== item.fileSize || totalBytes > 8 * 1024 * 1024) throw new Error("EVIDENCE_SIZE_LIMIT");
      evidenceForModel.push({
        id: item.id,
        type: item.mimeType,
        extractedText: item.extractedText?.slice(0, 20_000) ?? null,
        ...(item.mimeType.startsWith("image/") ? { bytes } : {}),
      });
    }

    const config = readProviderConfig(process.env);
    const provider = createProvider(config);
    const run = await prisma.verificationRun.create({ data: {
      submissionId, provider: provider.id, model: provider.model, mode: provider.mode,
      status: "RUNNING", schemaVersion: "1", promptVersion: "proofpilot-verification-1",
    } });
    if (submission.task.status !== "UNDER_VERIFICATION") await prisma.task.update({ where: { id: submission.taskId }, data: { status: "UNDER_VERIFICATION" } });

    let resultData;
    let failureCode: string | null = null;
    try {
      const assessment = await provider.assess({
        criteria: criteria.map((criterion) => ({
          id: criterion.id, title: criterion.title, expectedCondition: criterion.expectedCondition,
          validationInstructions: criterion.validationInstructions,
        })),
        evidence: evidenceForModel,
      });
      resultData = constrainAssessment(assessment, criteria, submission.evidence);
    } catch (error) {
      failureCode = errorCode(error);
      resultData = criteria.map((criterion) => ({
        criterionId: criterion.id, status: "INCONCLUSIVE" as const,
        explanation: "The assessment could not be completed or validated. No conclusion was produced.",
        confidenceEstimate: null, missingInformation: ["A valid verification response is unavailable."],
        suggestedAction: "Retry the assessment or review the evidence manually.", evidence: [],
      }));
    }

    const completed = await prisma.$transaction(async (tx) => {
      for (const result of resultData) {
        await tx.criterionResult.create({ data: {
          verificationRunId: run.id, criterionId: result.criterionId, status: result.status,
          explanation: result.explanation, confidenceEstimate: result.confidenceEstimate,
          missingInformation: result.missingInformation, suggestedAction: result.suggestedAction,
          evidenceReferences: { create: result.evidence.map((reference) => ({
            evidenceId: reference.evidenceId, locator: reference.locator, excerpt: reference.excerpt,
          })) },
        } });
      }
      const updated = await tx.verificationRun.update({ where: { id: run.id }, data: {
        status: failureCode ? "FAILED" : "COMPLETED", summary: failureCode ? "Assessment unavailable; all criteria remain inconclusive." : `${provider.id === "deterministic" ? "Deterministic demo" : "AI-assisted"} assessment completed; human review is required.`,
        errorCode: failureCode, completedAt: new Date(),
      }, include: { results: { include: { evidenceReferences: true } } } });
      await tx.auditEvent.create({ data: {
        workspaceId: membership.workspaceId, taskId: submission.taskId, actorUserId: user.id,
        actorLabel: user.email ?? "Authenticated user", eventType: failureCode ? "VERIFICATION_FAILED" : "VERIFICATION_COMPLETED",
        metadata: { runId: run.id, submissionId, provider: provider.id, model: provider.model, mode: provider.mode, hostedDisclosureAccepted: config.hosted ? requestData.data.hostedDisclosureAccepted === true : null, resultCount: resultData.length },
      } });
      return updated;
    });
    const statusCode = failureCode === "QUOTA_EXHAUSTED" ? 429 : failureCode ? 502 : 200;
    return NextResponse.json({ run: completed, requiresHumanReview: true, error: failureCode }, { status: statusCode });
  } catch {
    return NextResponse.json({ error: "VERIFICATION_UNAVAILABLE" }, { status: 503 });
  }
}

function errorCode(error: unknown) {
  return error instanceof AiProviderError ? error.code : "INVALID_OUTPUT";
}

function constrainAssessment(
  output: unknown,
  criteria: Array<{ id: string }>,
  evidence: Array<{ id: string; extractedText: string | null; mimeType: string }>,
) {
  const parsed = verificationOutputSchema.parse(output);
  const criterionIds = new Set(criteria.map((item) => item.id));
  const evidenceById = new Map(evidence.map((item) => [item.id, item]));
  const received = new Map(parsed.results.map((result) => [result.criterionId, result]));
  return criteria.map((criterion) => {
    const result = received.get(criterion.id);
    if (!result || !criterionIds.has(result.criterionId)) return inconclusive(criterion.id, "No valid result was returned for this criterion.");
    const references = result.evidence.filter((reference) => {
      const source = evidenceById.get(reference.evidenceId);
      if (!source || !reference.locator.trim()) return false;
      if (source.extractedText !== null) return reference.excerpt.length > 0 && source.extractedText.includes(reference.excerpt);
      return source.mimeType.startsWith("image/") && reference.excerpt.length > 0;
    });
    if (result.status !== "INCONCLUSIVE" && references.length === 0) return inconclusive(criterion.id, "The assessment did not provide a verifiable reference to submitted evidence.");
    return { ...result, evidence: references };
  });
}

function inconclusive(criterionId: string, explanation: string) {
  return { criterionId, status: "INCONCLUSIVE" as const, explanation, confidenceEstimate: null, missingInformation: ["A traceable evidence reference is unavailable."], suggestedAction: "Review the submitted evidence manually.", evidence: [] };
}
