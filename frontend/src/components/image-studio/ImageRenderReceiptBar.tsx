"use client";

import React from "react";
import {
  CheckCircle2,
  AlertTriangle,
  Cpu,
  Clock,
  Copy,
  Check,
  Lock,
  Sparkles,
  RotateCcw,
  Loader2,
  Flame,
} from "lucide-react";
import type { ImageRenderReceiptV1 } from "@/types/media-contract";
import { getQaTier } from "@/lib/image/vlm-qa";

interface ImageRenderReceiptBarProps {
  receipt: ImageRenderReceiptV1;
  onLockSeed?: (seed: string) => void;
  onRunVlmQa?: () => void;
  qaRunning?: boolean;
  onRerollWithVlmFix?: (promptFix: string, negativeFix?: string) => void;
}

export function ImageRenderReceiptBar({
  receipt,
  onLockSeed,
  onRunVlmQa,
  qaRunning,
  onRerollWithVlmFix,
}: ImageRenderReceiptBarProps) {
  const [copiedSeed, setCopiedSeed] = React.useState(false);
  const m = receipt.metrics;
  const qa = receipt.vlmQa;
  const qaTier = qa ? getQaTier(qa.overallScore) : null;

  return (
    <div className="mt-2 space-y-1.5 border-t border-zinc-800/80 pt-2 font-mono text-[10px] tabular-nums">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="inline-flex items-center gap-1 rounded border border-emerald-500/35 bg-emerald-950/30 px-1.5 py-0.5 text-emerald-300">
          <Cpu className="size-2.5" />
          {(receipt.target || m?.gpuTarget || "GPU").toUpperCase()}
          {m?.hotCacheHit && (
            <span className="ml-0.5 inline-flex items-center text-amber-300" title="Checkpoint was hot in VRAM">
              <Flame className="size-2.5" /> HOT
            </span>
          )}
        </span>

        {receipt.resolution && (
          <span className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-zinc-200">
            {receipt.resolution}
          </span>
        )}

        {(receipt.steps || receipt.cfg) && (
          <span className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-zinc-300">
            {receipt.steps ?? "—"}st · CFG {receipt.cfg ?? "—"}
          </span>
        )}

        {receipt.samplerName && (
          <span className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-zinc-400">
            {receipt.samplerName}/{receipt.scheduler || "normal"}
          </span>
        )}

        {receipt.seed && (
          <span className="inline-flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-cyan-300">
            Seed {receipt.seed}
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(receipt.seed!);
                setCopiedSeed(true);
                setTimeout(() => setCopiedSeed(false), 1200);
              }}
              title="Copy seed"
              className="text-zinc-400 hover:text-white"
            >
              {copiedSeed ? <Check className="size-2.5 text-emerald-400" /> : <Copy className="size-2.5" />}
            </button>
            {onLockSeed && (
              <button
                type="button"
                onClick={() => onLockSeed(receipt.seed!)}
                title="Lock seed into Studio form"
                className="text-zinc-400 hover:text-cyan-200"
              >
                <Lock className="size-2.5" />
              </button>
            )}
          </span>
        )}

        {m?.samplerSecPerIt != null && (
          <span className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-emerald-300">
            {m.samplerSecPerIt} s/it
          </span>
        )}

        {m && (
          <span className="inline-flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900/70 px-1.5 py-0.5 text-zinc-400">
            <Clock className="size-2.5" />
            Load {(m.modelLoadMs / 1000).toFixed(1)}s · VAE {(m.vaeDecodeMs / 1000).toFixed(1)}s · Sync {(m.driveUploadMs / 1000).toFixed(1)}s
          </span>
        )}

        {qa ? (
          <span
            className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-semibold ${
              qaTier === "pass"
                ? "border-emerald-500/40 bg-emerald-950/35 text-emerald-300"
                : qaTier === "warn"
                ? "border-amber-500/40 bg-amber-950/35 text-amber-200"
                : "border-rose-500/45 bg-rose-950/35 text-rose-200"
            }`}
            title={`Prompt ${qa.promptAdherence} · Anatomy ${qa.anatomyScore} · Char ${qa.charConsistency} (${qa.evaluatedBy})`}
          >
            {qaTier === "pass" ? <CheckCircle2 className="size-2.5" /> : <AlertTriangle className="size-2.5" />}
            VLM QA {qa.overallScore}/100 {qa.retryRecommended ? "· Retry" : "· Pass"}
          </span>
        ) : onRunVlmQa ? (
          <button
            type="button"
            disabled={qaRunning}
            onClick={onRunVlmQa}
            className="inline-flex items-center gap-1 rounded border border-violet-500/40 bg-violet-950/30 px-1.5 py-0.5 text-violet-200 hover:bg-violet-900/40 disabled:opacity-50"
          >
            {qaRunning ? <Loader2 className="size-2.5 animate-spin" /> : <Sparkles className="size-2.5" />}
            Run VLM QA
          </button>
        ) : null}
      </div>

      {qa && (qa.defects.length > 0 || qa.suggestedPromptFix) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-zinc-800/80 bg-zinc-950/80 px-2 py-1 text-[10px]">
          <span className="truncate text-zinc-400">
            {qa.defects.length > 0 ? `Defects: ${qa.defects.join(", ")}` : `Fix: ${qa.suggestedPromptFix}`}
          </span>
          {qa.suggestedPromptFix && onRerollWithVlmFix && (
            <button
              type="button"
              onClick={() => onRerollWithVlmFix(qa.suggestedPromptFix, qa.suggestedNegativeFix)}
              className="inline-flex shrink-0 items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 font-semibold text-amber-200 hover:bg-amber-500/25"
            >
              <RotateCcw className="size-2.5" />
              Re-roll with VLM Fix
            </button>
          )}
        </div>
      )}
    </div>
  );
}
