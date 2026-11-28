"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Cpu,
  Flame,
  HardDrive,
  HeartPulse,
  Layers,
  Loader2,
  Pause,
  Play,
  Power,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Zap,
} from "lucide-react";
import type { DualT4TopologyMode } from "@/lib/orchestrator/vm-helpers";
import type { EnrichedKaggleAccount } from "@/components/studio/StudioVmLauncher";
import type { ImageHealthResponse } from "@/components/image-studio/types";
import { useImageTelemetry } from "@/components/image-studio/ImageTelemetryContext";
import { Button } from "@/components/ui/button";

const TOPOLOGY_OPTIONS: Array<{ id: DualT4TopologyMode; short: string; label: string }> = [
  { id: "dual_parallel", short: "Parallel 2×", label: "Dual Parallel (2×16G)" },
  { id: "dual_pipeline", short: "2-Stage", label: "2-Stage Pipeline (GPU0→GPU1)" },
  { id: "dual_split", short: "32G Split", label: "Dual-T4 Split (32G DiT)" },
  { id: "copilot_split", short: "QA Split", label: "Co-Pilot QA (Comfy + VLM)" },
];

interface ImageMissionControlHudProps {
  health: ImageHealthResponse | undefined;
  refreshingHealth: boolean;
  activeAccount: EnrichedKaggleAccount | null;
  switchingTopo: boolean;
  freeingVram: boolean;
  loadingVram: boolean;
  stagingPack: boolean;
  onOpenLauncher: () => void;
  onRefreshHealth: () => void;
  onSwitchTopology: (mode: DualT4TopologyMode) => void;
  onKeepAlive: () => void;
  onFreeVram: () => void;
  onLoadRecommendedPack: (packId: string) => void;
  onStageRecommendedPack: (packId: string) => void;
}

function formatCountdownSec(totalSec: number | null | undefined): string {
  if (totalSec === null || totalSec === undefined) return "--:--";
  const clamped = Math.max(0, Math.floor(totalSec));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${m}m ${String(s).padStart(2, "0")}s`;
}

function formatQuota(seconds: number): string {
  const mins = Math.max(0, Math.floor(seconds / 60));
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${String(mins % 60).padStart(2, "0")}m`;
}

export function ImageMissionControlHud({
  health,
  refreshingHealth,
  activeAccount,
  switchingTopo,
  freeingVram,
  loadingVram,
  stagingPack,
  onOpenLauncher,
  onRefreshHealth,
  onSwitchTopology,
  onKeepAlive,
  onFreeVram,
  onLoadRecommendedPack,
  onStageRecommendedPack,
}: ImageMissionControlHudProps) {
  const {
    activeActivity,
    lastReceipt,
    sessionStats,
    autoVlmQa,
    setAutoVlmQa,
    resetSessionStats,
  } = useImageTelemetry();

  const [drawerManual, setDrawerManual] = useState<boolean | null>(null);
  const [logsPaused, setLogsPaused] = useState(false);
  const [frozenLogs, setFrozenLogs] = useState<string[]>([]);
  const [copiedLogs, setCopiedLogs] = useState(false);

  const wdServerSec = health?.watchdog?.idleRemainingSec ?? null;
  const wdLastEpoch = health?.watchdog?.lastActiveEpoch ?? 0;
  const wdKey = `${wdServerSec ?? "none"}:${wdLastEpoch}`;
  const [wdTick, setWdTick] = useState<{ key: string; elapsed: number }>({
    key: "",
    elapsed: 0,
  });

  useEffect(() => {
    if (wdServerSec === null) return;
    const t = window.setInterval(() => {
      setWdTick((prev) => ({
        key: wdKey,
        elapsed: prev.key === wdKey ? prev.elapsed + 1 : 1,
      }));
    }, 1000);
    return () => window.clearInterval(t);
  }, [wdKey, wdServerSec]);

  const liveWatchdogSec =
    wdServerSec === null
      ? null
      : Math.max(0, wdServerSec - (wdTick.key === wdKey ? wdTick.elapsed : 0));

  const isOnline = health?.vmStatus === "ONLINE" && health.reachable;
  const isStarting = health?.vmStatus === "STARTING";
  const activeTransfer = health?.activeTransfer ?? null;
  const autoExpandDrawer = Boolean(activeTransfer || isStarting);
  const drawerOpen = drawerManual !== null ? drawerManual : autoExpandDrawer;

  const liveLogs = health?.recentLogs ?? [];
  const displayedLogs = logsPaused ? frozenLogs : liveLogs;

  const gpu0 = health?.gpus?.[0] ?? null;
  const gpu1 = health?.gpus?.[1] ?? null;
  const minHeadroom =
    gpu0 && gpu1
      ? Math.min(gpu0.vramFreeGb, gpu1.vramFreeGb)
      : gpu0
      ? gpu0.vramFreeGb
      : null;

  const liveComfy = health?.comfyLive ?? null;
  const stepPct =
    liveComfy && liveComfy.stepTotal > 0
      ? Math.min(100, Math.round((liveComfy.stepCurrent / liveComfy.stepTotal) * 100))
      : 0;

  const lastMetrics = lastReceipt?.metrics ?? health?.lastRender?.metrics ?? null;
  const stageSegments = lastMetrics
    ? [
        { label: "Stage", ms: lastMetrics.modelStageDownloadMs, color: "bg-sky-400" },
        { label: "Load", ms: lastMetrics.modelLoadMs, color: "bg-violet-400" },
        { label: "Enc", ms: lastMetrics.promptEncodeMs, color: "bg-cyan-400" },
        { label: "KSamp", ms: lastMetrics.ksamplerMs, color: "bg-emerald-400" },
        { label: "VAE", ms: lastMetrics.vaeDecodeMs, color: "bg-amber-400" },
        { label: "Drive", ms: lastMetrics.driveUploadMs, color: "bg-zinc-400" },
      ]
    : [];
  const totalStageMs = Math.max(
    1,
    stageSegments.reduce((s, seg) => s + seg.ms, 0)
  );

  const isSyncEdgeCall =
    activeActivity?.kind === "director" || activeActivity?.kind === "vlm_qa";
  const activeElapsedSec = activeActivity ? activeActivity.elapsedMs / 1000 : 0;
  const qaPassPct =
    sessionStats.qaCount > 0
      ? Math.round((sessionStats.qaPassCount / sessionStats.qaCount) * 100)
      : null;

  const llmBridge = health?.llmBridge;
  const ancillary = health?.ancillary;

  return (
    <div className="space-y-2.5 rounded-xl border border-zinc-800/90 bg-zinc-950/95 p-3 shadow-lg">
      {/* ROW 1 — Status, Topology, LLM Sync & Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 pb-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <Cpu className="size-4 text-indigo-400" />
            <span className="text-sm font-semibold tracking-tight text-white">
              Image Studio
            </span>
            <span className="text-[11px] text-zinc-500">· Dual-T4 ComfyUI</span>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide ${
              isOnline
                ? "border-emerald-500/40 bg-emerald-950/40 text-emerald-300"
                : isStarting
                ? "border-amber-500/40 bg-amber-950/40 text-amber-300"
                : "border-zinc-700 bg-zinc-900 text-zinc-400"
            }`}
          >
            <span
              className={`size-1.5 rounded-full ${
                isOnline
                  ? "bg-emerald-400 animate-pulse"
                  : isStarting
                  ? "bg-amber-400 animate-pulse"
                  : "bg-zinc-500"
              }`}
            />
            {isOnline
              ? `ONLINE · ${(health?.accountAlias || "ACC1").toUpperCase()} 2×T4`
              : isStarting
              ? `STARTING · STEP ${health?.bootStep ?? 1}/5`
              : "OFFLINE"}
          </span>

          {/* Compact 4-Mode Topology Switcher */}
          <div className="inline-flex items-center rounded-lg border border-zinc-800 bg-zinc-900/90 p-0.5">
            {TOPOLOGY_OPTIONS.map((opt) => {
              const active = health?.topologyMode === opt.id;
              const pending = health?.requestedTopologyMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={!isOnline || switchingTopo}
                  onClick={() => onSwitchTopology(opt.id)}
                  title={opt.label}
                  className={`rounded px-2 py-0.5 font-mono text-[10px] font-medium transition ${
                    active
                      ? "bg-indigo-600 text-white shadow-sm"
                      : pending
                      ? "bg-amber-500/20 text-amber-300"
                      : "text-zinc-400 hover:text-white disabled:opacity-40"
                  }`}
                >
                  {opt.short}
                </button>
              );
            })}
          </div>

          {/* LLM Sync Bridge Pill */}
          <span
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium ${
              llmBridge?.mode === "on_pod_copilot" || llmBridge?.mode === "llm_studio_2xt4"
                ? "border-violet-500/40 bg-violet-950/35 text-violet-200"
                : llmBridge?.mode === "vault_cloud_fallback"
                ? "border-cyan-500/40 bg-cyan-950/35 text-cyan-200"
                : "border-zinc-800 bg-zinc-900 text-zinc-400"
            }`}
            title={llmBridge?.localLlmModel || "LLM Studio Sync Bridge"}
          >
            <Bot className="size-3" />
            {llmBridge?.mode === "on_pod_copilot"
              ? "On-Pod Co-Pilot :8190"
              : llmBridge?.mode === "llm_studio_2xt4"
              ? "Qwen3.8-27B Synced"
              : llmBridge?.mode === "vault_cloud_fallback"
              ? "Vault Cloud Sync"
              : "LLM Offline"}
          </span>
        </div>

        {/* Right Controls: Watchdog, Quota, Actions */}
        <div className="flex flex-wrap items-center gap-1.5">
          {isOnline && liveWatchdogSec !== null && (
            <div className="inline-flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 font-mono text-[10px] tabular-nums text-zinc-300">
              <Clock className="size-3 text-amber-400" />
              <span>{formatCountdownSec(liveWatchdogSec)}</span>
              <button
                type="button"
                onClick={onKeepAlive}
                className="ml-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-300 hover:bg-emerald-500/25"
                title="Ping worker watchdog to reset idle timer"
              >
                +Keep Alive
              </button>
            </div>
          )}

          {activeAccount && (
            <span
              className="inline-flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-2 py-1 font-mono text-[10px] tabular-nums text-zinc-300"
              title={`Kaggle ${activeAccount.displayName} weekly quota`}
            >
              <Zap className="size-3 text-cyan-400" />
              {formatQuota(activeAccount.remainingSeconds)} / 30h
            </span>
          )}

          <button
            type="button"
            onClick={() => setAutoVlmQa(!autoVlmQa)}
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
              autoVlmQa
                ? "border-fuchsia-500/45 bg-fuchsia-950/35 text-fuchsia-200"
                : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
            }`}
            title="Automatically evaluate completed images with Qwen3.8-27B VLM QA"
          >
            <Sparkles className="size-3" />
            Auto QA {autoVlmQa ? "ON" : "OFF"}
          </button>

          {isOnline && ancillary?.modelPack.recommendedPackId && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => onLoadRecommendedPack(ancillary.modelPack.recommendedPackId!)}
              disabled={loadingVram}
              className="h-7 border-violet-500/45 bg-violet-950/35 px-2 text-[11px] text-violet-200 hover:bg-violet-900/40"
              title="Pre-load staged pack weights into ComfyUI GPU VRAM"
            >
              {loadingVram ? (
                <Loader2 className="mr-1 size-3 animate-spin" />
              ) : (
                <Zap className="mr-1 size-3 text-violet-300" />
              )}
              Load VRAM
            </Button>
          )}

          <Button
            size="sm"
            variant="outline"
            onClick={onFreeVram}
            disabled={!isOnline || freeingVram}
            className="h-7 border-zinc-700 bg-zinc-900 px-2 text-[11px] text-zinc-200 hover:bg-zinc-800"
            title="Call ComfyUI /free to unload models from VRAM back to disk"
          >
            {freeingVram ? (
              <Loader2 className="mr-1 size-3 animate-spin" />
            ) : (
              <Trash2 className="mr-1 size-3 text-amber-400" />
            )}
            Unload VRAM
          </Button>

          <Button
            size="sm"
            onClick={onOpenLauncher}
            className="h-7 bg-indigo-600 px-2.5 text-[11px] font-medium text-white hover:bg-indigo-500"
          >
            <Power className="mr-1 size-3" />
            {isOnline ? "Manage VM" : "Boot Image VM"}
          </Button>

          <button
            type="button"
            onClick={onRefreshHealth}
            className="rounded-md border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
            title="Refresh telemetry"
          >
            <RefreshCw className={`size-3.5 ${refreshingHealth ? "animate-spin text-indigo-400" : ""}`} />
          </button>
        </div>
      </div>

      {/* ROW 2 — Mandatory 5-Card Live Meter Grid */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {/* Card 1: Dual-T4 VRAM & Model Residency */}
        <div className="rounded-lg border border-zinc-800/90 bg-zinc-900/60 p-2.5">
          <div className="flex items-center justify-between text-[10px] font-medium uppercase tracking-wider text-zinc-400">
            <span className="flex items-center gap-1">
              <Layers className="size-3 text-indigo-400" />
              Dual-T4 VRAM
            </span>
            <span
              className={`font-mono ${
                minHeadroom !== null && minHeadroom < 1.8 ? "text-amber-300" : "text-emerald-300"
              }`}
            >
              {minHeadroom !== null ? `Free ${minHeadroom.toFixed(1)}G` : "--"}
            </span>
          </div>
          <div className="mt-1.5 space-y-1 font-mono text-[10px] tabular-nums">
            {[gpu0, gpu1].map((g, idx) => {
              const pct = g && g.vramTotalGb > 0 ? Math.min(100, (g.vramUsedGb / g.vramTotalGb) * 100) : 0;
              return (
                <div key={idx} className="space-y-0.5">
                  <div className="flex justify-between text-zinc-300">
                    <span className="truncate">{g ? `GPU${g.index} · ${g.role}` : `GPU${idx} · Offline`}</span>
                    <span>{g ? `${g.vramUsedGb.toFixed(1)}/${g.vramTotalGb.toFixed(0)}G` : "--"}</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                    <div
                      className={`h-full transition-all ${
                        pct >= 90 ? "bg-rose-500" : pct >= 75 ? "bg-amber-400" : "bg-indigo-400"
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
          <div className="mt-1.5 truncate font-mono text-[9px] text-zinc-400">
            {ancillary?.modelPack.hotModels.length ? (
              <span className="text-emerald-300">
                HOT: {ancillary.modelPack.hotModels[0]}
              </span>
            ) : (
              <span>Residency: {isOnline ? "Cold / Empty" : "Offline"}</span>
            )}
          </div>
        </div>

        {/* Card 2: T4 Thermals & Compute */}
        <div className="rounded-lg border border-zinc-800/90 bg-zinc-900/60 p-2.5">
          <div className="flex items-center justify-between text-[10px] font-medium uppercase tracking-wider text-zinc-400">
            <span className="flex items-center gap-1">
              <Flame className="size-3 text-amber-400" />
              T4 Thermals & TDP
            </span>
            <span className="font-mono text-zinc-500">70W Cap</span>
          </div>
          <div className="mt-2 space-y-1.5 font-mono text-[10px] tabular-nums">
            {[gpu0, gpu1].map((g, idx) => {
              const hotWarn = (g?.tempC ?? 0) >= 75 || (g?.powerW ?? 0) >= 66;
              const critWarn = (g?.tempC ?? 0) >= 82;
              return (
                <div
                  key={idx}
                  className={`flex items-center justify-between rounded border px-2 py-1 ${
                    critWarn
                      ? "border-rose-500/40 bg-rose-950/30 text-rose-200"
                      : hotWarn
                      ? "border-amber-500/40 bg-amber-950/30 text-amber-200"
                      : "border-zinc-800 bg-zinc-950/60 text-zinc-200"
                  }`}
                >
                  <span className="text-zinc-400">GPU{idx}</span>
                  <span>{g?.tempC != null ? `${g.tempC}°C` : "--°C"}</span>
                  <span>{g?.utilPct != null ? `${g.utilPct}%` : "--%"}</span>
                  <span>{g?.powerW != null ? `${g.powerW}W` : "--W"}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Card 3: Live Sampler & Queue */}
        <div className="rounded-lg border border-zinc-800/90 bg-zinc-900/60 p-2.5">
          <div className="flex items-center justify-between text-[10px] font-medium uppercase tracking-wider text-zinc-400">
            <span className="flex items-center gap-1">
              <Activity className="size-3 text-emerald-400" />
              Sampler & Queue
            </span>
            <span className="font-mono text-zinc-300">
              Q {liveComfy?.queueRunning ?? 0}R · {liveComfy?.queuePending ?? 0}P
            </span>
          </div>
          <div className="mt-1.5 flex items-center justify-between font-mono text-[11px] font-semibold tabular-nums">
            <span className="truncate text-white">
              {liveComfy?.currentNodeClass || (isOnline ? "IDLE" : "OFFLINE")}
            </span>
            <span className="text-emerald-300">
              {liveComfy?.itPerSec != null
                ? `${liveComfy.itPerSec} it/s`
                : liveComfy?.secPerIt != null
                ? `${liveComfy.secPerIt} s/it`
                : "-- it/s"}
            </span>
          </div>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
            <div
              className="h-full bg-emerald-400 transition-all"
              style={{ width: `${stepPct}%` }}
            />
          </div>
          <div className="mt-1 flex justify-between font-mono text-[9px] tabular-nums text-zinc-400">
            <span>
              Step {liveComfy?.stepCurrent ?? 0}/{liveComfy?.stepTotal ?? 0}
            </span>
            <span>{stepPct}%</span>
          </div>
        </div>

        {/* Card 4: Pipeline Stage & Speed Gauge */}
        <div className="rounded-lg border border-zinc-800/90 bg-zinc-900/60 p-2.5">
          <div className="flex items-center justify-between text-[10px] font-medium uppercase tracking-wider text-zinc-400">
            <span className="flex items-center gap-1">
              <Zap className="size-3 text-cyan-400" />
              Stage & Speed
            </span>
            {lastMetrics ? (
              <span
                className={`rounded px-1 py-0.5 font-mono text-[9px] ${
                  lastMetrics.hotCacheHit
                    ? "bg-emerald-500/15 text-emerald-300"
                    : "bg-zinc-800 text-zinc-300"
                }`}
              >
                {lastMetrics.hotCacheHit ? "HOT HIT" : "COLD LOAD"}
              </span>
            ) : (
              <span className="font-mono text-zinc-500">--</span>
            )}
          </div>
          <div className="mt-1.5 flex items-baseline justify-between font-mono tabular-nums">
            <span className="text-sm font-bold text-white">
              {lastMetrics ? `${(lastMetrics.totalWallMs / 1000).toFixed(1)}s` : "--.-s"}
            </span>
            <span className="text-[10px] text-cyan-300">
              {lastMetrics?.samplerSecPerIt != null
                ? `${lastMetrics.samplerSecPerIt} s/it`
                : "-- s/it"}
            </span>
          </div>
          <div className="mt-1.5 flex h-2 w-full overflow-hidden rounded-full bg-zinc-800">
            {stageSegments.map((seg) => (
              <div
                key={seg.label}
                className={seg.color}
                style={{ width: `${Math.max(2, (seg.ms / totalStageMs) * 100)}%` }}
                title={`${seg.label}: ${(seg.ms / 1000).toFixed(2)}s`}
              />
            ))}
          </div>
          <div className="mt-1 truncate font-mono text-[9px] text-zinc-400">
            {lastMetrics
              ? `Load ${(lastMetrics.modelLoadMs / 1000).toFixed(1)}s · K ${(
                  lastMetrics.ksamplerMs / 1000
                ).toFixed(1)}s · VAE ${(lastMetrics.vaeDecodeMs / 1000).toFixed(1)}s`
              : "Awaiting first render receipt"}
          </div>
        </div>

        {/* Card 5: Reliability, Sync & Edge Safety */}
        <div className="rounded-lg border border-zinc-800/90 bg-zinc-900/60 p-2.5">
          <div className="flex items-center justify-between text-[10px] font-medium uppercase tracking-wider text-zinc-400">
            <span className="flex items-center gap-1">
              <ShieldCheck className="size-3 text-violet-400" />
              Sync & Reliability
            </span>
            <button
              type="button"
              onClick={resetSessionStats}
              className="font-mono text-[9px] text-zinc-500 hover:text-zinc-300"
              title="Reset session counters"
            >
              Reset
            </button>
          </div>
          <div className="mt-1.5 flex items-center justify-between font-mono text-[11px] tabular-nums">
            <span
              className={
                isSyncEdgeCall && activeElapsedSec >= 85
                  ? "font-bold text-rose-400"
                  : isSyncEdgeCall && activeElapsedSec >= 65
                  ? "font-bold text-amber-300"
                  : "text-zinc-200"
              }
            >
              {activeActivity
                ? `${activeElapsedSec.toFixed(1)}s${isSyncEdgeCall ? " / 100s CF" : ""}`
                : "Ready · 0.0s"}
            </span>
            <span className="text-fuchsia-300">
              {qaPassPct !== null ? `QA ${qaPassPct}% (${sessionStats.qaPassCount}/${sessionStats.qaCount})` : "QA —"}
            </span>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1 font-mono text-[9px]">
            <span
              className={`rounded border px-1.5 py-0.5 ${
                ancillary?.syncFailover.driveHealthy
                  ? "border-emerald-500/35 bg-emerald-950/30 text-emerald-300"
                  : ancillary?.syncFailover.driveNeedsReconnect
                  ? "border-rose-500/40 bg-rose-950/30 text-rose-300"
                  : "border-zinc-800 bg-zinc-900 text-zinc-400"
              }`}
            >
              {ancillary?.syncFailover.driveHealthy
                ? "Drive OK"
                : ancillary?.syncFailover.driveNeedsReconnect
                ? "Drive Expired"
                : "Local Vault"}
            </span>
            <span className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-zinc-300">
              Renders: {sessionStats.totalRenders}
            </span>
          </div>
        </div>
      </div>

      {/* ROW 3 — Collapsible 5-Pill Ancillary Readiness Bar & Auto-Expanding Log Drawer */}
      <div className="rounded-lg border border-zinc-800/80 bg-zinc-900/40 px-2.5 py-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
            {/* 1. Engine */}
            <span
              className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 ${
                ancillary?.engine.status === "ready"
                  ? "border-emerald-500/35 bg-emerald-950/30 text-emerald-300"
                  : ancillary?.engine.status === "partial"
                  ? "border-amber-500/40 bg-amber-950/30 text-amber-200"
                  : "border-zinc-800 bg-zinc-900 text-zinc-400"
              }`}
              title={
                ancillary?.engine.missingNodes?.length
                  ? `Missing custom nodes: ${ancillary.engine.missingNodes.join(", ")}`
                  : undefined
              }
            >
              <HeartPulse className="size-2.5" />
              {ancillary?.engine.label || "Engine: Offline"}
              {ancillary?.engine.missingNodes?.length ? (
                <span className="text-amber-300">
                  · Missing {ancillary.engine.missingNodes[0]}
                </span>
              ) : null}
            </span>

            {/* 2. Model Pack */}
            <span
              className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 ${
                ancillary?.modelPack.status === "hot" || ancillary?.modelPack.status === "dataset"
                  ? "border-emerald-500/35 bg-emerald-950/30 text-emerald-300"
                  : ancillary?.modelPack.status === "staged" || ancillary?.modelPack.status === "staging"
                  ? "border-cyan-500/35 bg-cyan-950/30 text-cyan-200"
                  : "border-zinc-800 bg-zinc-900 text-zinc-400"
              }`}
            >
              Pack:{" "}
              {ancillary?.modelPack.status === "hot"
                ? "HOT VRAM"
                : ancillary?.modelPack.status === "dataset"
                ? `Dataset (${ancillary.modelPack.datasetMountedCount ?? ancillary.modelPack.stagedCount} · 0s)`
                : ancillary?.modelPack.status === "staging"
                ? "Staging..."
                : ancillary?.modelPack.status === "staged"
                ? ancillary.modelPack.source === "mixed"
                  ? `Mixed (${ancillary.modelPack.datasetMountedCount ?? 0} DS + /tmp)`
                  : `Staged /tmp (${ancillary.modelPack.stagedCount})`
                : "Empty"}
              {isOnline &&
                ancillary?.modelPack.status === "empty" &&
                ancillary.modelPack.recommendedPackId && (
                  <button
                    type="button"
                    disabled={stagingPack}
                    onClick={() => onStageRecommendedPack(ancillary.modelPack.recommendedPackId!)}
                    className="ml-1 rounded bg-amber-500/20 px-1 text-[9px] font-semibold text-amber-200 hover:bg-amber-500/30"
                  >
                    {stagingPack ? "Staging..." : "Stage Pack"}
                  </button>
                )}
            </span>

            {/* 3. Ancillary micro-dots */}
            <span className="inline-flex items-center gap-1.5 rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-zinc-300">
              <span className={ancillary?.ancillaryModels.hasVae ? "text-emerald-400" : "text-zinc-600"}>● VAE</span>
              <span className={ancillary?.ancillaryModels.hasTextEncoder ? "text-emerald-400" : "text-zinc-600"}>● TE</span>
              <span className={ancillary?.ancillaryModels.hasDetailer ? "text-emerald-400" : "text-zinc-600"}>● Det</span>
              <span className={ancillary?.ancillaryModels.hasControlNet ? "text-emerald-400" : "text-zinc-600"}>● CN</span>
            </span>

            {/* 4. /tmp Storage */}
            <span
              className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 tabular-nums ${
                ancillary?.storage.status === "critical"
                  ? "border-rose-500/40 bg-rose-950/30 text-rose-200"
                  : ancillary?.storage.status === "warn"
                  ? "border-amber-500/40 bg-amber-950/30 text-amber-200"
                  : "border-zinc-800 bg-zinc-900 text-zinc-300"
              }`}
            >
              <HardDrive className="size-2.5" />
              /tmp {ancillary?.storage.freeGb != null ? `${ancillary.storage.freeGb.toFixed(1)}G free` : "--"}
            </span>

            {/* 5. Sync & Failover */}
            {ancillary?.syncFailover.driveNeedsReconnect && (
              <Link
                href="/settings/vault"
                className="inline-flex items-center gap-1 rounded border border-rose-500/45 bg-rose-950/40 px-1.5 py-0.5 text-rose-200 hover:bg-rose-900/40"
              >
                Drive Expired · Reconnect →
              </Link>
            )}
          </div>

          <button
            type="button"
            onClick={() => setDrawerManual(!drawerOpen)}
            className="inline-flex items-center gap-1 font-mono text-[10px] text-zinc-400 hover:text-white"
          >
            <Terminal className="size-3" />
            Logs ({displayedLogs.length})
            {drawerOpen ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
          </button>
        </div>

        {drawerOpen && (
          <div className="mt-2 space-y-2 border-t border-zinc-800/80 pt-2">
            {activeTransfer && (
              <div className="space-y-1 rounded border border-sky-500/30 bg-sky-950/20 p-2 font-mono text-[10px]">
                <div className="flex justify-between text-sky-200">
                  <span className="truncate">Staging {activeTransfer.filename}</span>
                  <span>
                    {activeTransfer.percentage}% · {activeTransfer.speedMbps ?? 0} MB/s
                    {activeTransfer.etaSeconds ? ` · ETA ${activeTransfer.etaSeconds}s` : ""}
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                  <div
                    className="h-full bg-sky-400 transition-all"
                    style={{ width: `${Math.min(100, activeTransfer.percentage)}%` }}
                  />
                </div>
              </div>
            )}

            <div className="flex items-center justify-between text-[10px] text-zinc-400">
              <span className="font-mono">Worker Stream (ComfyUI + Rclone + VLM QA)</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    if (!logsPaused) setFrozenLogs(liveLogs);
                    setLogsPaused(!logsPaused);
                  }}
                  className="inline-flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-[10px] hover:text-white"
                >
                  {logsPaused ? <Play className="size-2.5" /> : <Pause className="size-2.5" />}
                  {logsPaused ? "Resume" : "Pause"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(displayedLogs.join("\n"));
                    setCopiedLogs(true);
                    setTimeout(() => setCopiedLogs(false), 1200);
                  }}
                  className="inline-flex items-center gap-1 rounded border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-[10px] hover:text-white"
                >
                  {copiedLogs ? <Check className="size-2.5 text-emerald-400" /> : <Copy className="size-2.5" />}
                  Copy
                </button>
              </div>
            </div>

            <div className="max-h-32 overflow-y-auto rounded border border-zinc-800 bg-black/70 p-2 font-mono text-[10px] leading-relaxed text-zinc-300">
              {displayedLogs.length > 0 ? (
                displayedLogs.map((ln, idx) => (
                  <div key={idx} className="truncate">
                    {ln}
                  </div>
                ))
              ) : (
                <div className="text-zinc-500">No active worker logs yet.</div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
