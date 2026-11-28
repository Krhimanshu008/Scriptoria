import type {
  BootMetadata,
  ComfyLiveTelemetry,
  DualT4TopologyMode,
  GpuHardwareTelemetry,
  ImageLastRenderTelemetry,
  LlmWatchdogTelemetry,
} from "@/lib/orchestrator/vm-helpers";

export interface ImageOnlinePodDto {
  target: string;
  peerTargets: string[];
  sessionGroup: string;
  provider: string;
  accountAlias: string;
  workerProfile: string;
  profileLabel: string;
  headless: boolean;
  publicUrl: string | null;
  topologyMode: DualT4TopologyMode;
  requestedTopologyMode: DualT4TopologyMode | null;
  vramTotalGb: number;
  vramUsedGb: number;
  reachable: boolean;
}

export interface LlmBridgeStatus {
  localLlmOnline: boolean;
  localLlmTarget: string | null;
  localLlmModel: string;
  mode: "on_pod_copilot" | "llm_studio_2xt4" | "vault_cloud_fallback" | "offline";
  vaultFallbackCount: number;
}

export interface ImageAncillaryReadiness {
  engine: {
    status: "ready" | "partial" | "offline";
    profileId: string;
    profileTag: string;
    label: string;
    customNodesExpected: number;
    missingNodes: string[];
  };
  modelPack: {
    status: "hot" | "dataset" | "staging" | "staged" | "empty" | "offline";
    source?: "dataset" | "tmp" | "mixed" | "empty";
    datasetMountedCount?: number;
    hotModels: string[];
    stagedCount: number;
    recommendedPackId: string | null;
    recommendedPackLabel: string | null;
  };
  ancillaryModels: {
    hasVae: boolean;
    hasTextEncoder: boolean;
    hasDetailer: boolean;
    hasControlNet: boolean;
    cachedNamesCount: number;
  };
  storage: {
    freeGb: number | null;
    usedGb: number | null;
    totalGb: number | null;
    status: "healthy" | "warn" | "critical" | "unknown";
  };
  syncFailover: {
    driveHealthy: boolean;
    driveNeedsReconnect: boolean;
    localVaultReady: boolean;
    llmBridgeMode: LlmBridgeStatus["mode"];
  };
}

export interface ImageHealthResponse {
  vmStatus: string;
  target: string | null;
  peerTargets: string[];
  accountAlias: string;
  workerProfile: string;
  topologyMode: DualT4TopologyMode;
  requestedTopologyMode: DualT4TopologyMode | null;
  reachable: boolean;
  bootStep: number;
  vramTotalGb: number;
  vramUsedGb: number;
  onlinePods: ImageOnlinePodDto[];
  gpus: GpuHardwareTelemetry[];
  comfyLive: ComfyLiveTelemetry | null;
  lastRender: ImageLastRenderTelemetry | null;
  watchdog: LlmWatchdogTelemetry | null;
  ancillary: ImageAncillaryReadiness;
  llmBridge: LlmBridgeStatus;
  activeTransfer: BootMetadata["activeTransfer"] | null;
  recentLogs: string[];
}
