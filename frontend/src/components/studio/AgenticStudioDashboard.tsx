"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bot,
  ExternalLink,
  PanelRightClose,
  PanelRightOpen,
  SlidersHorizontal,
  Sparkles,
  Terminal,
} from "lucide-react";
import type { DualT4TopologyMode, PublicVmInstance } from "@/lib/orchestrator/vm-helpers";
import { useClusterStore } from "@/store/cluster-store";
import {
  KaggleVmLauncherDialog,
  useKaggleClusterAccounts,
} from "@/components/studio/StudioVmLauncher";
import { StudioWorkspace } from "@/components/studio/StudioWorkspace";
import { SmartWorkflowCreator } from "@/components/studio/SmartWorkflowCreator";
import { SceneBatchStudio } from "@/components/studio/SceneBatchStudio";
import { WorkflowGalleryTab } from "@/components/studio/WorkflowGalleryTab";
import { AgentCoDirectorPanel } from "@/components/studio/AgentCoDirectorPanel";
import { LiveConsole } from "@/components/logs/LiveConsole";
import { ImageTelemetryProvider } from "@/components/image-studio/ImageTelemetryContext";
import { ImageMissionControlHud } from "@/components/image-studio/ImageMissionControlHud";
import type { ImageHealthResponse } from "@/components/image-studio/types";
import { toast } from "sonner";

type StudioTabId = "creator" | "batch" | "gallery";
type AssistantTabId = "codirector" | "logs";

const STUDIO_TABS: Array<{ id: StudioTabId; label: string }> = [
  { id: "creator", label: "Studio & Architect" },
  { id: "batch", label: "Batch Studio" },
  { id: "gallery", label: "Templates" },
];

export function AgenticStudioDashboard() {
  return (
    <ImageTelemetryProvider>
      <AgenticStudioDashboardInner />
    </ImageTelemetryProvider>
  );
}

function AgenticStudioDashboardInner() {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<StudioTabId>("creator");
  const [studioMode, setStudioMode] = useState<"architect" | "quick">("architect");
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantTab, setAssistantTab] = useState<AssistantTabId>("codirector");
  const [launcherOpen, setLauncherOpen] = useState(false);
  const [switchingTopo, setSwitchingTopo] = useState(false);
  const [freeingVram, setFreeingVram] = useState(false);
  const [loadingVram, setLoadingVram] = useState(false);
  const [stagingPack, setStagingPack] = useState(false);
  const setSelectedTarget = useClusterStore((s) => s.setSelectedTarget);

  const { data: vmData } = useQuery<{ vms: PublicVmInstance[] }>({
    queryKey: ["vm-status"],
    queryFn: async () => {
      const res = await fetch("/api/vm/status");
      if (!res.ok) throw new Error("Failed");
      return res.json();
    },
    staleTime: 2500,
    refetchInterval: (q) =>
      q.state.data?.vms?.some((v) => v.status === "STARTING") ? 3000 : 10000,
  });

  const {
    data: imageHealth,
    isFetching: refreshingHealth,
    refetch: refetchHealth,
  } = useQuery<ImageHealthResponse>({
    queryKey: ["image-studio-health"],
    queryFn: async () => {
      const res = await fetch("/api/image-studio/health");
      if (!res.ok) throw new Error("Failed");
      return res.json();
    },
    staleTime: 2000,
    refetchInterval: (q) => {
      const d = q.state.data;
      if (!d) return 5000;
      if (
        d.vmStatus === "STARTING" ||
        Boolean(d.activeTransfer) ||
        (d.comfyLive?.queueRunning ?? 0) > 0
      ) {
        return 2500;
      }
      if (d.vmStatus === "ONLINE") return 5000;
      return 10000;
    },
  });

  const vms = vmData?.vms ?? [];
  const { configuredAccounts } = useKaggleClusterAccounts(vms);

  const activePod =
    configuredAccounts.find((a) => a.isOnline || a.isStarting) ||
    configuredAccounts[0] ||
    null;

  async function handleSwitchTopology(nextMode: DualT4TopologyMode) {
    const tgt = imageHealth?.target || activePod?.primaryTarget;
    if (!tgt) return;
    setSwitchingTopo(true);
    try {
      const res = await fetch(`/api/vm/${encodeURIComponent(tgt)}/topology`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: nextMode }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to switch Dual-T4 topology");
        return;
      }
      toast.success(`Switched topology to ${nextMode} (${data.dispatchedVia})`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["vm-status"] }),
        refetchHealth(),
      ]);
    } finally {
      setSwitchingTopo(false);
    }
  }

  async function handleKeepAlive() {
    const tgt = imageHealth?.target || activePod?.primaryTarget;
    if (!tgt) return;
    const res = await fetch(`/api/vm/${encodeURIComponent(tgt)}/model-control`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "keep_alive" }),
    });
    if (res.ok) {
      toast.success("Watchdog keep-alive ping sent");
      void refetchHealth();
    } else {
      toast.error("Failed to ping watchdog");
    }
  }

  async function handleFreeVram() {
    const tgt = imageHealth?.target || activePod?.primaryTarget;
    if (!tgt) return;
    setFreeingVram(true);
    try {
      const res = await fetch(`/api/vm/${encodeURIComponent(tgt)}/model-control`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "free_vram" }),
      });
      if (res.ok) {
        toast.success("Queued ComfyUI /free VRAM unload");
        void refetchHealth();
      } else {
        toast.error("Failed to unload VRAM");
      }
    } finally {
      setFreeingVram(false);
    }
  }

  async function handleLoadRecommendedPack(packId: string) {
    const tgt = imageHealth?.target || activePod?.primaryTarget;
    if (!tgt) return;
    setLoadingVram(true);
    try {
      const res = await fetch(`/api/vm/${encodeURIComponent(tgt)}/model-control`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "load_image_pack", packId }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        toast.success(`Loading ${data.loadedTarget || packId} into GPU VRAM...`);
        void refetchHealth();
      } else {
        toast.error(data.error || "Failed to load model into VRAM");
      }
    } finally {
      setLoadingVram(false);
    }
  }

  async function handleStageRecommendedPack(packId: string) {
    const tgt = imageHealth?.target || activePod?.primaryTarget;
    if (!tgt) return;
    setStagingPack(true);
    try {
      const res = await fetch(`/api/vm/${encodeURIComponent(tgt)}/model-control`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "stage_image_pack", packId }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        toast.success(`Queued model pack '${data.packLabel || packId}'`);
        void refetchHealth();
      } else {
        toast.error(data.error || "Failed to stage model pack");
      }
    } finally {
      setStagingPack(false);
    }
  }

  return (
    <div className="space-y-4">
      <ImageMissionControlHud
        health={imageHealth}
        refreshingHealth={refreshingHealth}
        activeAccount={activePod}
        switchingTopo={switchingTopo}
        freeingVram={freeingVram}
        loadingVram={loadingVram}
        stagingPack={stagingPack}
        onOpenLauncher={() => setLauncherOpen(true)}
        onRefreshHealth={() => void refetchHealth()}
        onSwitchTopology={handleSwitchTopology}
        onKeepAlive={handleKeepAlive}
        onFreeVram={handleFreeVram}
        onLoadRecommendedPack={handleLoadRecommendedPack}
        onStageRecommendedPack={handleStageRecommendedPack}
      />

      {/* Unified Studio Tab Bar + Assistant Drawer Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-2.5">
        <div className="flex flex-wrap items-center gap-4 text-xs font-medium">
          {STUDIO_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`-mb-[11px] border-b-2 pb-2.5 transition ${
                activeTab === tab.id
                  ? "border-indigo-500 text-white"
                  : "border-transparent text-zinc-400 hover:text-zinc-200"
              }`}
            >
              {tab.label}
            </button>
          ))}

          {activeTab === "creator" && (
            <div className="ml-1 inline-flex rounded-md border border-zinc-800 bg-zinc-950 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setStudioMode("architect")}
                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition ${
                  studioMode === "architect"
                    ? "bg-indigo-600/80 text-white"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <SlidersHorizontal className="h-3 w-3" />
                Modular
              </button>
              <button
                type="button"
                onClick={() => setStudioMode("quick")}
                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition ${
                  studioMode === "quick"
                    ? "bg-indigo-600/80 text-white"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <Sparkles className="h-3 w-3" />
                Quick Canvas
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/llm-studio"
            className="inline-flex h-7 items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900 px-2.5 text-[11px] font-medium text-indigo-300 transition hover:bg-zinc-800 hover:text-indigo-200"
          >
            <Bot className="h-3.5 w-3.5" />
            <span>LLM Studio</span>
            <ExternalLink className="h-2.5 w-2.5 opacity-70" />
          </Link>

          <button
            type="button"
            onClick={() => setAssistantOpen((v) => !v)}
            className={`inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition ${
              assistantOpen
                ? "border-indigo-500/50 bg-indigo-500/15 text-indigo-200"
                : "border-zinc-800 bg-zinc-900 text-zinc-200 hover:bg-zinc-800"
            }`}
          >
            <Bot className="h-3.5 w-3.5 text-indigo-400" />
            <span>AI &amp; Logs</span>
            {assistantOpen ? (
              <PanelRightClose className="h-3 w-3 text-zinc-400" />
            ) : (
              <PanelRightOpen className="h-3 w-3 text-zinc-400" />
            )}
          </button>
        </div>
      </div>

      {/* Main Workspace + Toggleable Co-Director / Logs Drawer */}
      <div className="flex flex-col gap-4 xl:flex-row xl:items-start">
        <div className="min-w-0 flex-1 space-y-4">
          {activeTab === "creator" &&
            (studioMode === "architect" ? (
              <SmartWorkflowCreator vms={vms} onOpenBatch={() => setActiveTab("batch")} />
            ) : (
              <StudioWorkspace onOpenArchitect={() => setStudioMode("architect")} />
            ))}
          {activeTab === "batch" && <SceneBatchStudio subView="batch" />}
          {activeTab === "gallery" && (
            <WorkflowGalleryTab
              vms={vms}
              onOpenInArchitect={() => {
                setStudioMode("architect");
                setActiveTab("creator");
              }}
              onSendToBatch={() => setActiveTab("batch")}
            />
          )}
        </div>

        {assistantOpen && (
          <aside className="w-full shrink-0 space-y-3 xl:sticky xl:top-16 xl:w-[400px]">
            <div className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-[#111114] p-1 text-[11px] font-medium">
              <button
                type="button"
                onClick={() => setAssistantTab("codirector")}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded px-2 py-1.5 transition ${
                  assistantTab === "codirector"
                    ? "bg-indigo-600/85 text-white"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                <Bot className="h-3.5 w-3.5" />
                Co-Director
              </button>
              <button
                type="button"
                onClick={() => setAssistantTab("logs")}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded px-2 py-1.5 transition ${
                  assistantTab === "logs"
                    ? "bg-indigo-600/85 text-white"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                <Terminal className="h-3.5 w-3.5" />
                Live Logs
              </button>
            </div>

            {assistantTab === "codirector" && <AgentCoDirectorPanel />}
            {assistantTab === "logs" && <LiveConsole />}
          </aside>
        )}
      </div>

      <KaggleVmLauncherDialog
        open={launcherOpen}
        onOpenChange={setLauncherOpen}
        vms={vms}
        launcherMode="image"
        desiredProfile="IMAGE_CORE"
        onTargetSelected={(t) => setSelectedTarget(t, true)}
      />
    </div>
  );
}
