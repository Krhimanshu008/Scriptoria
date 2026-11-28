import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { getAuthUser } from "@/lib/auth/session";
import { getDecryptedCredential } from "@/lib/crypto/credentials";
import { KaggleOrchestrator } from "@/lib/orchestrator/kaggle-client";
import {
  buildFastbootCachePythonCode,
  buildImageDatasetPythonCode,
  buildLlmDatasetPythonCode,
} from "@/lib/orchestrator/fastboot-builder";
import { getWorkerProfile, isLlmWorkerProfile } from "@/lib/catalog/worker-profiles";
import {
  getComfyEnvDatasetSuffix,
  KAGGLE_DATASET_SAFE_CAP_GB,
  resolveImageDatasetPresetById,
} from "@/lib/catalog/image-model-packs";
import { ensureUserCatalogSeeded } from "@/lib/catalog/seed-catalog";
import {
  getDefaultPresetForLlmProfile,
  resolveLlmPresetById,
} from "@/lib/llm/llm-model-presets";
import { appendSystemLog } from "@/lib/logs/logger";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ target: string }> }
) {
  try {
    const user = await getAuthUser(req);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { target } = await params;
    const vm = await prisma.vmInstance.findUnique({
      where: { userId_target: { userId: user.userId, target } },
    });
    if (!vm || vm.provider !== "kaggle") {
      return NextResponse.json({ error: `Kaggle VM target '${target}' not found.` }, { status: 404 });
    }

    const body = (await req.json().catch(() => ({}))) as {
      buildKind?: "comfy_env" | "image_dataset" | "llm_dataset";
      profileId?: string;
      presetId?: string;
      packId?: string;
    };
    const requestedPreset = resolveImageDatasetPresetById(body.presetId || body.packId);
    const profile = getWorkerProfile(
      body.profileId || requestedPreset?.requiredProfile || vm.workerProfile || "IMAGE_CORE"
    );
    if (profile.accelerator === "tpu") {
      return NextResponse.json(
        { error: `Profile '${profile.id}' uses TPU HBM runtime and does not require a Kaggle Dataset build.` },
        { status: 400 }
      );
    }

    const cred = await getDecryptedCredential(user.userId, "kaggle", vm.accountAlias);
    if (!cred?.username || !cred.secret) {
      return NextResponse.json(
        { error: `Missing Kaggle credentials for '${vm.accountAlias}' in Settings Vault.` },
        { status: 400 }
      );
    }

    const buildKind =
      body.buildKind ??
      (isLlmWorkerProfile(profile.id)
        ? "llm_dataset"
        : requestedPreset
        ? "image_dataset"
        : "comfy_env");

    if (buildKind === "image_dataset") {
      if (!requestedPreset) {
        return NextResponse.json(
          { error: "Specify a valid Image Dataset presetId (e.g., qwen-img-shared, qwen21-unet-pack)." },
          { status: 400 }
        );
      }
      if (requestedPreset.approxGb > KAGGLE_DATASET_SAFE_CAP_GB) {
        return NextResponse.json(
          { error: `Preset '${requestedPreset.shortLabel}' (${requestedPreset.approxGb} GB) exceeds Kaggle's ${KAGGLE_DATASET_SAFE_CAP_GB} GiB output cap.` },
          { status: 400 }
        );
      }
      await ensureUserCatalogSeeded(user.userId);
      const assets = await prisma.modelAsset.findMany({
        where: { userId: user.userId, slug: { in: requestedPreset.slugs } },
      });
      const bySlug = new Map(assets.map((a) => [a.slug, a]));
      const missingSlugs = requestedPreset.slugs.filter((s) => !bySlug.has(s));
      if (missingSlugs.length > 0) {
        return NextResponse.json(
          { error: `Missing catalog model(s) for preset '${requestedPreset.id}': ${missingSlugs.join(", ")}` },
          { status: 400 }
        );
      }

      const [hfCred, civCred] = await Promise.all([
        getDecryptedCredential(user.userId, "huggingface", "default").catch(() => null),
        getDecryptedCredential(user.userId, "civitai", "default").catch(() => null),
      ]);

      const pythonCode = buildImageDatasetPythonCode({
        presetId: requestedPreset.id,
        shortLabel: requestedPreset.shortLabel,
        family: requestedPreset.family,
        requiredProfile: requestedPreset.requiredProfile,
        datasetSlugSuffix: requestedPreset.datasetSlugSuffix,
        hfToken: hfCred?.secret || null,
        civitaiToken: civCred?.secret || null,
        files: requestedPreset.slugs.map((s) => {
          const a = bySlug.get(s)!;
          return {
            slug: a.slug,
            category: a.category,
            subdir: a.subdir,
            filename: a.filename,
            expectedSizeBytes: a.sizeBytes,
            sha256: a.sha256,
            hfRepoId: a.hfRepoId,
            hfFilePath: a.hfFilePath,
            civitaiVersionId: a.civitaiVersionId,
            directUrl: a.directUrl,
          };
        }),
      });

      const kernelSlug = `sc-ds-${requestedPreset.id}`
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, "-")
        .replace(/^-|-$/g, "");
      const pushRes = await KaggleOrchestrator.pushKernel({
        credentials: {
          username: cred.username,
          key: cred.secret,
          authType: cred.authType === "bearer" ? "bearer" : "basic",
        },
        kernelSlug,
        pythonCode,
        datasetDataSources: [],
        enableGpu: false,
        enableTpu: false,
      });

      await appendSystemLog({
        userId: user.userId,
        vmInstanceId: vm.id,
        category: "KAGGLE",
        level: "SUCCESS",
        message: `Triggered 0-GPU Image Dataset builder (${requestedPreset.shortLabel}) -> ${pushRes.url}`,
      });

      return NextResponse.json({
        ok: true,
        kind: "image_dataset",
        profileId: requestedPreset.requiredProfile,
        requiredProfile: requestedPreset.requiredProfile,
        presetId: requestedPreset.id,
        kernelSlug,
        username: cred.username,
        suggestedDatasetSlug: `${cred.username}/${requestedPreset.datasetSlugSuffix}`,
        url: pushRes.url,
      });
    }

    const isLlm = buildKind === "llm_dataset";
    const preset = isLlm
      ? resolveLlmPresetById(body.presetId) || getDefaultPresetForLlmProfile(profile.id)
      : null;

    const kernelSlug = isLlm ? "ml-llm-dataset-builder" : "ml-env-cache-builder";
    const pythonCode = isLlm && preset
      ? buildLlmDatasetPythonCode({
          presetId: preset.id,
          shortLabel: preset.shortLabel,
          primaryRepo: preset.repoId,
          fileHints: preset.preferredFilenames,
          mmprojHints: preset.mmprojHints,
          companions: (preset.companionRepos || []).map((c) => ({
            role: c.role,
            repoId: c.repoId,
            fileHints: c.preferredFilenames,
            mmprojHints: c.mmprojHints,
          })),
        })
      : buildFastbootCachePythonCode(profile.id);

    const pushRes = await KaggleOrchestrator.pushKernel({
      credentials: {
        username: cred.username,
        key: cred.secret,
        authType: cred.authType === "bearer" ? "bearer" : "basic",
      },
      kernelSlug,
      pythonCode,
      datasetDataSources: [],
      enableGpu: false,
      enableTpu: false,
    });

    await appendSystemLog({
      userId: user.userId,
      vmInstanceId: vm.id,
      category: "KAGGLE",
      level: "SUCCESS",
      message: isLlm && preset
        ? `Triggered 0-GPU CPU Qwen LLM Dataset builder (${preset.shortLabel}) -> ${pushRes.url}`
        : `Triggered 0-GPU CPU FastBoot cache build (${profile.id}) -> ${pushRes.url}`,
    });

    return NextResponse.json({
      ok: true,
      kind: isLlm ? "llm_dataset" : "comfy_fastboot",
      profileId: profile.id,
      presetId: preset?.id || null,
      kernelSlug,
      username: cred.username,
      suggestedDatasetSlug: isLlm
        ? `${cred.username}/scriptoria-qwen-llm`
        : `${cred.username}/${getComfyEnvDatasetSuffix(profile.id)}`,
      url: pushRes.url,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to trigger FastBoot CPU build";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
