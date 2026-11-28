import { NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { getAuthUser } from "@/lib/auth/session";
import { isLlmWorkerProfile, getWorkerProfile } from "@/lib/catalog/worker-profiles";
import { getImagePacksForProfile } from "@/lib/catalog/image-model-packs";
import { resolveCandidateLlmConfigs } from "@/lib/agent/llm-client";
import {
  parseBootMetadata,
  type DualT4TopologyMode,
  type GpuHardwareTelemetry,
} from "@/lib/orchestrator/vm-helpers";

export async function GET() {
  try {
    const user = await getAuthUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const allVms = await prisma.vmInstance.findMany({
      where: { userId: user.userId },
      orderBy: { target: "asc" },
    });

    const imageVms = allVms.filter(
      (v) => !v.target.startsWith("tpu") && !isLlmWorkerProfile(v.workerProfile)
    );
    const llmVms = allVms.filter(
      (v) => !v.target.startsWith("tpu") && isLlmWorkerProfile(v.workerProfile)
    );

    const onlineGroups = new Map<string, typeof imageVms>();
    for (const row of imageVms.filter((v) => v.status === "ONLINE" || v.status === "BUSY")) {
      const grp = row.sessionGroup || row.target;
      const arr = onlineGroups.get(grp) || [];
      arr.push(row);
      onlineGroups.set(grp, arr);
    }

    const startingVm = imageVms.find((v) => v.status === "STARTING") || null;
    const offlineFallbackVm =
      imageVms.find(
        (v) => v.workerProfile === "IMAGE_DIT_DUAL_T4" || v.workerProfile === "IMAGE_CORE"
      ) ||
      imageVms[0] ||
      null;

    const onlinePods = Array.from(onlineGroups.values()).map((rows) => {
      const primary = rows.find((r) => Boolean(r.bootMetadataJson)) || rows[0];
      const meta = parseBootMetadata(primary.bootMetadataJson);
      const hbAgeMs = primary.lastHeartbeat ? Date.now() - primary.lastHeartbeat.getTime() : 999_999;
      const reachable = primary.publicUrl ? true : hbAgeMs < 240_000;
      const gpusFromMeta = meta?.gpus && meta.gpus.length > 0 ? meta.gpus : null;
      const vramTotalGb = gpusFromMeta
        ? Number(gpusFromMeta.reduce((s, g) => s + g.vramTotalGb, 0).toFixed(2))
        : Number(rows.reduce((s, r) => s + (r.vramTotalGb || 15), 0).toFixed(2));
      const vramUsedGb = gpusFromMeta
        ? Number(gpusFromMeta.reduce((s, g) => s + g.vramUsedGb, 0).toFixed(2))
        : Number(rows.reduce((s, r) => s + (r.vramUsedGb || 0), 0).toFixed(2));

      return {
        primary,
        rows,
        meta,
        dto: {
          target: primary.target,
          peerTargets: rows.map((r) => r.target),
          sessionGroup: primary.sessionGroup,
          provider: primary.provider,
          accountAlias: primary.accountAlias,
          workerProfile: primary.workerProfile,
          profileLabel: getWorkerProfile(primary.workerProfile).label,
          headless: !primary.publicUrl,
          publicUrl: primary.publicUrl || null,
          topologyMode: (meta?.topologyMode ||
            (primary.workerProfile === "IMAGE_DIT_DUAL_T4"
              ? "dual_split"
              : rows.length > 1
              ? "dual_parallel"
              : "single")) as DualT4TopologyMode,
          requestedTopologyMode: (meta?.requestedTopologyMode as DualT4TopologyMode | null) || null,
          vramTotalGb,
          vramUsedGb,
          reachable,
        },
      };
    });

    const activePod = onlinePods.find((p) => p.dto.reachable) || onlinePods[0] || null;
    const primaryRow = activePod?.primary || startingVm || offlineFallbackVm;
    const primaryMeta = activePod?.meta || parseBootMetadata(primaryRow?.bootMetadataJson);
    const activeProfile = getWorkerProfile(primaryRow?.workerProfile);

    const gpus: GpuHardwareTelemetry[] =
      activePod && primaryMeta?.gpus && primaryMeta.gpus.length > 0
        ? primaryMeta.gpus
        : activePod
        ? activePod.rows.map((r, idx) => {
            const tot = Number((r.vramTotalGb || 15).toFixed(2));
            const used = Number((r.vramUsedGb || 0).toFixed(2));
            return {
              index: idx,
              name: r.gpuName || `Tesla T4 GPU ${idx}`,
              role:
                activePod.dto.topologyMode === "dual_split"
                  ? idx === 0
                    ? "DiT CUDA:0"
                    : "Text Enc CUDA:1"
                  : `ComfyUI :${r.internalPort}`,
              vramTotalGb: tot,
              vramUsedGb: used,
              vramFreeGb: Number(Math.max(0, tot - used).toFixed(2)),
              tempC: null,
              utilPct: null,
              powerW: null,
              powerLimitW: 70,
            };
          })
        : [];

    const onlineLlmVm = llmVms.find((v) => v.status === "ONLINE");
    const onlineLlmMeta = parseBootMetadata(onlineLlmVm?.bootMetadataJson);
    const copilotActive = activePod?.dto.topologyMode === "copilot_split";
    const vaultFallbacks = await resolveCandidateLlmConfigs(user.userId);
    const llmBridge = {
      localLlmOnline: Boolean(
        (onlineLlmVm && onlineLlmMeta?.runtimeMode === "llm_ready") || copilotActive
      ),
      localLlmTarget: copilotActive
        ? activePod?.dto.target || null
        : onlineLlmVm?.target || null,
      localLlmModel: copilotActive
        ? "Qwen3-VL-8B (On-Pod Co-Pilot)"
        : onlineLlmMeta?.activeModelName || "Qwen3.8-27B VLM + MTP",
      mode: copilotActive
        ? ("on_pod_copilot" as const)
        : onlineLlmVm && onlineLlmMeta?.runtimeMode === "llm_ready"
        ? ("llm_studio_2xt4" as const)
        : vaultFallbacks.length > 0
        ? ("vault_cloud_fallback" as const)
        : ("offline" as const),
      vaultFallbackCount: vaultFallbacks.length,
    };

    const storageFiles = primaryMeta?.storageFiles ?? [];
    const hotModelsList = Object.values(primaryMeta?.hotModels ?? {}).flat();
    const compatiblePacks = getImagePacksForProfile(activeProfile.id);
    const cachedFileNames = new Set(
      storageFiles.map((f) => f.name.split("/").pop()?.toLowerCase() || "")
    );

    const ancillary = {
      engine: {
        status: !activePod
          ? ("offline" as const)
          : (primaryMeta?.comfyAncillary?.missingCustomNodes?.length ?? 0) > 0
          ? ("partial" as const)
          : ("ready" as const),
        profileId: activeProfile.id,
        profileTag: activeProfile.shortTag,
        label: activePod ? `ComfyUI · ${activeProfile.shortTag}` : "Offline",
        customNodesExpected: activeProfile.customNodes.length,
        missingNodes: primaryMeta?.comfyAncillary?.missingCustomNodes ?? [],
      },
      modelPack: {
        status: !activePod
          ? ("offline" as const)
          : hotModelsList.length > 0
          ? ("hot" as const)
          : primaryMeta?.activeTransfer
          ? ("staging" as const)
          : (primaryMeta?.comfyAncillary?.datasetMountedCount ?? 0) > 0
          ? ("dataset" as const)
          : storageFiles.length > 0
          ? ("staged" as const)
          : ("empty" as const),
        source: primaryMeta?.comfyAncillary?.modelPackSource ?? (storageFiles.length > 0 ? "tmp" : "empty"),
        datasetMountedCount: primaryMeta?.comfyAncillary?.datasetMountedCount ?? 0,
        hotModels: hotModelsList,
        stagedCount: storageFiles.length,
        recommendedPackId: compatiblePacks[0]?.id ?? null,
        recommendedPackLabel: compatiblePacks[0]?.shortLabel ?? null,
      },
      ancillaryModels: {
        hasVae:
          primaryMeta?.comfyAncillary?.hasVae ??
          storageFiles.some((f) => f.category === "vae"),
        hasTextEncoder:
          primaryMeta?.comfyAncillary?.hasTextEncoder ??
          storageFiles.some((f) => f.category === "text_encoders" || f.category === "clip"),
        hasDetailer:
          primaryMeta?.comfyAncillary?.hasDetailer ??
          storageFiles.some((f) => f.category === "ultralytics" || f.category === "sams"),
        hasControlNet:
          primaryMeta?.comfyAncillary?.hasControlNet ??
          storageFiles.some((f) => f.category === "controlnet" || f.category === "ipadapter"),
        cachedNamesCount: cachedFileNames.size,
      },
      storage: {
        freeGb: primaryMeta?.disk?.freeGb ?? null,
        usedGb: primaryMeta?.disk?.usedGb ?? null,
        totalGb: primaryMeta?.disk?.totalGb ?? null,
        status:
          primaryMeta?.disk?.freeGb == null
            ? ("unknown" as const)
            : primaryMeta.disk.freeGb < 5
            ? ("critical" as const)
            : primaryMeta.disk.freeGb < 10
            ? ("warn" as const)
            : ("healthy" as const),
      },
      syncFailover: {
        driveHealthy: Boolean(primaryMeta?.driveHealthy) && !primaryMeta?.driveNeedsReconnect,
        driveNeedsReconnect: Boolean(primaryMeta?.driveNeedsReconnect),
        localVaultReady: true,
        llmBridgeMode: llmBridge.mode,
      },
    };

    const watchdog = (() => {
      const wd = primaryMeta?.watchdog;
      if (!activePod || !wd) return null;
      const hbAgeSec = activePod.primary.lastHeartbeat
        ? Math.max(0, Math.floor((Date.now() - activePod.primary.lastHeartbeat.getTime()) / 1000))
        : 0;
      return {
        idleRemainingSec:
          typeof wd.idleRemainingSec === "number"
            ? Math.max(0, wd.idleRemainingSec - hbAgeSec)
            : null,
        idleTimeoutSec: wd.idleTimeoutSec,
        lastActiveEpoch: wd.lastActiveEpoch,
      };
    })();

    return NextResponse.json({
      vmStatus: activePod ? "ONLINE" : startingVm?.status || "OFFLINE",
      target: activePod?.dto.target || startingVm?.target || offlineFallbackVm?.target || null,
      peerTargets: activePod?.dto.peerTargets || [],
      accountAlias:
        activePod?.dto.accountAlias || startingVm?.accountAlias || offlineFallbackVm?.accountAlias || "acc1",
      workerProfile: activeProfile.id,
      topologyMode: activePod?.dto.topologyMode || "dual_parallel",
      requestedTopologyMode: activePod?.dto.requestedTopologyMode || null,
      reachable: Boolean(activePod?.dto.reachable),
      bootStep: activePod?.primary.stepProgress ?? startingVm?.stepProgress ?? 0,
      vramTotalGb: activePod?.dto.vramTotalGb ?? 30,
      vramUsedGb: activePod?.dto.vramUsedGb ?? 0,
      onlinePods: onlinePods.map((p) => p.dto),
      gpus,
      comfyLive: primaryMeta?.comfyLive ?? null,
      lastRender: primaryMeta?.lastRenderTelemetry ?? null,
      watchdog,
      ancillary,
      llmBridge,
      activeTransfer: primaryMeta?.activeTransfer ?? null,
      recentLogs: primaryMeta?.recentLogs ?? [],
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to inspect Image Studio health";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
