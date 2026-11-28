"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Wand2,
  HardDrive,
  Sparkles,
  Play,
  BookmarkPlus,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  Cpu,
  Layers,
  DownloadCloud,
  Power,
  Code2,
  ChevronDown,
  ChevronRight,
  Shuffle,
  Download,
} from "lucide-react";
import type { PublicVmInstance } from "@/lib/orchestrator/vm-helpers";
import type { WorkerProfileId } from "@/lib/catalog/worker-profiles";
import type { DrivePreviewCandidate } from "@/app/api/catalog/scan-drive/route";
import type { CompiledWorkflowResult, WorkflowBuildSpec, WorkflowPipelineKind } from "@/lib/workflow/compiler";
import type { WorkflowStackRecommendation } from "@/lib/workflow/recommender";
import type { StylePresetId } from "@/lib/workflow/modules";
import { useClusterStore, type StreamQueueItem } from "@/store/cluster-store";
import { WorkflowRecommenderBar } from "@/components/studio/WorkflowRecommenderBar";
import {
  ModularAdaptersDrawer,
  DEFAULT_MODULAR_ADAPTERS,
  DIT_SPLIT_PIPELINES,
  buildAdapterArraysFromState,
  type ModularAdaptersState,
} from "@/components/studio/ModularAdaptersDrawer";
import {
  KaggleVmLauncherDialog,
  bootKaggleAccount,
  formatQuotaHrs,
  useKaggleClusterAccounts,
  type PrewarmModelRef,
} from "@/components/studio/StudioVmLauncher";
import {
  downscaleImageToDataUrl,
  useImageTelemetry,
} from "@/components/image-studio/ImageTelemetryContext";
import { ImageRenderReceiptBar } from "@/components/image-studio/ImageRenderReceiptBar";
import type { ImageRenderReceiptV1 } from "@/types/media-contract";
import type { ImageStageMetrics, VlmQaResult } from "@/lib/orchestrator/vm-helpers";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";

interface CatalogModelItem {
  id: string;
  slug: string;
  displayName: string;
  modality: string;
  category: string;
  filename: string;
  compatibleBase: string;
  vramEstimateGb: number;
  backupStatus: string;
}

const PIPELINE_OPTIONS: Array<{ id: WorkflowPipelineKind; label: string; group: string }> = [
  { id: "sdxl_txt2img", label: "Illustrious v2.0 / SDXL Standard (16G T4)", group: "IMAGE" },
  { id: "noob_vpred", label: "NoobAI-XL V-Pred 1.0 (ZSNR Dramatic Anime)", group: "IMAGE" },
  { id: "animagine_v4", label: "Animagine XL 4.0 Opt (Clean Studio Cel)", group: "IMAGE" },
  { id: "sdxl_detailer_upscale", label: "SDXL / Character + FaceDetailer + 4x Upscaler", group: "IMAGE" },
  { id: "anima_v1", label: "Anima Turbo v1.0 GGUF + Ref Adapter v2 (16G T4)", group: "IMAGE" },
  { id: "neta_lumina", label: "NetaYume Lumina v4 (Gothic Anime DiT)", group: "IMAGE" },
  { id: "flux3_klein", label: "FLUX 3 Image Klein INT8 ConvRot (Dual-T4 Split 32G)", group: "DUAL-T4" },
  { id: "moss_image", label: "MOSS-Image 5B INT8 + 8-Step DMD2 (Dual-T4 Split 32G)", group: "DUAL-T4" },
  { id: "qwen21_edit", label: "Qwen-Image 2.1 Turbo INT8 ConvRot (Dual-T4 Split 32G)", group: "DUAL-T4" },
  { id: "panorama_360", label: "Qwen 2512 + qwen-360-diffusion (360° Panorama)", group: "DUAL-T4" },
  { id: "flux_gguf", label: "Flux.1 Dev GGUF (16 GB T4)", group: "IMAGE" },
  { id: "qwen_edit", label: "Qwen-Image-Edit 2511 (GGUF 4-Step Edit)", group: "IMAGE" },
  { id: "modular", label: "Custom Modular Pipeline (Auto-Inferred)", group: "IMAGE" },
  { id: "audio_kokoro", label: "Kokoro-82M Fast Dialogue TTS", group: "AUDIO" },
  { id: "audio_f5", label: "F5-TTS Zero-Shot Voice Clone", group: "AUDIO" },
  { id: "audio_mmaudio", label: "MMAudio Video-Synced Foley SFX", group: "AUDIO" },
  { id: "audio_stable", label: "Stable Audio Ambient BGM", group: "AUDIO" },
  { id: "video_ltx", label: "LTX-Video 2B FP8 (Image-to-Video)", group: "VIDEO" },
  { id: "video_latentsync", label: "LatentSync Lip-Sync Overlay", group: "VIDEO" },
];

function inferProfileForPipeline(
  pipeline: WorkflowPipelineKind,
  dualGpuSplit: boolean
): WorkerProfileId {
  if (dualGpuSplit || DIT_SPLIT_PIPELINES.has(pipeline)) return "IMAGE_DIT_DUAL_T4";
  if (pipeline === "flux_gguf" || pipeline === "qwen_edit" || pipeline === "anima_v1") {
    return "IMAGE_GGUF_EDIT";
  }
  if (pipeline.startsWith("audio_") || pipeline === "video_latentsync") return "AUDIO_LIPSYNC";
  if (pipeline === "video_ltx") return "VIDEO_MOTION";
  return "IMAGE_CORE";
}

function defaultVaeForPipeline(pipeline: WorkflowPipelineKind): string {
  if (
    pipeline === "sdxl_txt2img" ||
    pipeline === "sdxl_detailer_upscale" ||
    pipeline === "noob_vpred" ||
    pipeline === "animagine_v4" ||
    pipeline === "modular"
  ) {
    return "sdxl_vae_fp16_fix.safetensors";
  }
  return "";
}

function defaultSamplingForPipeline(pipeline: WorkflowPipelineKind): {
  steps: number;
  cfg: number;
  width: number;
  height: number;
} {
  switch (pipeline) {
    case "noob_vpred":
      return { steps: 28, cfg: 5.0, width: 1024, height: 1024 };
    case "animagine_v4":
      return { steps: 26, cfg: 5.0, width: 1024, height: 1024 };
    case "neta_lumina":
      return { steps: 24, cfg: 4.5, width: 1024, height: 1024 };
    case "anima_v1":
    case "moss_image":
    case "qwen21_edit":
      return { steps: 8, cfg: 1.0, width: 1024, height: 1024 };
    case "flux3_klein":
      return { steps: 12, cfg: 1.0, width: 1024, height: 1024 };
    case "qwen_edit":
      return { steps: 4, cfg: 1.0, width: 1024, height: 1024 };
    case "flux_gguf":
      return { steps: 20, cfg: 1.0, width: 1024, height: 1024 };
    case "panorama_360":
      return { steps: 20, cfg: 3.5, width: 1536, height: 768 };
    default:
      return { steps: 24, cfg: 6.0, width: 1024, height: 1024 };
  }
}

export function SmartWorkflowCreator({
  vms,
  onOpenBatch,
}: {
  vms: PublicVmInstance[];
  onOpenBatch?: () => void;
}) {
  const onlineVms = useMemo(
    () => vms.filter((v) => v.status === "ONLINE" || v.status === "BUSY"),
    [vms]
  );
  const { configuredAccounts, bestOfflineAccount, refreshCluster } = useKaggleClusterAccounts(vms);
  const activeStream = useClusterStore((s) => s.activeStream);
  const queuedStreams = useClusterStore((s) => s.queuedStreams);
  const startStream = useClusterStore((s) => s.startStream);
  const [initialDraft] = useState(() => useClusterStore.getState().architectDraftSpec);
  const setArchitectDraftSpec = useClusterStore((s) => s.setArchitectDraftSpec);
  const setBatchDraft = useClusterStore((s) => s.setBatchDraft);
  const recentOutputs = useClusterStore((s) => s.studio.recentOutputs);
  const updateStudio = useClusterStore((s) => s.updateStudio);
  const storeTarget = useClusterStore((s) => s.selectedTarget);
  const setStoreTarget = useClusterStore((s) => s.setSelectedTarget);
  const { beginActivity, endActivity, recordRenderReceipt, recordVlmQa, autoVlmQa } =
    useImageTelemetry();
  const [expandingDirector, setExpandingDirector] = useState(false);
  const [qaRunningKey, setQaRunningKey] = useState<string | null>(null);
  const [qaResultsByKey, setQaResultsByKey] = useState<Record<string, VlmQaResult>>({});

  const target = storeTarget || onlineVms[0]?.target || bestOfflineAccount?.primaryTarget || "gpu4";
  const setTarget = (t: string) => setStoreTarget(t, true);
  const [launcherOpen, setLauncherOpen] = useState(false);
  const [bootingTarget, setBootingTarget] = useState(false);
  const [showAllGpuSlots, setShowAllGpuSlots] = useState(false);
  const [showRawJson, setShowRawJson] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [raceJobId, setRaceJobId] = useState<string | null>(null);
  const [pipeline, setPipeline] = useState<WorkflowPipelineKind>(
    () => initialDraft?.pipeline || "sdxl_txt2img"
  );
  const [baseModel, setBaseModel] = useState(() =>
    initialDraft ? initialDraft.baseModel || "" : "Illustrious-XL-v2.0.safetensors"
  );
  const [vaeModel, setVaeModel] = useState(() =>
    initialDraft
      ? initialDraft.vaeModel ?? defaultVaeForPipeline(initialDraft.pipeline)
      : "sdxl_vae_fp16_fix.safetensors"
  );
  const [lora1, setLora1] = useState(() => initialDraft?.loras?.[0]?.filename || "");
  const [lora1Strength, setLora1Strength] = useState(
    () => initialDraft?.loras?.[0]?.strength ?? 0.8
  );
  const [upscalerModel, setUpscalerModel] = useState(() => initialDraft?.upscalerModel || "");
  const [enableFaceDetailer, setEnableFaceDetailer] = useState(() =>
    initialDraft ? Boolean(initialDraft.enableFaceDetailer) : true
  );
  const [prompt, setPrompt] = useState(
    () =>
      initialDraft?.prompt ||
      "masterpiece, best quality, expressive anime hero portrait, golden hour rim lighting"
  );
  const [negativePrompt, setNegativePrompt] = useState(
    () =>
      initialDraft?.negativePrompt ??
      "bad quality, blurry, deformed, lowres, extra limbs, watermark"
  );
  const [width, setWidth] = useState(
    () => initialDraft?.width ?? defaultSamplingForPipeline(initialDraft?.pipeline || "sdxl_txt2img").width
  );
  const [height, setHeight] = useState(
    () => initialDraft?.height ?? defaultSamplingForPipeline(initialDraft?.pipeline || "sdxl_txt2img").height
  );
  const [steps, setSteps] = useState(
    () => initialDraft?.steps ?? defaultSamplingForPipeline(initialDraft?.pipeline || "sdxl_txt2img").steps
  );
  const [cfg, setCfg] = useState(
    () => initialDraft?.cfg ?? defaultSamplingForPipeline(initialDraft?.pipeline || "sdxl_txt2img").cfg
  );
  const [dialogueText, setDialogueText] = useState(() => initialDraft?.dialogueText || "");
  const [voice, setVoice] = useState(() => initialDraft?.voice || "af_heart");
  const [stylePreset, setStylePreset] = useState<StylePresetId>(
    () => initialDraft?.stylePreset || "anime_vibrant"
  );
  const [adapters, setAdapters] = useState<ModularAdaptersState>(() =>
    initialDraft
      ? {
          ...DEFAULT_MODULAR_ADAPTERS,
          ipMode: initialDraft.ipConnectors?.[0]?.mode || "none",
          ipRefImage: initialDraft.ipConnectors?.[0]?.refImagePath || "",
          ipWeight: initialDraft.ipConnectors?.[0]?.weight ?? DEFAULT_MODULAR_ADAPTERS.ipWeight,
          cnMode: initialDraft.controlNets?.[0]?.mode || "none",
          cnImage: initialDraft.controlNets?.[0]?.controlImagePath || "",
          cnStrength: initialDraft.controlNets?.[0]?.strength ?? DEFAULT_MODULAR_ADAPTERS.cnStrength,
          characters: initialDraft.characters ? [...initialDraft.characters] : [],
          relight: initialDraft.relight || "none",
          relightRefImage: initialDraft.relightRefImagePath || "",
          enableHandDetailer: Boolean(initialDraft.enableHandDetailer),
          dualGpuSplit: Boolean(
            initialDraft.dualGpuSplit || DIT_SPLIT_PIPELINES.has(initialDraft.pipeline)
          ),
          enable360Preview: Boolean(
            initialDraft.enable360Preview || initialDraft.pipeline === "panorama_360"
          ),
        }
      : DEFAULT_MODULAR_ADAPTERS
  );
  const [streamingMissing, setStreamingMissing] = useState(false);

  const [compiled, setCompiled] = useState<CompiledWorkflowResult | null>(null);
  const [architectReasoning, setArchitectReasoning] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [templateName, setTemplateName] = useState("");

  // 5 TB Drive AI Preview & Review Modal State
  const [scanningDrive, setScanningDrive] = useState(false);
  const [driveScanModal, setDriveScanModal] = useState<{
    baseFolder: string;
    totalDriveFiles: number;
    linkedCount: number;
    aiProviderUsed: string | null;
    candidates: Array<DrivePreviewCandidate & { selected: boolean }>;
  } | null>(null);
  const [importingDrive, setImportingDrive] = useState(false);

  const { data: catalogData, refetch: refetchCatalog } = useQuery<{
    models: CatalogModelItem[];
  }>({
    queryKey: ["catalog-full"],
    queryFn: async () => {
      const res = await fetch("/api/catalog");
      if (!res.ok) throw new Error("Failed to load catalog");
      return res.json();
    },
    staleTime: 20000,
  });

  const { data: activeJobStatus } = useQuery<{
    jobId: string;
    status: "QUEUED" | "PROCESSING" | "COMPLETED" | "FAILED";
    outputs: Array<{ filename: string; previewUrl?: string; gdrivePath?: string; gdriveFileId?: string }>;
    errorMessage?: string | null;
  }>({
    queryKey: ["creator-job", activeJobId],
    enabled: Boolean(activeJobId),
    queryFn: async () => {
      const res = await fetch(`/api/workflow/${encodeURIComponent(activeJobId!)}/status`);
      if (!res.ok) throw new Error("Failed to poll job status");
      return res.json();
    },
    refetchInterval: (q) => {
      const st = q.state.data?.status;
      return st === "COMPLETED" || st === "FAILED" ? false : 2500;
    },
  });

  const { data: raceJobStatus } = useQuery<{
    jobId: string;
    status: "QUEUED" | "PROCESSING" | "COMPLETED" | "FAILED";
    outputs: Array<{
      filename: string;
      previewUrl?: string;
      gdrivePath?: string;
      gdriveFileId?: string;
      metrics?: ImageStageMetrics;
      vlmQa?: VlmQaResult;
    }>;
    errorMessage?: string | null;
  }>({
    queryKey: ["creator-race-job", raceJobId],
    enabled: Boolean(raceJobId),
    queryFn: async () => {
      const res = await fetch(`/api/workflow/${encodeURIComponent(raceJobId!)}/status`);
      if (!res.ok) throw new Error("Failed to poll race job status");
      return res.json();
    },
    refetchInterval: (q) => {
      const st = q.state.data?.status;
      return st === "COMPLETED" || st === "FAILED" ? false : 2500;
    },
  });

  async function handleDirectorExpand() {
    if (!prompt.trim() || expandingDirector) return;
    setExpandingDirector(true);
    const actId = beginActivity({ label: "Director Expand (Qwen3.8-27B)", kind: "director" });
    try {
      const res = await fetch("/api/image-studio/director-expand", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "single_shot",
          rawIdea: prompt,
          preferredPipeline: pipeline,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Director expansion failed");
        return;
      }
      const s = data.shot as Record<string, unknown>;
      if (typeof s.prompt === "string" && s.prompt) setPrompt(s.prompt);
      if (typeof s.negativePrompt === "string") setNegativePrompt(s.negativePrompt);
      if (typeof s.width === "number") setWidth(s.width);
      if (typeof s.height === "number") setHeight(s.height);
      if (typeof s.steps === "number") setSteps(s.steps);
      if (typeof s.cfg === "number") setCfg(s.cfg);
      toast.success(
        `Compiled shot via ${data.llmMeta?.model || "Director"} (${
          data.llmMeta?.rawDecodeTokPerSec ? `${data.llmMeta.rawDecodeTokPerSec} t/s` : "Cloud"
        })`
      );
    } finally {
      endActivity(actId);
      setExpandingDirector(false);
    }
  }

  async function runVlmQaForOutput(key: string, previewUrl: string, jobId?: string) {
    setQaRunningKey(key);
    const actId = beginActivity({ label: "VLM QA Inspection", kind: "vlm_qa" });
    try {
      const imageDataUrl = await downscaleImageToDataUrl(previewUrl, 896).catch(() => undefined);
      const res = await fetch("/api/image-studio/vlm-qa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imageDataUrl,
          previewUrl,
          prompt,
          negativePrompt,
          jobId,
          imagePodTarget: target,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "VLM QA failed");
        return;
      }
      setQaResultsByKey((prev) => ({ ...prev, [key]: data.qa }));
      recordVlmQa(data.qa);
      toast.success(`VLM QA: ${data.qa.overallScore}/100 (${data.qa.evaluatedBy})`);
    } finally {
      endActivity(actId);
      setQaRunningKey(null);
    }
  }

  // Append finished renders into shared session filmstrip cleanly
  useEffect(() => {
    const completedBatches = [
      { id: activeJobId, data: activeJobStatus, tgt: target },
      { id: raceJobId, data: raceJobStatus, tgt: "gpu1" },
    ].filter((j) => j.id && j.data?.status === "COMPLETED" && j.data.outputs?.length);
    if (completedBatches.length === 0) return;

    const current = useClusterStore.getState().studio.recentOutputs || [];
    const seenKeys = new Set(current.map((o) => `${o.jobId}:${o.filename}`));
    const additions = completedBatches.flatMap((j) =>
      (j.data?.outputs || [])
        .filter((o) => !seenKeys.has(`${j.id}:${o.filename}`))
        .map((o) => {
          const rec: ImageRenderReceiptV1 = {
            resolution: `${width}×${height}`,
            steps,
            cfg,
            checkpoint: baseModel || pipeline,
            target: j.tgt,
            metrics: (o as { metrics?: ImageStageMetrics }).metrics ?? null,
            vlmQa: (o as { vlmQa?: VlmQaResult }).vlmQa ?? null,
          };
          recordRenderReceipt(rec);
          return {
            filename: o.filename,
            gdriveFileId: o.gdriveFileId || "",
            gdrivePath: o.gdrivePath || "",
            previewUrl: o.previewUrl || "",
            target: j.tgt,
            jobId: j.id || undefined,
            receipt: rec,
          };
        })
    );
    if (additions.length > 0) {
      updateStudio({ recentOutputs: [...additions, ...current].slice(0, 18) });
      if (autoVlmQa && additions[0]?.previewUrl) {
        const firstOut = additions[0];
        void Promise.resolve().then(() =>
          runVlmQaForOutput(
            `${firstOut.jobId}:${firstOut.filename}`,
            firstOut.previewUrl,
            firstOut.jobId
          )
        );
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeJobId, activeJobStatus, raceJobId, raceJobStatus, target, updateStudio]);

  // Fetch cached models on currently selected ONLINE VM (including headless heartbeat telemetry)
  const activeVm = vms.find((v) => v.target === target);
  const peerDualT4Vm = useMemo(() => {
    if (!activeVm) return null;
    return (
      vms.find(
        (v) =>
          v.target !== activeVm.target &&
          v.provider === activeVm.provider &&
          v.sessionGroup === activeVm.sessionGroup &&
          v.status === "ONLINE"
      ) || null
    );
  }, [vms, activeVm]);
  const selectedVmOnline = activeVm?.status === "ONLINE" || activeVm?.status === "BUSY";
  const selectedVmStarting = activeVm?.status === "STARTING";
  const neededProfile: WorkerProfileId =
    (compiled?.recommendedProfile as WorkerProfileId | undefined) ??
    inferProfileForPipeline(pipeline, adapters.dualGpuSplit);
  const prewarmList: PrewarmModelRef[] = useMemo(
    () =>
      (compiled?.requiredModels ?? []).slice(0, 3).map((m) => ({
        slug: m.slug,
        category: m.category,
        filename: m.filename,
      })),
    [compiled]
  );
  const configuredTargetsSet = useMemo(
    () => new Set(configuredAccounts.flatMap((a) => a.targets)),
    [configuredAccounts]
  );
  const accountByTarget = useMemo(
    () => new Map(configuredAccounts.flatMap((a) => a.targets.map((t) => [t, a] as const))),
    [configuredAccounts]
  );
  const visibleGpuSlots = useMemo(() => {
    const baseList = vms.length
      ? vms
      : ([
          {
            target: "gpu0",
            status: "OFFLINE",
            workerProfile: "IMAGE_CORE",
            accountAlias: "acc1",
            stepProgress: 0,
          },
          {
            target: "gpu1",
            status: "OFFLINE",
            workerProfile: "IMAGE_CORE",
            accountAlias: "acc1",
            stepProgress: 0,
          },
        ] as PublicVmInstance[]);
    return baseList.filter(
      (v) =>
        showAllGpuSlots ||
        configuredAccounts.length === 0 ||
        v.status === "ONLINE" ||
        v.status === "BUSY" ||
        v.status === "STARTING" ||
        v.target === target ||
        configuredTargetsSet.has(v.target)
    );
  }, [vms, showAllGpuSlots, configuredAccounts.length, target, configuredTargetsSet]);
  const selectedAccountForTarget =
    accountByTarget.get(target) || bestOfflineAccount || null;

  const { data: vmCatalog } = useQuery<{
    models?: { checkpoints?: string[]; vaes?: string[]; loras?: string[] };
  }>({
    queryKey: ["vm-live-catalog", target],
    enabled: selectedVmOnline,
    queryFn: async () => {
      const res = await fetch(`/api/vm/${encodeURIComponent(target)}/catalog`);
      if (!res.ok) return {};
      return res.json();
    },
    staleTime: 15000,
  });

  const cachedSet = useMemo(() => {
    const set = new Set<string>();
    vmCatalog?.models?.checkpoints?.forEach((c) => set.add(c.toLowerCase()));
    vmCatalog?.models?.vaes?.forEach((c) => set.add(c.toLowerCase()));
    vmCatalog?.models?.loras?.forEach((c) => set.add(c.toLowerCase()));
    return set;
  }, [vmCatalog]);

  const models = catalogData?.models ?? [];

  function modelOriginLabel(m: CatalogModelItem): string {
    if (cachedSet.has(m.filename.toLowerCase())) return "ON GPU";
    if (m.backupStatus === "BACKED_UP") return "5TB DRIVE";
    return "HF · CIVITAI";
  }

  const baseCandidates = models.filter((m) => {
    if (pipeline === "flux3_klein") return m.compatibleBase === "Flux3Klein" && m.category === "diffusion_models";
    if (pipeline === "moss_image") return m.compatibleBase === "MOSSImage" && (m.category === "diffusion_models" || m.category === "unet");
    if (pipeline === "qwen21_edit") return m.compatibleBase === "Qwen21" && m.category === "diffusion_models";
    if (pipeline === "anima_v1") return m.compatibleBase === "Anima" && (m.category === "unet" || m.category === "diffusion_models");
    if (pipeline === "panorama_360") return m.compatibleBase === "Qwen2512" && m.category === "unet";
    if (pipeline === "neta_lumina") return m.compatibleBase === "NetaLumina";
    if (pipeline === "noob_vpred") return m.compatibleBase.includes("Noob") && m.category === "checkpoints";
    if (pipeline === "animagine_v4") return m.compatibleBase === "Animagine";
    if (pipeline === "flux_gguf") return m.category === "unet" || m.compatibleBase.includes("Flux");
    if (pipeline === "qwen_edit") return m.category === "diffusion_models" || m.compatibleBase.includes("QwenEdit");
    if (pipeline.startsWith("audio_")) return m.modality === "AUDIO" || m.category === "checkpoints";
    if (pipeline.startsWith("video_")) return m.modality === "VIDEO";
    return m.category === "checkpoints" || m.category === "diffusion_models" || m.category === "unet";
  });

  const vaeCandidates = models.filter((m) => m.category === "vae");
  const loraCandidates = models.filter((m) => m.category === "loras");
  const upscalerCandidates = models.filter((m) => m.category === "upscale_models");

  function buildSpec(): WorkflowBuildSpec {
    const adapterArrays = buildAdapterArraysFromState(adapters);
    return {
      pipeline,
      stylePreset,
      baseModel: baseModel || undefined,
      vaeModel: vaeModel || undefined,
      loras: lora1 ? [{ filename: lora1, strength: lora1Strength }] : undefined,
      ...adapterArrays,
      relight: adapters.relight,
      relightRefImagePath: adapters.relightRefImage || undefined,
      enableFaceDetailer,
      enableHandDetailer: adapters.enableHandDetailer,
      enable360Preview: adapters.enable360Preview,
      dualGpuSplit: adapters.dualGpuSplit,
      upscalerModel: upscalerModel || undefined,
      prompt,
      negativePrompt,
      width,
      height,
      steps,
      cfg,
      dialogueText: dialogueText || undefined,
      voice,
    };
  }

  function applyRecommendedSpec(spec: WorkflowBuildSpec, tunedPrompt?: { positive: string; negative: string }) {
    const defaults = defaultSamplingForPipeline(spec.pipeline);
    setPipeline(spec.pipeline);
    if (spec.stylePreset) setStylePreset(spec.stylePreset);
    setBaseModel(spec.baseModel || "");
    setVaeModel(spec.vaeModel ?? defaultVaeForPipeline(spec.pipeline));
    setSteps(spec.steps ?? defaults.steps);
    setCfg(spec.cfg ?? defaults.cfg);
    setWidth(spec.width ?? defaults.width);
    setHeight(spec.height ?? defaults.height);
    if (spec.loras?.[0]) {
      setLora1(spec.loras[0].filename);
      setLora1Strength(spec.loras[0].strength ?? 0.85);
    } else {
      setLora1("");
    }
    setEnableFaceDetailer(Boolean(spec.enableFaceDetailer));
    setUpscalerModel(spec.upscalerModel || "");
    if (spec.prompt) setPrompt(spec.prompt);
    else if (tunedPrompt?.positive) setPrompt(tunedPrompt.positive);
    if (spec.negativePrompt !== undefined) setNegativePrompt(spec.negativePrompt);
    else if (tunedPrompt?.negative !== undefined) setNegativePrompt(tunedPrompt.negative);

    setAdapters((prev) => ({
      ...prev,
      ipMode: spec.ipConnectors?.[0]?.mode || "none",
      ipRefImage: spec.ipConnectors?.[0]?.refImagePath || prev.ipRefImage,
      ipWeight: spec.ipConnectors?.[0]?.weight ?? prev.ipWeight,
      cnMode: spec.controlNets?.[0]?.mode || "none",
      cnImage: spec.controlNets?.[0]?.controlImagePath || prev.cnImage,
      cnStrength: spec.controlNets?.[0]?.strength ?? prev.cnStrength,
      characters: spec.characters ? [...spec.characters] : [],
      relight: spec.relight || "none",
      relightRefImage: spec.relightRefImagePath || "",
      enableHandDetailer: Boolean(spec.enableHandDetailer),
      dualGpuSplit: Boolean(spec.dualGpuSplit || DIT_SPLIT_PIPELINES.has(spec.pipeline)),
      enable360Preview: Boolean(spec.enable360Preview || spec.pipeline === "panorama_360"),
    }));
  }

  useEffect(() => {
    if (initialDraft) {
      setArchitectDraftSpec(null);
    }
  }, [initialDraft, setArchitectDraftSpec]);

  function handlePipelineChange(nextPipeline: WorkflowPipelineKind) {
    const isDiT = DIT_SPLIT_PIPELINES.has(nextPipeline);
    const defaults = defaultSamplingForPipeline(nextPipeline);
    setPipeline(nextPipeline);
    setBaseModel("");
    setLora1("");
    setVaeModel(defaultVaeForPipeline(nextPipeline));
    setSteps(defaults.steps);
    setCfg(defaults.cfg);
    setWidth(defaults.width);
    setHeight(defaults.height);
    setArchitectReasoning(null);
    setAdapters((prev) => ({
      ...prev,
      dualGpuSplit: isDiT,
      enable360Preview: nextPipeline === "panorama_360",
    }));
  }

  function handleApplyRecommendation(rec: WorkflowStackRecommendation) {
    applyRecommendedSpec(rec.recommendedSpec, rec.tunedPromptSample);
    setArchitectReasoning(rec.whyRecommended?.join(" ") || null);
    const matchingVm = onlineVms.find((v) => v.workerProfile === rec.targetProfile);
    if (matchingVm) setTarget(matchingVm.target);
    toast.success(`Loaded '${rec.title}' into Architect (${rec.t4ExecutionMode})`);
  }

  async function handleArchitectDesign(
    goalText: string,
    opts: { task: string; stylePreset: StylePresetId; speedPriority: string }
  ) {
    setBusyAction("architect");
    try {
      const res = await fetch("/api/workflow/compile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "architect",
          goal: goalText,
          target,
          architectInput: {
            task: opts.task,
            stylePreset: opts.stylePreset,
            speedPriority: opts.speedPriority,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "AI Architect design failed");
        return;
      }
      if (data.designedSpec) {
        applyRecommendedSpec(data.designedSpec, {
          positive: data.designedSpec.prompt || data.topRecommendation?.tunedPromptSample?.positive || "",
          negative:
            data.designedSpec.negativePrompt ?? data.topRecommendation?.tunedPromptSample?.negative ?? "",
        });
      }
      setArchitectReasoning(data.reasoning || null);
      if (data.compiled) setCompiled(data.compiled);
      toast.success(data.reasoning || "Designed & compiled modular ComfyUI workflow!");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleStreamMissingModels() {
    if (!compiled || !selectedVmOnline) return;
    setStreamingMissing(true);
    const startedItems: StreamQueueItem[] = [];
    try {
      for (const rm of compiled.requiredModels) {
        if (cachedSet.has(rm.filename.toLowerCase())) continue;
        const res = await fetch("/api/catalog/ensure", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            target,
            slug: rm.slug,
            filename: rm.filename,
            category: rm.category,
          }),
        });
        const data = await res.json();
        if (res.ok && data.status === "started") {
          startedItems.push({
            target,
            fetchJobId: data.fetchJobId ?? null,
            jobId: data.jobid ?? null,
            transport: data.transport === "rclone-gdrive" ? "rclone-gdrive" : "sidecar-fetch",
            modelName: rm.filename,
            category: rm.category,
            totalBytes: data.sizeBytes ?? 0,
          });
        }
      }
      if (startedItems.length > 0) {
        startStream(startedItems[0], startedItems.slice(1));
        toast.success(`Downloading ${startedItems.length} missing model(s) onto ${target.toUpperCase()}!`);
      } else {
        toast.success(`All required models are already present on ${target.toUpperCase()}.`);
      }
    } finally {
      setStreamingMissing(false);
    }
  }

  async function runCreatorAction(
    action: "compile" | "optimize_with_ai" | "save_template" | "compile_and_run" | "seed_race"
  ) {
    setBusyAction(action);
    try {
      if (action === "seed_race" && peerDualT4Vm) {
        const baseSpec = buildSpec();
        const seedA = baseSpec.seed ?? Math.floor(Math.random() * 1_000_000_000);
        const seedB = seedA + 1;
        const [resA, resB] = await Promise.all([
          fetch("/api/workflow/compile", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "compile_and_run",
              spec: { ...baseSpec, seed: seedA, dualGpuSplit: false },
              target,
            }),
          }).then(async (r) => ({ ok: r.ok, data: await r.json() })),
          fetch("/api/workflow/compile", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "compile_and_run",
              spec: { ...baseSpec, seed: seedB, dualGpuSplit: false },
              target: peerDualT4Vm.target,
            }),
          }).then(async (r) => ({ ok: r.ok, data: await r.json() })),
        ]);
        if (resA.ok && resA.data.jobId) setActiveJobId(resA.data.jobId);
        if (resB.ok && resB.data.jobId) setRaceJobId(resB.data.jobId);
        if (resA.data.compiled) setCompiled(resA.data.compiled);
        if (resA.ok || resB.ok) {
          toast.success(
            `2× Seed Race launched across ${target.toUpperCase()} (#${seedA}) & ${peerDualT4Vm.target.toUpperCase()} (#${seedB})!`
          );
        } else {
          toast.error("Failed to dispatch Dual-T4 Seed Race");
        }
        return;
      }

      const res = await fetch("/api/workflow/compile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          spec: buildSpec(),
          target,
          templateName: templateName.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || `Workflow ${action} failed`);
        return;
      }

      if (data.compiled) setCompiled(data.compiled);
      if (action === "compile") setArchitectReasoning(null);
      if (data.reasoning) setArchitectReasoning(data.reasoning);
      if (action === "optimize_with_ai" && data.optimizedSpec) {
        if (data.optimizedSpec.steps) setSteps(data.optimizedSpec.steps);
        if (data.optimizedSpec.cfg) setCfg(data.optimizedSpec.cfg);
        if (data.optimizedSpec.width) setWidth(data.optimizedSpec.width);
        if (data.optimizedSpec.height) setHeight(data.optimizedSpec.height);
        if (data.optimizedSpec.vaeModel) setVaeModel(data.optimizedSpec.vaeModel);
        toast.success(`AI Optimized: ${data.reasoning || "Tuned for 16GB T4"}`);
      } else if (action === "save_template") {
        toast.success("Saved custom workflow into Workflow Gallery!");
        refetchCatalog();
      } else if (action === "compile_and_run") {
        setRaceJobId(null);
        if (data.jobId) setActiveJobId(data.jobId);
        toast.success(
          data.status === "TRANSFERRING_MODELS"
            ? data.message
            : `Dispatched job ${data.jobId} to ${target.toUpperCase()}!`
        );
      } else {
        toast.success("Compiled resource-aware ComfyUI graph");
      }
    } finally {
      setBusyAction(null);
    }
  }

  function handleSendWorkflowToBatch() {
    const spec = buildSpec();
    setBatchDraft({
      baseSpec: spec,
      title: templateName.trim() || `${pipeline} · Batch`,
      suggestedMode: adapters.ipMode !== "none" ? "character_ip_set" : "prompt_list",
      createdAt: Date.now(),
    });
    toast.success("Loaded current modular workflow into Batch Studio!");
    onOpenBatch?.();
  }

  async function handleScanDriveWithAi() {
    setScanningDrive(true);
    try {
      const res = await fetch("/api/catalog/scan-drive?ai=true");
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Failed to scan Google Drive");
        return;
      }
      refetchCatalog();
      const candidates = (data.previewCandidates || []).map((c: DrivePreviewCandidate) => ({
        ...c,
        selected: true,
      }));
      setDriveScanModal({
        baseFolder: data.baseFolder,
        totalDriveFiles: data.totalDriveFiles,
        linkedCount: data.linkedCount,
        aiProviderUsed: data.aiProviderUsed,
        candidates,
      });
      toast.success(
        `Scanned ${data.totalDriveFiles} Drive files (${data.linkedCount} linked, ${candidates.length} new for review)`
      );
    } finally {
      setScanningDrive(false);
    }
  }

  async function handleApproveDriveImport() {
    if (!driveScanModal) return;
    const chosen = driveScanModal.candidates.filter((c) => c.selected);
    if (!chosen.length) return;
    setImportingDrive(true);
    try {
      const res = await fetch("/api/catalog/scan-drive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          baseFolder: driveScanModal.baseFolder,
          items: chosen,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Import failed");
        return;
      }
      toast.success(`Imported ${data.imported} Drive model(s) into Master Catalog!`);
      setDriveScanModal(null);
      refetchCatalog();
    } finally {
      setImportingDrive(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* 5 TB Drive Sync & AI Preview Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-zinc-800 bg-[#111114] px-4 py-3">
        <div className="flex items-center gap-3">
          <HardDrive className="h-4 w-4 shrink-0 text-zinc-400" />
          <div>
            <div className="text-xs font-medium text-white">
              Smart Workflow Creator (VM /tmp + 5 TB Drive + HF/Civitai)
            </div>
            <p className="text-[11px] text-zinc-500">
              Select any model in 1 click or scan Drive to AI-review unrecognized files before import.
            </p>
          </div>
        </div>

        <Button
          type="button"
          onClick={handleScanDriveWithAi}
          disabled={scanningDrive}
          className="h-8 bg-zinc-800 text-xs font-medium text-zinc-100 hover:bg-zinc-700"
        >
          {scanningDrive ? (
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
          ) : (
            <Sparkles className="mr-1.5 h-3.5 w-3.5 text-indigo-400" />
          )}
          Scan 5 TB Drive
        </Button>
      </div>

      {/* Multi-Axis Style & Workflow Recommender + AI Architect */}
      <WorkflowRecommenderBar
        onApplyRecommendation={handleApplyRecommendation}
        onArchitectDesign={handleArchitectDesign}
        architectBusy={busyAction === "architect"}
      />

      {/* Main Builder + Live Resource Inspector */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="space-y-3.5 rounded-lg border border-zinc-800 bg-[#111114] p-4 lg:col-span-7">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label className="text-[11px]">Pipeline Architecture</Label>
              <select
                value={pipeline}
                onChange={(e) => handlePipelineChange(e.target.value as WorkflowPipelineKind)}
                className="glass-input w-full rounded-xl px-3 py-2 text-xs text-zinc-100"
              >
                {PIPELINE_OPTIONS.map((op) => (
                  <option key={op.id} value={op.id} className="bg-zinc-900">
                    [{op.group}] {op.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-[11px]">Target GPU Slot</Label>
                <button
                  type="button"
                  onClick={() => setLauncherOpen(true)}
                  className="font-mono text-[10px] text-amber-300 hover:text-amber-200 hover:underline"
                >
                  Manage Kaggle ({configuredAccounts.length})
                </button>
              </div>
              <select
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                className="glass-input w-full rounded-xl px-3 py-2 font-mono text-xs text-zinc-100"
              >
                {visibleGpuSlots.map((v) => {
                  const acc = accountByTarget.get(v.target);
                  const quotaLabel = acc ? ` · ${formatQuotaHrs(acc.remainingSeconds)}` : "";
                  const stepSuffix = v.status === "STARTING" ? ` ${v.stepProgress || 1}/5` : "";
                  return (
                    <option key={v.target} value={v.target} className="bg-zinc-900">
                      {v.target.toUpperCase()} ·{" "}
                      {acc ? `${acc.alias}${acc.username ? ` (${acc.username})` : ""}` : v.accountAlias || "unlinked"}
                      {quotaLabel} · {v.status}
                      {stepSuffix} · {v.workerProfile}
                    </option>
                  );
                })}
              </select>
              {(vms.length > visibleGpuSlots.length || showAllGpuSlots) && (
                <label className="mt-1 flex cursor-pointer items-center gap-1.5 text-[10px] text-zinc-500 hover:text-zinc-300">
                  <input
                    type="checkbox"
                    checked={showAllGpuSlots}
                    onChange={(e) => setShowAllGpuSlots(e.target.checked)}
                    className="h-3 w-3"
                  />
                  Show all {vms.length} cluster slots (secondary :8189, Colab, TPU)
                </label>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label className="text-[11px]">Base Model (1-Click Drive / GPU / HF)</Label>
              <select
                value={baseModel}
                onChange={(e) => setBaseModel(e.target.value)}
                className="glass-input w-full rounded-xl px-3 py-2 text-xs text-zinc-100"
              >
                <option value="" className="bg-zinc-900">
                  Use pipeline default
                </option>
                {baseCandidates.map((m) => (
                  <option key={m.slug} value={m.filename} className="bg-zinc-900">
                    [{modelOriginLabel(m)}] {m.displayName} ({m.compatibleBase})
                  </option>
                ))}
              </select>
            </div>

            {!pipeline.startsWith("audio_") && (
              <div className="space-y-1">
                <Label className="text-[11px]">VAE (Auto T4 Fix)</Label>
                <select
                  value={vaeModel}
                  onChange={(e) => setVaeModel(e.target.value)}
                  className="glass-input w-full rounded-xl px-3 py-2 text-xs text-zinc-100"
                >
                  <option value="" className="bg-zinc-900">
                    Checkpoint built-in / Auto-guard
                  </option>
                  {vaeCandidates.map((m) => (
                    <option key={m.slug} value={m.filename} className="bg-zinc-900">
                      [{modelOriginLabel(m)}] {m.displayName}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {!pipeline.startsWith("audio_") && !pipeline.startsWith("video_") && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1 sm:col-span-2">
                <Label className="text-[11px]">Optional LoRA (Style / DMD2 / Turnaround / 360)</Label>
                <select
                  value={lora1}
                  onChange={(e) => setLora1(e.target.value)}
                  className="glass-input w-full rounded-xl px-3 py-2 text-xs text-zinc-100"
                >
                  <option value="" className="bg-zinc-900">
                    None
                  </option>
                  {loraCandidates.map((m) => (
                    <option key={m.slug} value={m.filename} className="bg-zinc-900">
                      [{modelOriginLabel(m)}] {m.displayName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1">
                <Label className="text-[11px]">LoRA Strength</Label>
                <Input
                  type="number"
                  step={0.05}
                  min={0}
                  max={1.5}
                  value={lora1Strength}
                  onChange={(e) => setLora1Strength(Number(e.target.value) || 0.8)}
                />
              </div>
            </div>
          )}

          {!pipeline.startsWith("audio_") && !pipeline.startsWith("video_") && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label className="text-[11px]">Optional 4x Upscaler</Label>
                <select
                  value={upscalerModel}
                  onChange={(e) => setUpscalerModel(e.target.value)}
                  className="glass-input w-full rounded-xl px-3 py-2 text-xs text-zinc-100"
                >
                  <option value="" className="bg-zinc-900">
                    None (1x output)
                  </option>
                  {upscalerCandidates.map((m) => (
                    <option key={m.slug} value={m.filename} className="bg-zinc-900">
                      [{modelOriginLabel(m)}] {m.displayName}
                    </option>
                  ))}
                </select>
              </div>

              <label className="flex cursor-pointer items-center justify-between rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-xs">
                <span>Enable FaceDetailer (YOLOv8m + SAM)</span>
                <input
                  type="checkbox"
                  checked={enableFaceDetailer}
                  onChange={(e) => setEnableFaceDetailer(e.target.checked)}
                  className="h-4 w-4"
                />
              </label>
            </div>
          )}

          {!pipeline.startsWith("audio_") && !pipeline.startsWith("video_") && (
            <ModularAdaptersDrawer
              value={adapters}
              onChange={setAdapters}
              target={target}
              isVmOnline={selectedVmOnline}
              pipeline={pipeline}
            />
          )}

          {pipeline.startsWith("audio_") ? (
            <div className="space-y-3">
              <div className="space-y-1">
                <Label className="text-[11px]">Dialogue / SFX / BGM Prompt</Label>
                <textarea
                  rows={3}
                  value={dialogueText || prompt}
                  onChange={(e) => {
                    setDialogueText(e.target.value);
                    setPrompt(e.target.value);
                  }}
                  className="w-full rounded-xl border border-white/10 bg-black/35 p-3 text-xs text-zinc-100"
                />
              </div>
              {pipeline === "audio_kokoro" && (
                <div className="space-y-1">
                  <Label className="text-[11px]">Kokoro Voice Preset</Label>
                  <select
                    value={voice}
                    onChange={(e) => setVoice(e.target.value)}
                    className="glass-input w-full rounded-xl px-3 py-2 text-xs text-zinc-100"
                  >
                    <option value="af_heart" className="bg-zinc-900">af_heart (Warm Female)</option>
                    <option value="af_bella" className="bg-zinc-900">af_bella (Expressive Female)</option>
                    <option value="am_adam" className="bg-zinc-900">am_adam (Deep Male)</option>
                    <option value="bf_emma" className="bg-zinc-900">bf_emma (British Narrator)</option>
                  </select>
                </div>
              )}
            </div>
          ) : (
            <>
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <Label className="text-[11px]">Positive Prompt</Label>
                  <button
                    type="button"
                    disabled={expandingDirector || !prompt.trim()}
                    onClick={handleDirectorExpand}
                    className="inline-flex items-center gap-1 rounded border border-violet-500/40 bg-violet-950/35 px-2 py-0.5 text-[10px] font-medium text-violet-200 hover:bg-violet-900/40 disabled:opacity-45"
                  >
                    {expandingDirector ? (
                      <Loader2 className="h-2.5 w-2.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-2.5 w-2.5" />
                    )}
                    Director Expand (Qwen3.8-27B)
                  </button>
                </div>
                <textarea
                  rows={2}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  className="w-full rounded-xl border border-white/10 bg-black/35 p-2.5 text-xs text-zinc-100"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[11px]">Negative Prompt</Label>
                <Input
                  value={negativePrompt}
                  onChange={(e) => setNegativePrompt(e.target.value)}
                  className="text-xs"
                />
              </div>
              <div className="grid grid-cols-4 gap-2">
                <div className="space-y-1">
                  <Label className="text-[10px]">Width</Label>
                  <Input type="number" value={width} onChange={(e) => setWidth(Number(e.target.value))} />
                </div>
                <div className="space-y-1">
                  <Label className="text-[10px]">Height</Label>
                  <Input type="number" value={height} onChange={(e) => setHeight(Number(e.target.value))} />
                </div>
                <div className="space-y-1">
                  <Label className="text-[10px]">Steps</Label>
                  <Input type="number" value={steps} onChange={(e) => setSteps(Number(e.target.value))} />
                </div>
                <div className="space-y-1">
                  <Label className="text-[10px]">CFG</Label>
                  <Input type="number" step={0.5} value={cfg} onChange={(e) => setCfg(Number(e.target.value))} />
                </div>
              </div>
            </>
          )}

          {/* Action Buttons */}
          <div className="flex flex-wrap gap-2 pt-2">
            <Button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => runCreatorAction("compile")}
              className="glass-pill text-xs text-white hover:bg-white/10"
            >
              {busyAction === "compile" ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Layers className="mr-1.5 h-3.5 w-3.5 text-cyan-300" />
              )}
              Compile &amp; Check T4 VRAM
            </Button>

            <Button
              type="button"
              disabled={Boolean(busyAction)}
              onClick={() => runCreatorAction("optimize_with_ai")}
              className="border border-violet-400/35 bg-violet-600/80 text-xs text-white hover:bg-violet-500"
            >
              {busyAction === "optimize_with_ai" ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Wand2 className="mr-1.5 h-3.5 w-3.5" />
              )}
              Ask AI to Optimize
            </Button>

            <Button
              type="button"
              disabled={Boolean(busyAction) || !selectedVmOnline}
              onClick={() => runCreatorAction("compile_and_run")}
              className="bg-indigo-600 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-45"
            >
              {busyAction === "compile_and_run" ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="mr-1.5 h-3.5 w-3.5" />
              )}
              Ensure &amp; Run on {target.toUpperCase()}
            </Button>

            {selectedVmOnline && peerDualT4Vm && !adapters.dualGpuSplit && (
              <Button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => runCreatorAction("seed_race")}
                title={`Run seed vs seed+1 simultaneously across ${target.toUpperCase()} + ${peerDualT4Vm.target.toUpperCase()}`}
                className="border border-amber-500/40 bg-amber-500/15 text-xs font-semibold text-amber-200 hover:bg-amber-500/25"
              >
                {busyAction === "seed_race" ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Shuffle className="mr-1.5 h-3.5 w-3.5" />
                )}
                2× Seed Race ({target.toUpperCase()}+{peerDualT4Vm.target.toUpperCase()})
              </Button>
            )}

            <Button
              type="button"
              variant="outline"
              onClick={handleSendWorkflowToBatch}
              className="border-cyan-500/40 bg-cyan-500/10 text-xs font-medium text-cyan-200 hover:bg-cyan-500/20"
            >
              <Layers className="mr-1.5 h-3.5 w-3.5" />
              Batch This Workflow →
            </Button>

            {selectedVmStarting ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => setLauncherOpen(true)}
                className="border-amber-500/40 bg-amber-500/15 text-xs text-amber-200 hover:bg-amber-500/25"
              >
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin text-amber-300" />
                Booting {target.toUpperCase()} · {activeVm?.stepProgress || 1}/5
              </Button>
            ) : !selectedVmOnline && selectedAccountForTarget ? (
              <Button
                type="button"
                disabled={bootingTarget}
                onClick={async () => {
                  setBootingTarget(true);
                  try {
                    const ok = await bootKaggleAccount({
                      primaryTarget: selectedAccountForTarget.primaryTarget,
                      alias: selectedAccountForTarget.alias,
                      workerProfile: neededProfile,
                      currentProfile: selectedAccountForTarget.vms[0]?.workerProfile,
                      prewarmModels: prewarmList,
                    });
                    if (ok) {
                      setTarget(selectedAccountForTarget.primaryTarget);
                      await refreshCluster();
                    }
                  } finally {
                    setBootingTarget(false);
                  }
                }}
                className="bg-amber-500 text-xs font-semibold text-zinc-950 hover:bg-amber-400"
              >
                {bootingTarget ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Power className="mr-1.5 h-3.5 w-3.5" />
                )}
                Boot {selectedAccountForTarget.alias.toUpperCase()} ({neededProfile})
              </Button>
            ) : null}

            <Button
              type="button"
              variant="outline"
              onClick={() => setLauncherOpen(true)}
              className="border-zinc-700 bg-zinc-900 text-xs text-zinc-200 hover:bg-zinc-800"
            >
              <Power className="mr-1.5 h-3.5 w-3.5 text-amber-300" />
              {selectedVmOnline ? "Kaggle VMs" : "Choose Account"}
            </Button>
          </div>
          {selectedVmOnline && activeVm?.workerProfile && activeVm.workerProfile !== neededProfile && (
            <p className="text-[11px] text-amber-300/90">
              Note: {target.toUpperCase()} is currently running <strong>{activeVm.workerProfile}</strong>, while this pipeline recommends{" "}
              <strong>{neededProfile}</strong>. Click <strong>Kaggle VMs</strong> to select a worker with {neededProfile}.
            </p>
          )}
        </div>

        {/* Right: Resource Preflight Inspector + Save Template */}
        <div className="flex flex-col justify-between space-y-4 rounded-lg border border-zinc-800 bg-[#111114] p-4 lg:col-span-5">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <Cpu className="h-3.5 w-3.5 text-zinc-400" />
                <span>T4 Resource Inspector</span>
              </div>
              {compiled && (
                <span
                  className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                    compiled.vramStatus === "OVER_T4_LIMIT"
                      ? "bg-rose-500/15 text-rose-300"
                      : compiled.vramStatus === "TIGHT"
                      ? "bg-amber-500/15 text-amber-200"
                      : "bg-emerald-500/15 text-emerald-300"
                  }`}
                >
                  {compiled.vramEstimateGb} /{" "}
                  {compiled.recommendedProfile === "IMAGE_DIT_DUAL_T4" ? "32G Dual-T4" : "16G T4"} ·{" "}
                  {compiled.vramStatus}
                </span>
              )}
            </div>

            {architectReasoning && (
              <div className="rounded-lg border border-violet-500/30 bg-violet-500/10 p-2.5 text-[11px] text-violet-200">
                <strong className="text-violet-100">Architect Reasoning:</strong> {architectReasoning}
              </div>
            )}

            {(activeJobStatus || raceJobStatus) && (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {[
                  { label: target.toUpperCase(), id: activeJobId, data: activeJobStatus, dismiss: () => setActiveJobId(null) },
                  ...(raceJobId && raceJobStatus
                    ? [{ label: peerDualT4Vm?.target.toUpperCase() || "GPU1", id: raceJobId, data: raceJobStatus, dismiss: () => setRaceJobId(null) }]
                    : []),
                ]
                  .filter((j) => j.data)
                  .map((jobEntry) => {
                    const st = jobEntry.data!;
                    return (
                      <div
                        key={st.jobId}
                        className={`space-y-2 rounded-lg border p-2.5 text-[11px] ${
                          raceJobId ? "" : "sm:col-span-2"
                        } ${
                          st.status === "COMPLETED"
                            ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                            : st.status === "FAILED"
                            ? "border-rose-500/35 bg-rose-500/10 text-rose-200"
                            : "border-indigo-500/35 bg-indigo-500/10 text-indigo-200"
                        }`}
                      >
                        <div className="flex items-center justify-between font-mono text-[10px] font-semibold">
                          <span className="flex items-center gap-1.5">
                            {(st.status === "QUEUED" || st.status === "PROCESSING") && (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            )}
                            {jobEntry.label} · {st.jobId.slice(-6)} · {st.status}
                          </span>
                          <button
                            type="button"
                            onClick={jobEntry.dismiss}
                            className="text-zinc-400 hover:text-white"
                          >
                            Dismiss
                          </button>
                        </div>
                        {st.status === "FAILED" && st.errorMessage && (
                          <p className="text-rose-200">{st.errorMessage}</p>
                        )}
                        {st.status === "COMPLETED" && st.outputs?.length > 0 && (
                          <div className="grid grid-cols-1 gap-2 pt-1">
                            {st.outputs.map((out, idx) => {
                              const outKey = `${st.jobId}:${out.filename}`;
                              const outRec: ImageRenderReceiptV1 = {
                                resolution: `${width}×${height}`,
                                steps,
                                cfg,
                                checkpoint: baseModel || pipeline,
                                target: jobEntry.label,
                                metrics: (out as { metrics?: ImageStageMetrics }).metrics ?? null,
                                vlmQa:
                                  qaResultsByKey[outKey] ??
                                  (out as { vlmQa?: VlmQaResult }).vlmQa ??
                                  null,
                              };
                              return (
                                <div key={idx} className="space-y-1">
                                  {out.previewUrl ? (
                                    <div className="relative group">
                                      {/* eslint-disable-next-line @next/next/no-img-element */}
                                      <img
                                        src={out.previewUrl}
                                        alt={out.filename}
                                        className="max-h-72 w-full rounded border border-zinc-800 object-contain bg-black/40"
                                      />
                                      <a
                                        href={out.previewUrl}
                                        download={out.filename}
                                        className="absolute bottom-2 right-2 hidden items-center gap-1 rounded bg-black/75 px-2 py-1 text-[10px] text-white group-hover:inline-flex"
                                      >
                                        <Download className="h-3 w-3" /> Save
                                      </a>
                                    </div>
                                  ) : (
                                    <span className="font-mono text-[10px]">Generated: {out.filename}</span>
                                  )}
                                  {out.previewUrl && (
                                    <ImageRenderReceiptBar
                                      receipt={outRec}
                                      onLockSeed={(s) => updateStudio({ seed: s })}
                                      qaRunning={qaRunningKey === outKey}
                                      onRunVlmQa={() =>
                                        runVlmQaForOutput(outKey, out.previewUrl!, st.jobId)
                                      }
                                      onRerollWithVlmFix={(fixPrompt, fixNeg) => {
                                        setPrompt(fixPrompt);
                                        if (fixNeg) setNegativePrompt(fixNeg);
                                        void runCreatorAction("compile_and_run");
                                      }}
                                    />
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
              </div>
            )}

            {recentOutputs && recentOutputs.length > 0 && (
              <div className="space-y-1.5 rounded-lg border border-zinc-800 bg-zinc-950 p-2.5">
                <div className="flex items-center justify-between text-[10px] font-medium uppercase tracking-wider text-zinc-400">
                  <span>Session Filmstrip ({recentOutputs.length})</span>
                  <button
                    type="button"
                    onClick={() => updateStudio({ recentOutputs: [] })}
                    className="text-zinc-500 hover:text-zinc-200"
                  >
                    Clear
                  </button>
                </div>
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {recentOutputs.map((ro, idx) => (
                    <a
                      key={`${ro.jobId}-${ro.filename}-${idx}`}
                      href={ro.previewUrl || "#"}
                      target="_blank"
                      rel="noreferrer"
                      className="group relative h-14 w-14 shrink-0 overflow-hidden rounded border border-zinc-800 bg-black/50"
                      title={`${ro.target?.toUpperCase() || "GPU"} · ${ro.filename}`}
                    >
                      {ro.previewUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={ro.previewUrl} alt={ro.filename} className="h-full w-full object-cover" />
                      ) : (
                        <div className="flex h-full items-center justify-center font-mono text-[9px] text-zinc-500">
                          {ro.filename.slice(0, 6)}
                        </div>
                      )}
                      {ro.target && (
                        <span className="absolute bottom-0 left-0 right-0 bg-black/75 px-1 text-center font-mono text-[8px] text-emerald-300">
                          {ro.target.toUpperCase()}
                        </span>
                      )}
                    </a>
                  ))}
                </div>
              </div>
            )}

            {activeStream?.active && activeStream.target === target && (
              <div
                className={`space-y-1.5 rounded-md border p-2.5 text-[11px] ${
                  activeStream.completed
                    ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-200"
                    : "border-indigo-500/35 bg-indigo-500/10 text-indigo-200"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[10px]">
                  <span className="truncate font-semibold">
                    {activeStream.completed ? "Loaded" : "Downloading"} {activeStream.modelName}
                    {queuedStreams.length > 0 ? ` (+${queuedStreams.length} queued)` : ""}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {activeStream.speedMbps > 0 && (
                      <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 font-semibold text-emerald-300">
                        {activeStream.speedMbps.toFixed(1)} MB/s
                      </span>
                    )}
                    <span>
                      {activeStream.percentage}% · {activeStream.speedText}
                    </span>
                  </div>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                  <div
                    className={`h-full transition-all duration-300 ${
                      activeStream.completed ? "bg-emerald-400" : "bg-indigo-400"
                    }`}
                    style={{ width: `${activeStream.percentage}%` }}
                  />
                </div>
              </div>
            )}

            {!compiled ? (
              <p className="rounded-md border border-zinc-800 bg-zinc-950 p-3 text-xs text-zinc-500">
                Click <strong>Compile &amp; Check T4 VRAM</strong> or <strong>AI Architect</strong> to inspect required models, safety guardrails, and ComfyUI graph.
              </p>
            ) : (
              <div className="space-y-2.5 text-xs">
                <div className="rounded-md border border-zinc-800 bg-zinc-950 p-2.5">
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="text-[10px] font-medium uppercase text-zinc-500">
                      Required Models ({compiled.requiredModels.length}) · {compiled.recommendedProfile}
                    </span>
                    {selectedVmOnline && compiled.requiredModels.length > 0 && (
                      <button
                        type="button"
                        disabled={streamingMissing}
                        onClick={handleStreamMissingModels}
                        className="inline-flex items-center gap-1 rounded border border-cyan-500/35 bg-cyan-500/10 px-2 py-0.5 text-[10px] font-medium text-cyan-200 hover:bg-cyan-500/20"
                      >
                        {streamingMissing ? (
                          <Loader2 className="h-2.5 w-2.5 animate-spin" />
                        ) : (
                          <DownloadCloud className="h-2.5 w-2.5" />
                        )}
                        Stream Missing to {target.toUpperCase()}
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {compiled.requiredModels.map((rm) => {
                      const onGpu = cachedSet.has(rm.filename.toLowerCase());
                      return (
                        <span
                          key={`${rm.category}/${rm.filename}`}
                          className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                            onGpu
                              ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                              : "border-zinc-800 bg-zinc-900 text-zinc-300"
                          }`}
                        >
                          {rm.category}/{rm.filename}
                        </span>
                      );
                    })}
                  </div>
                </div>

                {compiled.t4GuardrailsApplied.map((g, i) => (
                  <div
                    key={i}
                    className="flex items-start gap-2 rounded-xl border border-emerald-400/25 bg-emerald-500/10 p-2.5 text-[11px] text-emerald-200"
                  >
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{g}</span>
                  </div>
                ))}

                {compiled.warnings.map((w, i) => (
                  <div
                    key={i}
                    className="flex items-start gap-2 rounded-xl border border-amber-400/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-200"
                  >
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{w}</span>
                  </div>
                ))}

                <div className="rounded-lg border border-zinc-800 bg-zinc-950">
                  <button
                    type="button"
                    onClick={() => setShowRawJson((p) => !p)}
                    className="flex w-full items-center justify-between px-3 py-2 text-left text-[11px] font-medium text-zinc-300 hover:text-white"
                  >
                    <span className="flex items-center gap-1.5">
                      <Code2 className="h-3.5 w-3.5 text-zinc-400" />
                      <span>
                        {showRawJson ? "Hide" : "Show"} API Graph JSON ({Object.keys(compiled.graph).length} nodes)
                      </span>
                    </span>
                    {showRawJson ? (
                      <ChevronDown className="h-3.5 w-3.5 text-zinc-400" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 text-zinc-400" />
                    )}
                  </button>
                  {showRawJson && (
                    <pre className="max-h-56 overflow-auto border-t border-zinc-800 bg-black/60 p-3 font-mono text-[10px] text-zinc-300">
                      {JSON.stringify(compiled.graph, null, 2)}
                    </pre>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 border-t border-white/10 pt-3">
            <Input
              value={templateName}
              onChange={(e) => setTemplateName(e.target.value)}
              placeholder="Custom template name..."
              className="text-xs"
            />
            <Button
              type="button"
              variant="outline"
              disabled={Boolean(busyAction)}
              onClick={() => runCreatorAction("save_template")}
              className="shrink-0 border-white/15 bg-white/[0.05] text-xs text-zinc-100 hover:bg-white/10"
            >
              <BookmarkPlus className="mr-1.5 h-3.5 w-3.5" />
              Save Template
            </Button>
          </div>
        </div>
      </div>

      <KaggleVmLauncherDialog
        open={launcherOpen}
        onOpenChange={setLauncherOpen}
        vms={vms}
        desiredProfile={neededProfile}
        prewarmModels={prewarmList}
        onTargetSelected={(t) => setTarget(t)}
      />

      {/* AI-Assisted 5 TB Drive Preview & Review Modal */}
      <Dialog open={Boolean(driveScanModal)} onOpenChange={(o) => !o && setDriveScanModal(null)}>
        <DialogContent className="glass-popover max-w-3xl border-white/15 text-zinc-100">
          <DialogHeader>
            <DialogTitle>5 TB Google Drive Model Discovery — AI Preview &amp; Review</DialogTitle>
            <DialogDescription className="text-zinc-400">
              Folder: <code>{driveScanModal?.baseFolder}/models/</code> · Linked{" "}
              {driveScanModal?.linkedCount || 0} known files · Found{" "}
              {driveScanModal?.candidates.length || 0} unrecognized files{" "}
              {driveScanModal?.aiProviderUsed ? `(AI reviewed via ${driveScanModal.aiProviderUsed})` : "(heuristic preview)"}
            </DialogDescription>
          </DialogHeader>

          {driveScanModal && driveScanModal.candidates.length === 0 ? (
            <div className="rounded-xl border border-emerald-400/25 bg-emerald-500/10 p-4 text-xs text-emerald-200">
              All {driveScanModal.totalDriveFiles} files inside your Drive `models/` directory are already linked in your Master Catalog!
            </div>
          ) : (
            <div className="space-y-3">
              <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
                {driveScanModal?.candidates.map((item, idx) => (
                  <div
                    key={item.gdriveFileId}
                    className="space-y-2 rounded-xl border border-white/10 bg-black/35 p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <label className="flex items-center gap-2 font-semibold text-white">
                        <input
                          type="checkbox"
                          checked={item.selected}
                          onChange={(e) => {
                            const next = [...driveScanModal.candidates];
                            next[idx] = { ...next[idx], selected: e.target.checked };
                            setDriveScanModal({ ...driveScanModal, candidates: next });
                          }}
                        />
                        <span className="font-mono text-[11px] text-cyan-300">
                          {item.relativePath}
                        </span>
                      </label>
                      {item.aiReviewed && (
                        <span className="rounded-full bg-violet-500/20 px-2 py-0.5 text-[10px] text-violet-200">
                          AI Classified
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                      <Input
                        value={item.displayName}
                        onChange={(e) => {
                          const next = [...driveScanModal.candidates];
                          next[idx] = { ...next[idx], displayName: e.target.value };
                          setDriveScanModal({ ...driveScanModal, candidates: next });
                        }}
                        placeholder="Display Name"
                        className="text-[11px] sm:col-span-2"
                      />
                      <select
                        value={item.modality}
                        onChange={(e) => {
                          const next = [...driveScanModal.candidates];
                          next[idx] = {
                            ...next[idx],
                            modality: e.target.value as DrivePreviewCandidate["modality"],
                          };
                          setDriveScanModal({ ...driveScanModal, candidates: next });
                        }}
                        className="glass-input rounded-xl px-2 py-1 text-[11px]"
                      >
                        <option value="IMAGE" className="bg-zinc-900">IMAGE</option>
                        <option value="AUDIO" className="bg-zinc-900">AUDIO</option>
                        <option value="VIDEO" className="bg-zinc-900">VIDEO</option>
                        <option value="SHARED" className="bg-zinc-900">SHARED</option>
                      </select>
                      <Input
                        value={item.compatibleBase}
                        onChange={(e) => {
                          const next = [...driveScanModal.candidates];
                          next[idx] = { ...next[idx], compatibleBase: e.target.value };
                          setDriveScanModal({ ...driveScanModal, candidates: next });
                        }}
                        placeholder="Base (SDXL/Flux)"
                        className="text-[11px]"
                      />
                    </div>
                    {item.notes && <p className="text-[11px] text-zinc-400">{item.notes}</p>}
                  </div>
                ))}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setDriveScanModal(null)}
                  className="border-white/15 bg-white/[0.04] text-xs"
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  disabled={importingDrive}
                  onClick={handleApproveDriveImport}
                  className="bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-500"
                >
                  {importingDrive ? (
                    <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="mr-2 h-3.5 w-3.5" />
                  )}
                  Approve &amp; Import Selected into Catalog
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

