import type { VlmQaResult } from "@/lib/orchestrator/vm-helpers";

export const VLM_QA_JSON_SCHEMA = JSON.stringify(
  {
    type: "object",
    required: [
      "overallScore",
      "promptAdherence",
      "anatomyScore",
      "charConsistency",
      "defects",
      "retryRecommended",
      "suggestedPromptFix",
    ],
    properties: {
      overallScore: { type: "integer", minimum: 0, maximum: 100 },
      promptAdherence: { type: "integer", minimum: 0, maximum: 100 },
      anatomyScore: { type: "integer", minimum: 0, maximum: 100 },
      charConsistency: { type: "integer", minimum: 0, maximum: 100 },
      defects: { type: "array", items: { type: "string" } },
      retryRecommended: { type: "boolean" },
      suggestedPromptFix: { type: "string" },
      suggestedNegativeFix: { type: "string" },
    },
  },
  null,
  2
);

export const VLM_QA_SYSTEM_PROMPT = [
  "You are a strict Visual Quality Assurance inspector for AI-generated story art.",
  "Evaluate the attached image against the target prompt for prompt adherence, anatomy/hands/eyes, character/prop consistency, and rendering artifacts (extra limbs, melted faces, text gibberish, bad lighting).",
  "Score each rubric axis 0..100. Set retryRecommended=true if overallScore < 75 or if severe anatomy/prompt defects exist.",
  "Provide a concise, drop-in improved prompt in suggestedPromptFix (and optional additions in suggestedNegativeFix).",
  "Respond ONLY with valid JSON matching the requested schema. No markdown fences or commentary.",
].join(" ");

function clampScore(v: unknown, fallback = 75): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(100, Math.round(n)));
}

export function parseVlmQaPayload(
  rawText: string,
  meta: {
    evaluatedBy: string;
    executionRoute: VlmQaResult["executionRoute"];
    latencyMs: number;
  }
): VlmQaResult {
  const cleaned = rawText
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();
  const parsed = JSON.parse(cleaned) as Record<string, unknown>;
  const overallScore = clampScore(parsed.overallScore, 75);
  const defects = Array.isArray(parsed.defects)
    ? parsed.defects.map((d) => String(d).trim()).filter(Boolean).slice(0, 8)
    : [];

  return {
    overallScore,
    promptAdherence: clampScore(parsed.promptAdherence, overallScore),
    anatomyScore: clampScore(parsed.anatomyScore, overallScore),
    charConsistency: clampScore(parsed.charConsistency, overallScore),
    defects,
    retryRecommended:
      typeof parsed.retryRecommended === "boolean"
        ? parsed.retryRecommended
        : overallScore < 75,
    suggestedPromptFix: String(parsed.suggestedPromptFix || "").trim(),
    suggestedNegativeFix: parsed.suggestedNegativeFix
      ? String(parsed.suggestedNegativeFix).trim()
      : undefined,
    evaluatedBy: meta.evaluatedBy,
    executionRoute: meta.executionRoute,
    latencyMs: Math.max(0, Math.round(meta.latencyMs)),
    evaluatedAt: new Date().toISOString(),
  };
}

export function getQaTier(score: number): "pass" | "warn" | "retry" {
  if (score >= 80) return "pass";
  if (score >= 60) return "warn";
  return "retry";
}
