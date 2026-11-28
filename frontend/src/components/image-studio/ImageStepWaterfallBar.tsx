"use client";

import React from "react";
import type { ImageStageMetrics } from "@/lib/orchestrator/vm-helpers";

interface ImageStepWaterfallBarProps {
  metrics: ImageStageMetrics;
}

export function ImageStepWaterfallBar({ metrics }: ImageStepWaterfallBarProps) {
  const segments = [
    { key: "stage", label: "Stage/DL", ms: metrics.modelStageDownloadMs, color: "bg-sky-400" },
    { key: "load", label: "Model Load", ms: metrics.modelLoadMs, color: "bg-violet-400" },
    { key: "encode", label: "Encode", ms: metrics.promptEncodeMs, color: "bg-cyan-400" },
    { key: "sample", label: "KSampler", ms: metrics.ksamplerMs, color: "bg-emerald-400" },
    { key: "vae", label: "VAE/Detail", ms: metrics.vaeDecodeMs, color: "bg-amber-400" },
    { key: "drive", label: "Drive", ms: metrics.driveUploadMs, color: "bg-zinc-400" },
    { key: "qa", label: "VLM QA", ms: metrics.vlmQaMs ?? 0, color: "bg-fuchsia-400" },
  ].filter((s) => s.ms > 0);

  const total = Math.max(
    1,
    segments.reduce((sum, s) => sum + s.ms, 0)
  );

  return (
    <div className="space-y-1 font-mono text-[10px] tabular-nums">
      <div className="flex h-2 w-full overflow-hidden rounded-full bg-zinc-800">
        {segments.map((seg) => (
          <div
            key={seg.key}
            className={seg.color}
            style={{ width: `${Math.max(2, (seg.ms / total) * 100)}%` }}
            title={`${seg.label}: ${(seg.ms / 1000).toFixed(2)}s`}
          />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[9px] text-zinc-400">
        {segments.map((seg) => (
          <span key={seg.key} className="inline-flex items-center gap-1">
            <span className={`inline-block size-1.5 rounded-full ${seg.color}`} />
            {seg.label} {(seg.ms / 1000).toFixed(1)}s
          </span>
        ))}
        <span className="ml-auto text-zinc-300">
          Total {(metrics.totalWallMs / 1000).toFixed(1)}s
        </span>
      </div>
    </div>
  );
}
