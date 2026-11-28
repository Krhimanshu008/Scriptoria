"use client";

import React from "react";
import { RotateCcw, Cpu, Flame, CheckCircle2, Clock } from "lucide-react";
import type { ImageStageMetrics, VlmQaResult } from "@/lib/orchestrator/vm-helpers";

interface BatchTaskMetricsLike {
  status: string;
  assignedTarget?: string | null;
  durationMs?: number | null;
  metrics?: ImageStageMetrics | null;
  vlmQa?: VlmQaResult | null;
}

interface BatchMissionBarProps {
  totalTasks: number;
  completedTasks: number;
  failedTasks: number;
  tasks: BatchTaskMetricsLike[];
  onRetryFailed?: () => void;
  retrying?: boolean;
}

export function BatchMissionBar({
  totalTasks,
  completedTasks,
  failedTasks,
  tasks,
  onRetryFailed,
  retrying,
}: BatchMissionBarProps) {
  const pct = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;
  const activeTargets = Array.from(
    new Set(
      tasks
        .filter((t) => t.status === "PROCESSING" && t.assignedTarget)
        .map((t) => String(t.assignedTarget).toUpperCase())
    )
  );

  const completedWithDur = tasks.filter(
    (t) => t.status === "COMPLETED" && (t.metrics?.totalWallMs || t.durationMs)
  );
  const avgSecPerImg =
    completedWithDur.length > 0
      ? completedWithDur.reduce(
          (sum, t) => sum + (t.metrics?.totalWallMs || t.durationMs || 0) / 1000,
          0
        ) / completedWithDur.length
      : null;

  const remaining = Math.max(0, totalTasks - completedTasks - failedTasks);
  const workerDiv = Math.max(1, activeTargets.length || 1);
  const etaSec = avgSecPerImg ? Math.round((remaining * avgSecPerImg) / workerDiv) : null;

  const withCacheFlag = tasks.filter((t) => t.metrics && typeof t.metrics.hotCacheHit === "boolean");
  const hotHits = withCacheFlag.filter((t) => t.metrics?.hotCacheHit).length;
  const hotHitPct =
    withCacheFlag.length > 0 ? Math.round((hotHits / withCacheFlag.length) * 100) : null;

  const withQa = tasks.filter((t) => Boolean(t.vlmQa));
  const qaPass = withQa.filter((t) => t.vlmQa && !t.vlmQa.retryRecommended).length;
  const qaPassPct = withQa.length > 0 ? Math.round((qaPass / withQa.length) * 100) : null;

  return (
    <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-950/90 px-2.5 py-1.5 font-mono text-[10px] tabular-nums">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-white">
          Progress {completedTasks}/{totalTasks} ({pct}%)
        </span>
        {activeTargets.length > 0 && (
          <span className="inline-flex items-center gap-1 rounded border border-emerald-500/35 bg-emerald-950/30 px-1.5 py-0.5 text-emerald-300">
            <Cpu className="size-2.5" />
            {activeTargets.join(" + ")}
          </span>
        )}
        {avgSecPerImg !== null && (
          <span className="inline-flex items-center gap-1 text-zinc-300">
            <Clock className="size-2.5 text-cyan-400" />
            {avgSecPerImg.toFixed(1)}s/img
            {etaSec !== null && remaining > 0 ? ` · ETA ${Math.floor(etaSec / 60)}m ${etaSec % 60}s` : ""}
          </span>
        )}
        {hotHitPct !== null && (
          <span
            className={`inline-flex items-center gap-1 ${
              hotHitPct >= 80 ? "text-emerald-300" : "text-amber-300"
            }`}
          >
            <Flame className="size-2.5" />
            Hot Coalesce {hotHitPct}%
          </span>
        )}
        {qaPassPct !== null && (
          <span className="inline-flex items-center gap-1 text-fuchsia-300">
            <CheckCircle2 className="size-2.5" />
            VLM QA {qaPassPct}% ({qaPass}/{withQa.length})
          </span>
        )}
      </div>

      {failedTasks > 0 && (
        <div className="flex items-center gap-1.5">
          <span className="text-rose-400">Failed: {failedTasks}</span>
          {onRetryFailed && (
            <button
              type="button"
              disabled={retrying}
              onClick={onRetryFailed}
              className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-950/35 px-2 py-0.5 text-rose-200 hover:bg-rose-900/40 disabled:opacity-50"
            >
              <RotateCcw className="size-2.5" />
              Retry Failed
            </button>
          )}
        </div>
      )}
    </div>
  );
}
