import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { getAuthUser } from "@/lib/auth/session";
import { dispatchLlmChat, LlmDispatchError } from "@/lib/llm/dispatch-llm";
import { VmGateway } from "@/lib/orchestrator/vm-gateway";
import { parseBootMetadata, type VlmQaResult } from "@/lib/orchestrator/vm-helpers";
import {
  VLM_QA_JSON_SCHEMA,
  VLM_QA_SYSTEM_PROMPT,
  parseVlmQaPayload,
} from "@/lib/image/vlm-qa";

async function resolveDataUrlFromPreview(
  req: NextRequest,
  previewUrl: string
): Promise<string> {
  const targetUrl = previewUrl.startsWith("http")
    ? previewUrl
    : new URL(previewUrl, req.nextUrl.origin).toString();
  const cookieHeader = req.headers.get("cookie") || "";
  const res = await fetch(targetUrl, {
    headers: cookieHeader ? { cookie: cookieHeader } : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch image (${res.status}) for VLM QA`);
  }
  const contentType = res.headers.get("content-type") || "image/png";
  const buf = Buffer.from(await res.arrayBuffer());
  return `data:${contentType};base64,${buf.toString("base64")}`;
}

async function persistVlmQaOnRecords(params: {
  userId: string;
  jobId?: string;
  taskId?: string;
  qa: VlmQaResult;
}): Promise<void> {
  const { userId, jobId, taskId, qa } = params;
  if (jobId) {
    const job = await prisma.job.findFirst({ where: { id: jobId, userId } });
    if (job?.outputFiles) {
      try {
        const arr = JSON.parse(job.outputFiles) as Array<Record<string, unknown>>;
        if (Array.isArray(arr) && arr.length > 0) {
          arr[0] = { ...arr[0], vlmQa: qa };
          await prisma.job.update({
            where: { id: job.id },
            data: { outputFiles: JSON.stringify(arr) },
          });
        }
      } catch {
        // non-fatal
      }
    }
  }
  if (taskId) {
    const task = await prisma.batchTask.findFirst({
      where: { id: taskId, batch: { userId } },
    });
    if (task?.outputFilesJson) {
      try {
        const arr = JSON.parse(task.outputFilesJson) as Array<Record<string, unknown>>;
        if (Array.isArray(arr) && arr.length > 0) {
          arr[0] = { ...arr[0], vlmQa: qa };
          await prisma.batchTask.update({
            where: { id: task.id },
            data: { outputFilesJson: JSON.stringify(arr) },
          });
        }
      } catch {
        // non-fatal
      }
    }
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getAuthUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const body = (await req.json().catch(() => ({}))) as {
      imageDataUrl?: string;
      previewUrl?: string;
      prompt?: string;
      negativePrompt?: string;
      jobId?: string;
      taskId?: string;
      imagePodTarget?: string;
      targetLlmVm?: string;
    };

    const prompt = String(body.prompt || "").trim();
    if (!prompt) {
      return NextResponse.json({ error: "Target prompt is required for VLM QA." }, { status: 400 });
    }

    let imageDataUrl = String(body.imageDataUrl || "").trim();
    if (!imageDataUrl && body.previewUrl) {
      imageDataUrl = await resolveDataUrlFromPreview(req, body.previewUrl);
    }
    if (!imageDataUrl || !imageDataUrl.startsWith("data:image/")) {
      return NextResponse.json(
        { error: "Provide imageDataUrl (data:image/...) or valid previewUrl." },
        { status: 400 }
      );
    }

    const userText = `Target prompt: ${prompt.slice(0, 1200)}${
      body.negativePrompt ? `\nNegative prompt: ${body.negativePrompt.slice(0, 400)}` : ""
    }`;

    // Tier 1: On-Pod copilot_split (:8190 via /copilot/eval)
    if (body.imagePodTarget) {
      const podVm = await prisma.vmInstance.findUnique({
        where: { userId_target: { userId: user.userId, target: body.imagePodTarget } },
      });
      const podMeta = parseBootMetadata(podVm?.bootMetadataJson);
      if (
        podVm &&
        podVm.status === "ONLINE" &&
        podVm.publicUrl &&
        podMeta?.topologyMode === "copilot_split"
      ) {
        const t0 = Date.now();
        try {
          const copilotRes = await VmGateway.callJson<{
            choices?: Array<{ message?: { content?: string } }>;
          }>(podVm, "/copilot/eval", {
            method: "POST",
            targetPort: 9999,
            timeoutMs: 45_000,
            body: JSON.stringify({
              model: "Qwen3-VL-8B-Instruct",
              temperature: 0.1,
              max_tokens: 600,
              messages: [
                { role: "system", content: VLM_QA_SYSTEM_PROMPT },
                {
                  role: "user",
                  content: [
                    { type: "text", text: userText },
                    { type: "image_url", image_url: { url: imageDataUrl } },
                  ],
                },
              ],
            }),
          });
          const raw = copilotRes.choices?.[0]?.message?.content || "";
          const qa = parseVlmQaPayload(raw, {
            evaluatedBy: "Qwen3-VL-8B (On-Pod :8190)",
            executionRoute: "on_pod_copilot",
            latencyMs: Date.now() - t0,
          });
          await persistVlmQaOnRecords({ userId: user.userId, jobId: body.jobId, taskId: body.taskId, qa });
          return NextResponse.json({ ok: true, qa });
        } catch {
          // Fall through cleanly to Tier 2 (LLM Studio 2xT4) / Tier 3 (Vault Cloud)
        }
      }
    }

    // Tier 2 (LLM Studio Qwen3.8-27B VLM) & Tier 3 (Vault Vision Fallback)
    const llmRes = await dispatchLlmChat({
      userId: user.userId,
      targetVm: body.targetLlmVm || "auto",
      mode: "vision_qa",
      enableThinking: false,
      temperature: 0.1,
      maxTokens: 600,
      fallbackToVault: true,
      jsonSchema: VLM_QA_JSON_SCHEMA,
      systemPrompt: VLM_QA_SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: userText,
          imageDataUrls: [imageDataUrl],
        },
      ],
    });

    const qa = parseVlmQaPayload(llmRes.answer, {
      evaluatedBy: llmRes.model,
      executionRoute:
        llmRes.executionRoute === "vault_cloud_fallback"
          ? "vault_cloud_fallback"
          : "llm_studio_2xt4",
      latencyMs: llmRes.latencyMs,
    });

    await persistVlmQaOnRecords({ userId: user.userId, jobId: body.jobId, taskId: body.taskId, qa });
    return NextResponse.json({ ok: true, qa });
  } catch (error) {
    const status = error instanceof LlmDispatchError ? error.status : 500;
    const message = error instanceof Error ? error.message : "VLM QA evaluation failed";
    return NextResponse.json({ error: message }, { status });
  }
}
