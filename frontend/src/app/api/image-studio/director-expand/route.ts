import { NextRequest, NextResponse } from "next/server";
import { getAuthUser } from "@/lib/auth/session";
import { dispatchLlmChat, LlmDispatchError } from "@/lib/llm/dispatch-llm";
import { IMAGE_MODEL_PACKS } from "@/lib/catalog/image-model-packs";
import { recommendWorkflowStacks } from "@/lib/workflow/recommender";

const SINGLE_SHOT_SCHEMA = JSON.stringify({
  type: "object",
  required: [
    "prompt",
    "negativePrompt",
    "pipeline",
    "recommendedPackId",
    "width",
    "height",
    "steps",
    "cfg",
    "samplerName",
    "scheduler",
    "rationale",
  ],
  properties: {
    prompt: { type: "string" },
    negativePrompt: { type: "string" },
    pipeline: { type: "string" },
    recommendedPackId: { type: "string" },
    width: { type: "integer" },
    height: { type: "integer" },
    steps: { type: "integer" },
    cfg: { type: "number" },
    samplerName: { type: "string" },
    scheduler: { type: "string" },
    rationale: { type: "string" },
  },
});

const BATCH_SCENES_SCHEMA = JSON.stringify({
  type: "object",
  required: ["title", "scenes"],
  properties: {
    title: { type: "string" },
    scenes: {
      type: "array",
      items: {
        type: "object",
        required: ["sceneKey", "title", "prompt", "negativePrompt"],
        properties: {
          sceneKey: { type: "string" },
          title: { type: "string" },
          prompt: { type: "string" },
          negativePrompt: { type: "string" },
          width: { type: "integer" },
          height: { type: "integer" },
        },
      },
    },
  },
});

export async function POST(req: NextRequest) {
  try {
    const user = await getAuthUser(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const body = (await req.json().catch(() => ({}))) as {
      mode?: "single_shot" | "batch_scenes";
      rawIdea?: string;
      styleHint?: string;
      preferredPipeline?: string;
      maxScenes?: number;
      targetLlmVm?: string;
    };

    const mode = body.mode === "batch_scenes" ? "batch_scenes" : "single_shot";
    const rawIdea = String(body.rawIdea || "").trim();
    if (!rawIdea) {
      return NextResponse.json({ error: "rawIdea / prompt text is required." }, { status: 400 });
    }

    const packList = IMAGE_MODEL_PACKS.map((p) => `${p.id} (${p.shortLabel})`).join(", ");

    if (mode === "single_shot") {
      const rec = await recommendWorkflowStacks(user.userId, { goal: rawIdea }).catch(() => null);
      const topRec = rec?.recommendations?.[0];

      const llmRes = await dispatchLlmChat({
        userId: user.userId,
        targetVm: body.targetLlmVm || "auto",
        mode: "json",
        enableThinking: false,
        temperature: 0.25,
        maxTokens: 1200,
        fallbackToVault: true,
        jsonSchema: SINGLE_SHOT_SCHEMA,
        systemPrompt: `You are Scriptoria's Visual Director compiling a single ComfyUI image shot for Kaggle Tesla T4 GPUs.
Available Image Packs: ${packList}.
Top Hardware Recommendation: ${topRec ? `${topRec.recommendedSpec.pipeline} (${topRec.title})` : "sdxl_txt2img"}.
Rules:
- Pick optimal pipeline (sdxl_txt2img | noob_vpred | animagine_v4 | anima_v1 | flux3_klein | moss_image | qwen21_edit | qwen_edit).
- For NoobAI V-Pred never include "simple background".
- Pick standard SDXL/DiT dimensions (1024x1024, 1344x768, 768x1344, 1152x896).
- Output ONLY strict JSON matching the schema.`,
        messages: [
          {
            role: "user",
            content: `User shot idea: ${rawIdea}\nStyle hint: ${body.styleHint || "auto"}\nPreferred pipeline: ${body.preferredPipeline || "auto"}`,
          },
        ],
      });

      const cleaned = llmRes.answer.replace(/^```json\s*/i, "").replace(/```\s*$/i, "").trim();
      const shot = JSON.parse(cleaned) as Record<string, unknown>;
      return NextResponse.json({
        ok: true,
        mode,
        shot,
        llmMeta: {
          model: llmRes.model,
          executionRoute: llmRes.executionRoute,
          rawDecodeTokPerSec: llmRes.rawDecodeTokPerSec,
          latencyMs: llmRes.latencyMs,
        },
      });
    }

    const maxScenes = Math.min(16, Math.max(2, Number(body.maxScenes) || 8));
    const llmRes = await dispatchLlmChat({
      userId: user.userId,
      targetVm: body.targetLlmVm || "auto",
      mode: "json",
      enableThinking: false,
      temperature: 0.2,
      maxTokens: 2048,
      fallbackToVault: true,
      jsonSchema: BATCH_SCENES_SCHEMA,
      systemPrompt: `You decompose story prose/chapter text into ${maxScenes} visually distinct, canon-accurate ComfyUI storyboard shots.
Preserve exact clothing, hair/eye colors, props, lighting, and camera framing across consecutive scenes.
Output ONLY strict JSON matching { title, scenes: [{ sceneKey, title, prompt, negativePrompt, width, height }] }.`,
      messages: [
        {
          role: "user",
          content: `Decompose into up to ${maxScenes} shots (${body.styleHint || "cinematic anime illustration"}):\n\n${rawIdea.slice(0, 9000)}`,
        },
      ],
    });

    const cleaned = llmRes.answer.replace(/^```json\s*/i, "").replace(/```\s*$/i, "").trim();
    const parsed = JSON.parse(cleaned) as {
      title?: string;
      scenes?: Array<{
        sceneKey: string;
        title?: string;
        prompt: string;
        negativePrompt?: string;
        width?: number;
        height?: number;
      }>;
    };

    return NextResponse.json({
      ok: true,
      mode,
      title: parsed.title || "Director Storyboard Batch",
      scenes: parsed.scenes || [],
      llmMeta: {
        model: llmRes.model,
        executionRoute: llmRes.executionRoute,
        rawDecodeTokPerSec: llmRes.rawDecodeTokPerSec,
        latencyMs: llmRes.latencyMs,
      },
    });
  } catch (error) {
    const status = error instanceof LlmDispatchError ? error.status : 500;
    const message = error instanceof Error ? error.message : "Director expansion failed";
    return NextResponse.json({ error: message }, { status });
  }
}
