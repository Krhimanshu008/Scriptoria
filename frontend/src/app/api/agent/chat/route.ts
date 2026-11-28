import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { getAuthUser } from "@/lib/auth/session";
import { ensureDbSchemaReady } from "@/lib/db/ensure-schema";
import { getOrCreateWorkspaceSettings } from "@/lib/settings/workspace-settings";
import {
  callLlmWithFailover,
  resolveCandidateLlmConfigs,
  type LlmChatMessage,
} from "@/lib/agent/llm-client";
import {
  AGENT_TOOL_DEFINITIONS,
  MUTATING_AGENT_TOOLS,
  executeAgentTool,
} from "@/lib/agent/tools";
import { dispatchLlmChat } from "@/lib/llm/dispatch-llm";

const LOCAL_AGENT_ENVELOPE_SCHEMA = JSON.stringify({
  type: "object",
  required: ["action"],
  properties: {
    action: { type: "string", enum: ["call_tool", "respond"] },
    toolName: { type: "string" },
    toolArgs: { type: "object" },
    responseText: { type: "string" },
  },
});

export async function GET(req: NextRequest) {
  try {
    const user = await getAuthUser(req);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    await ensureDbSchemaReady();

    const sessionId = req.nextUrl.searchParams.get("sessionId");
    const sessions = await prisma.agentSession.findMany({
      where: { userId: user.userId },
      orderBy: { updatedAt: "desc" },
      take: 15,
    });

    const active =
      (sessionId ? sessions.find((s) => s.id === sessionId) : sessions[0]) || null;

    const messages = active
      ? await prisma.agentMessage.findMany({
          where: { sessionId: active.id },
          orderBy: { createdAt: "asc" },
          take: 50,
        })
      : [];

    return NextResponse.json({
      sessions,
      activeSession: active,
      messages: messages.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        toolCalls: m.toolCallsJson ? JSON.parse(m.toolCallsJson) : null,
        proposedAction: m.proposedActionJson ? JSON.parse(m.proposedActionJson) : null,
        createdAt: m.createdAt.toISOString(),
      })),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load agent session";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getAuthUser(req);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    await ensureDbSchemaReady();

    const body = (await req.json()) as {
      sessionId?: string;
      message?: string;
      mode?: "COPILOT" | "AUTONOMOUS";
      newSession?: boolean;
      brain?: "cloud" | "local_llm";
      targetLlmVm?: string;
    };

    const userText = String(body.message || "").trim();
    if (!userText) {
      return NextResponse.json({ error: "Message is required." }, { status: 400 });
    }

    const requestedBrain = body.brain === "local_llm" ? "local_llm" : "cloud";
    const candidates = await resolveCandidateLlmConfigs(user.userId);
    if (requestedBrain === "cloud" && candidates.length === 0) {
      return NextResponse.json(
        {
          error:
            "No valid Agentic AI Provider Key is stored in Settings Vault or environment. Add a Gemini, Groq, OpenRouter, or Ollama key in Settings → Stored Keys.",
        },
        { status: 400 }
      );
    }
    let activeProvider = candidates[0]?.provider ? String(candidates[0].provider) : "local_llm";
    let activeModel = candidates[0]?.model || "Qwen3.8-27B VLM + MTP";
    let activeBrain: "local_llm" | "cloud" | "vault_fallback" =
      requestedBrain === "local_llm" ? "local_llm" : "cloud";
    let lastTokPerSec: number | null = null;

    const settings = await getOrCreateWorkspaceSettings(user.userId);
    const mode = body.mode || settings.agentMode || "COPILOT";

    let session =
      body.sessionId && !body.newSession
        ? await prisma.agentSession.findFirst({
            where: { id: body.sessionId, userId: user.userId },
          })
        : null;

    if (!session) {
      session = await prisma.agentSession.create({
        data: {
          userId: user.userId,
          title: userText.slice(0, 48) || "Studio Direction",
          mode,
        },
      });
    } else if (session.mode !== mode) {
      session = await prisma.agentSession.update({
        where: { id: session.id },
        data: { mode },
      });
    }

    await prisma.agentMessage.create({
      data: {
        sessionId: session.id,
        role: "user",
        content: userText,
      },
    });

    const historyRows = await prisma.agentMessage.findMany({
      where: { sessionId: session.id },
      orderBy: { createdAt: "asc" },
      take: 16,
    });

    const llmMessages: LlmChatMessage[] = historyRows.map((h) => ({
      role: h.role === "assistant" ? "assistant" : "user",
      content: h.content,
    }));

    const systemPrompt = `You are Scriptoria's Agentic AI Workflow Architect, Creative Director & GPU Cluster Orchestrator for non-commercial story visualization.
Current Mode: ${mode} (${mode === "COPILOT" ? "Ask approval via mutating tools for render/batch execution or saving templates" : "Execute validated plans directly"}).
Hardware Constraints:
- Single Kaggle/Colab T4 slots have 16 GB VRAM: enforce sdxl_vae_fp16_fix for SDXL/Illustrious/NoobAI, and ModelSamplingDiscrete(zsnr=True)+RescaleCFG(0.7) for NoobAI V-Pred (avoid 'simple background').
- Dual-T4 DiT Split profile (IMAGE_DIT_DUAL_T4 on :8188 CUDA_VISIBLE_DEVICES=0,1) unlocks 32 GB aggregate VRAM (INT8 ConvRot DiT on cuda:0 + 9B Qwen TE on cuda:1) for FLUX 3 Klein, MOSS-Image 8-step DMD2, Qwen-Image 2.1, & 360° Panoramas.
- Never suggest FaceID/InstantID on 2D Anime (use NoobAI IP-Adapter Mk1 + ViT-bigG or Anima Ref Adapter v2), never use Xinsir Union on Illustrious/NoobAI (use Laxhar/Eugeoter ControlNets), and never use UNet ComfyCouple on DiT models.
${settings.systemInstructions ? `User Custom Studio Rules: ${settings.systemInstructions}` : ""}

Use tools (` +
      `get_cluster_state, search_catalog, recommend_stack_for_goal, design_modular_workflow, tune_style_prompts, save_as_workflow_manifest, compose_and_validate_workflow` +
      `) to inspect live GPUs and models, recommend best stacks for the user's style, assemble modular graphs, and keep explanations crisp and accurate.`;

    const executedTraces: Array<{ name: string; args: Record<string, unknown>; result: unknown }> = [];
    let proposedAction: {
      toolName: string;
      args: Record<string, unknown>;
      status: "PENDING_APPROVAL";
    } | null = null;
    let finalAssistantText = "";

    const loopStartedAt = Date.now();
    const CLOUDFLARE_AGENT_BUDGET_MS = 78_000;

    if (requestedBrain === "local_llm") {
      const toolBrief = AGENT_TOOL_DEFINITIONS.map((t) => {
        const props = (t.parameters as { properties?: Record<string, unknown> } | undefined)?.properties;
        return `${t.name}: ${t.description} (params: ${Object.keys(props ?? {}).join(", ")})`;
      }).join("\n");
      const localHistory = llmMessages.map((m) => ({
        role: m.role as "user" | "assistant",
        content: m.content,
      }));
      let useCloudFallback = false;

      for (let step = 0; step < 4; step++) {
        if (Date.now() - loopStartedAt > CLOUDFLARE_AGENT_BUDGET_MS) {
          finalAssistantText =
            finalAssistantText ||
            "Completed bounded tool checks within edge timeout budget. Review traces above.";
          break;
        }
        try {
          const localRes = await dispatchLlmChat({
            userId: user.userId,
            targetVm: body.targetLlmVm || "auto",
            mode: "json",
            enableThinking: false,
            temperature: 0.2,
            maxTokens: 768,
            fallbackToVault: false,
            jsonSchema: LOCAL_AGENT_ENVELOPE_SCHEMA,
            systemPrompt: `${systemPrompt}\n\nAvailable tools:\n${toolBrief}\n\nRespond ONLY as JSON: {"action":"call_tool","toolName":"...","toolArgs":{...}} OR {"action":"respond","responseText":"..."}.`,
            messages: localHistory,
          });
          activeProvider = localRes.executionRoute;
          activeModel = localRes.model;
          lastTokPerSec = localRes.rawDecodeTokPerSec ?? localRes.tokPerSec;
          if (localRes.executionRoute === "vault_cloud_fallback") {
            activeBrain = "vault_fallback";
          }

          const cleaned = localRes.answer.replace(/^```json\s*/i, "").replace(/```\s*$/i, "").trim();
          const env = JSON.parse(cleaned) as {
            action?: string;
            toolName?: string;
            toolArgs?: Record<string, unknown>;
            responseText?: string;
          };

          if (env.action !== "call_tool" || !env.toolName) {
            finalAssistantText = env.responseText || localRes.answer;
            break;
          }

          const tName = env.toolName;
          const tArgs = env.toolArgs && typeof env.toolArgs === "object" ? env.toolArgs : {};
          if (mode === "COPILOT" && MUTATING_AGENT_TOOLS.has(tName)) {
            proposedAction = {
              toolName: tName,
              args: tArgs,
              status: "PENDING_APPROVAL",
            };
            finalAssistantText =
              env.responseText ||
              "I prepared an execution plan using your live cluster state and catalog. Review and click **Approve & Execute** below when ready.";
            break;
          }

          const result = await executeAgentTool(user.userId, tName, tArgs).catch((err) => ({
            error: err instanceof Error ? err.message : "Tool failed",
          }));
          executedTraces.push({ name: tName, args: tArgs, result });
          localHistory.push({
            role: "assistant",
            content: JSON.stringify({ action: "call_tool", toolName: tName, toolArgs: tArgs }),
          });
          localHistory.push({
            role: "user",
            content: `Tool ${tName} result:\n${JSON.stringify(result).slice(0, 6000)}\nNow decide next tool or return action="respond".`,
          });
          if (step === 3) {
            finalAssistantText = env.responseText || "Completed local Co-Director tool analysis.";
          }
        } catch {
          useCloudFallback = true;
          break;
        }
      }

      if (useCloudFallback && !finalAssistantText && !proposedAction) {
        if (candidates.length === 0) {
          throw new Error(
            "Local LLM Studio pod is offline or empty, and no Cloud Vault key is configured."
          );
        }
        activeBrain = "vault_fallback";
      }
    }

    // Cloud / Vault Fallback bounded tool-calling loop (max 4 steps)
    if (!finalAssistantText && !proposedAction) {
    for (let step = 0; step < 4; step++) {
      if (Date.now() - loopStartedAt > CLOUDFLARE_AGENT_BUDGET_MS) {
        finalAssistantText = finalAssistantText || "Completed bounded tool analysis.";
        break;
      }
      const turn = await callLlmWithFailover({
        userId: user.userId,
        systemPrompt,
        messages: llmMessages,
        tools: AGENT_TOOL_DEFINITIONS,
      });
      activeProvider = turn.provider;
      activeModel = turn.model;

      if (!turn.toolCalls.length) {
        finalAssistantText = turn.text;
        break;
      }

      llmMessages.push({
        role: "assistant",
        content: turn.text,
        toolCalls: turn.toolCalls,
      });

      let pausedForApproval = false;
      for (const tc of turn.toolCalls) {
        if (mode === "COPILOT" && MUTATING_AGENT_TOOLS.has(tc.name)) {
          proposedAction = {
            toolName: tc.name,
            args: tc.args,
            status: "PENDING_APPROVAL",
          };
          llmMessages.push({
            role: "tool",
            toolCallId: tc.id,
            toolName: tc.name,
            content: JSON.stringify({
              status: "AWAITING_USER_APPROVAL",
              message: "Presented approval card to user in Co-Pilot mode.",
            }),
          });
          pausedForApproval = true;
          continue;
        }

        const result = await executeAgentTool(user.userId, tc.name, tc.args).catch((err) => ({
          error: err instanceof Error ? err.message : "Tool failed",
        }));
        executedTraces.push({ name: tc.name, args: tc.args, result });
        llmMessages.push({
          role: "tool",
          toolCallId: tc.id,
          toolName: tc.name,
          content: JSON.stringify(result).slice(0, 8000),
        });
      }

      if (pausedForApproval && !turn.text) {
        finalAssistantText =
          "I prepared an execution plan using your live cluster state and catalog. Review and click **Approve & Execute** below when ready.";
        break;
      }
      if (step === 3 && !finalAssistantText) {
        finalAssistantText = turn.text || "Completed tool analysis.";
      }
    }
    }

    const savedAssistant = await prisma.agentMessage.create({
      data: {
        sessionId: session.id,
        role: "assistant",
        content:
          finalAssistantText ||
          "Reviewed cluster and catalog. Ready for your next command.",
        toolCallsJson: executedTraces.length ? JSON.stringify(executedTraces) : null,
        proposedActionJson: proposedAction ? JSON.stringify(proposedAction) : null,
      },
    });

    return NextResponse.json({
      sessionId: session.id,
      provider: activeProvider,
      model: activeModel,
      activeBrain,
      tokPerSec: lastTokPerSec,
      message: {
        id: savedAssistant.id,
        role: savedAssistant.role,
        content: savedAssistant.content,
        toolCalls: executedTraces,
        proposedAction,
        createdAt: savedAssistant.createdAt.toISOString(),
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Agent request failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

