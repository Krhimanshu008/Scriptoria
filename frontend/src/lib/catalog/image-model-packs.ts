import type { WorkerProfileId } from "@/lib/catalog/worker-profiles";

export interface ImageModelPackSpec {
  id: string;
  label: string;
  shortLabel: string;
  profiles: WorkerProfileId[];
  approxDiskGb: number;
  notes: string;
  slugs: string[];
}

export const IMAGE_MODEL_PACKS: ImageModelPackSpec[] = [
  {
    id: "qwen21-turbo-pack",
    label: "Qwen-Image 2.1 Turbo + pe_i2i (3 files · ~17.4 GB)",
    shortLabel: "Qwen 2.1 Turbo Pack",
    profiles: ["IMAGE_DIT_DUAL_T4", "IMAGE_GGUF_EDIT"],
    approxDiskGb: 17.4,
    notes: "Dual-T4 INT8 ConvRot UNet + pe_i2i reference text encoder + Qwen 2.1 VAE.",
    slugs: [
      "qwen-image-2-1-turbo-int8-convrot",
      "qwen35-9b-qwen21-pe-i2i-int8",
      "qwen-image-2-1-vae",
    ],
  },
  {
    id: "qwen-edit-2511-pack",
    label: "Qwen-Image-Edit 2511 + Lightning (4 files · ~23.3 GB)",
    shortLabel: "Qwen-Edit 2511 Pack",
    profiles: ["IMAGE_DIT_DUAL_T4", "IMAGE_GGUF_EDIT"],
    approxDiskGb: 23.3,
    notes: "Q4_K_M GGUF + Qwen2.5-VL 7B encoder + 4-step Lightning LoRA + Qwen VAE.",
    slugs: [
      "qwen-image-edit-2511-q4km",
      "qwen-2-5-vl-7b-fp8-scaled",
      "qwen-edit-2511-lightning-4step",
      "qwen-image-vae",
    ],
  },
  {
    id: "qwen-2512-360-pack",
    label: "Qwen-Image 2512 + 360° Panorama + 2.5-VL (4 files · ~21.8 GB)",
    shortLabel: "Qwen 2512 + 360° Pack",
    profiles: ["IMAGE_DIT_DUAL_T4", "IMAGE_GGUF_EDIT"],
    approxDiskGb: 21.8,
    notes: "Qwen-Image 2512 Q4_K_M + Qwen2.5-VL 7B encoder + 360° Panorama LoRA + Qwen VAE.",
    slugs: [
      "qwen-image-2512-q4km",
      "qwen-2-5-vl-7b-fp8-scaled",
      "qwen-360-diffusion-2512",
      "qwen-image-vae",
    ],
  },
  {
    id: "flux3-klein-pack",
    label: "FLUX 3 Klein Dual-T4 Pack (3 files · ~16.5 GB)",
    shortLabel: "FLUX 3 Klein Pack",
    profiles: ["IMAGE_DIT_DUAL_T4", "IMAGE_GGUF_EDIT"],
    approxDiskGb: 16.5,
    notes: "FLUX 3 Klein INT8 ConvRot + Qwen3.5 9B prompt upsampler + FLUX2 VAE.",
    slugs: [
      "flux3-image-klein-int8-convrot",
      "qwen35-9b-flux3-upsampler-int8",
      "flux2-vae",
    ],
  },
  {
    id: "moss-image-pack",
    label: "MOSS-Image 8-Step DMD2 Pack (4 files · ~17.2 GB)",
    shortLabel: "MOSS 8-Step Pack",
    profiles: ["IMAGE_DIT_DUAL_T4", "IMAGE_GGUF_EDIT"],
    approxDiskGb: 17.2,
    notes: "MOSS-Image SFT INT8 + Qwen3.5 9B encoder + DMD2 8-step LoRA + FLUX2 VAE.",
    slugs: [
      "moss-image-sft-int8-convrot",
      "qwen35-9b-int8-convrot",
      "moss-image-8step-dmd2-lora",
      "flux2-vae",
    ],
  },
  {
    id: "noobai-vpred-pack",
    label: "NoobAI V-Pred 1.0 + Detailers (4 files · ~7.5 GB)",
    shortLabel: "NoobAI V-Pred Pack",
    profiles: ["IMAGE_CORE", "BASE_COMFY"],
    approxDiskGb: 7.5,
    notes: "NoobAI V-Pred 1.0 + SDXL FP16 fix VAE + FaceDetailer YOLOv8m + SAM ViT-B.",
    slugs: [
      "noobai-xl-vpred-1-0",
      "sdxl-vae-fp16-fix",
      "yolo-face-yolov8m",
      "sam-vit-b",
    ],
  },
  {
    id: "illustrious-v2-pack",
    label: "Illustrious XL v2.0 + SDXL VAE (2 files · ~7.0 GB)",
    shortLabel: "Illustrious v2.0 Pack",
    profiles: ["IMAGE_CORE", "BASE_COMFY"],
    approxDiskGb: 7.0,
    notes: "Illustrious XL v2.0 base checkpoint + T4-safe SDXL FP16 fix VAE.",
    slugs: ["illustrious-xl-v2-0", "sdxl-vae-fp16-fix"],
  },
  {
    id: "dreamshaper-turbo-pack",
    label: "DreamShaper XL Turbo v2.1 + VAE (2 files · ~7.0 GB)",
    shortLabel: "DreamShaper Turbo Pack",
    profiles: ["IMAGE_CORE", "BASE_COMFY"],
    approxDiskGb: 7.0,
    notes: "Fast SDXL Turbo checkpoint + T4-safe SDXL FP16 fix VAE.",
    slugs: ["dreamshaper-xl-v2-turbo", "sdxl-vae-fp16-fix"],
  },
  {
    id: "audio-sfx-pack",
    label: "Kokoro TTS + MMAudio SFX (2 files · ~2.4 GB)",
    shortLabel: "Audio TTS + SFX Pack",
    profiles: ["AUDIO_LIPSYNC"],
    approxDiskGb: 2.4,
    notes: "Voices & foley/SFX runtime models.",
    slugs: ["kokoro-v1-0-tts", "mmaudio-small-16k"],
  },
];

export function getImagePacksForProfile(profileId?: string | null): ImageModelPackSpec[] {
  const pid = (profileId || "BASE_COMFY") as WorkerProfileId;
  const matched = IMAGE_MODEL_PACKS.filter((p) => p.profiles.includes(pid));
  return matched.length > 0 ? matched : IMAGE_MODEL_PACKS;
}

export function resolveImagePackById(packId?: string | null): ImageModelPackSpec | null {
  if (!packId) return null;
  return IMAGE_MODEL_PACKS.find((p) => p.id === packId) ?? null;
}

export type ImageModelFamily = "qwen_image" | "flux3" | "moss" | "sdxl_anime" | "audio";
export type ImageDatasetRole = "shared_encoders" | "diffusion_pack" | "all_in_one";

export interface ImageDatasetPreset {
  id: string;
  family: ImageModelFamily;
  role: ImageDatasetRole;
  label: string;
  shortLabel: string;
  datasetSlugSuffix: string;
  requiredProfile: WorkerProfileId;
  compatibleProfiles: WorkerProfileId[];
  dependsOnDatasetIds?: string[];
  approxGb: number;
  slugs: string[];
  notes: string;
}

export const KAGGLE_DATASET_SAFE_CAP_GB = 19.0;

export const IMAGE_DATASET_PRESETS: ImageDatasetPreset[] = [
  {
    id: "qwen-img-shared",
    family: "qwen_image",
    role: "shared_encoders",
    label: "Qwen Image Shared Encoders + VAEs (4 files · ~18.7 GB)",
    shortLabel: "Qwen Shared TE+VAE",
    datasetSlugSuffix: "scriptoria-qwen-img-shared",
    requiredProfile: "IMAGE_DIT_DUAL_T4",
    compatibleProfiles: ["IMAGE_DIT_DUAL_T4", "IMAGE_GGUF_EDIT"],
    approxGb: 18.7,
    slugs: [
      "qwen35-9b-qwen21-pe-i2i-int8",
      "qwen-2-5-vl-7b-fp8-scaled",
      "qwen-image-vae",
      "qwen-image-2-1-vae",
    ],
    notes: "Shared by Qwen 2.1, Qwen-Edit 2511, and Qwen 2512 + 360°. Build once, mount everywhere.",
  },
  {
    id: "qwen21-unet-pack",
    family: "qwen_image",
    role: "diffusion_pack",
    label: "Qwen-Image 2.1 Turbo + Base + 8-Step LoRA (3 files · ~17.0 GB)",
    shortLabel: "Qwen 2.1 UNet Pack",
    datasetSlugSuffix: "scriptoria-qwen21-pack",
    requiredProfile: "IMAGE_DIT_DUAL_T4",
    compatibleProfiles: ["IMAGE_DIT_DUAL_T4"],
    dependsOnDatasetIds: ["qwen-img-shared"],
    approxGb: 17.0,
    slugs: [
      "qwen-image-2-1-turbo-int8-convrot",
      "qwen-image-2-1-int8-convrot",
      "qwen-21-8step-lora",
    ],
    notes: "Dual-T4 Split (32G): INT8 ConvRot DiT on cuda:0 + Qwen3.5-9B PE TE on cuda:1.",
  },
  {
    id: "qwen-edit-2511-pack",
    family: "qwen_image",
    role: "diffusion_pack",
    label: "Qwen-Image-Edit 2511 Q4_K_M + Lightning + Edit LoRAs (6 files · ~14.0 GB)",
    shortLabel: "Qwen-Edit 2511 Pack",
    datasetSlugSuffix: "scriptoria-qwen-edit-2511",
    requiredProfile: "IMAGE_GGUF_EDIT",
    compatibleProfiles: ["IMAGE_DIT_DUAL_T4", "IMAGE_GGUF_EDIT"],
    dependsOnDatasetIds: ["qwen-img-shared"],
    approxGb: 14.0,
    slugs: [
      "qwen-image-edit-2511-q4km",
      "qwen-edit-2511-lightning-4step",
      "qwen-edit-2509-light-migration",
      "qwen-edit-fusion-lora",
      "qwen-edit-multiple-angles",
      "qwen-edit-relight-lora",
    ],
    notes: "4-step Lightning image edit, relight, fusion & multi-angle LoRAs (needs ComfyUI-GGUF).",
  },
  {
    id: "qwen-2512-360-pack",
    family: "qwen_image",
    role: "diffusion_pack",
    label: "Qwen-Image 2512 Q4_K_M + 360° Panorama LoRA (2 files · ~12.6 GB)",
    shortLabel: "Qwen 2512 + 360° Pack",
    datasetSlugSuffix: "scriptoria-qwen-2512",
    requiredProfile: "IMAGE_DIT_DUAL_T4",
    compatibleProfiles: ["IMAGE_DIT_DUAL_T4", "IMAGE_GGUF_EDIT"],
    dependsOnDatasetIds: ["qwen-img-shared"],
    approxGb: 12.6,
    slugs: ["qwen-image-2512-q4km", "qwen-360-diffusion-2512"],
    notes: "Seamless 2:1 equirectangular 360° world panoramas + scene renders (needs ComfyUI-GGUF).",
  },
  {
    id: "flux3-klein-dataset",
    family: "flux3",
    role: "all_in_one",
    label: "FLUX 3 Klein Dual-T4 All-in-One (3 files · ~15.7 GB)",
    shortLabel: "FLUX 3 Klein Dataset",
    datasetSlugSuffix: "scriptoria-flux3-klein",
    requiredProfile: "IMAGE_DIT_DUAL_T4",
    compatibleProfiles: ["IMAGE_DIT_DUAL_T4"],
    approxGb: 15.7,
    slugs: ["flux3-image-klein-int8-convrot", "qwen35-9b-flux3-upsampler-int8", "flux2-vae"],
    notes: "Self-contained FLUX 3 Klein INT8 ConvRot + 9B Upsampler + FLUX2 VAE.",
  },
  {
    id: "moss-image-dataset",
    family: "moss",
    role: "all_in_one",
    label: "MOSS-Image 5B 8-Step DMD2 All-in-One (5 files · ~16.1 GB)",
    shortLabel: "MOSS 8-Step Dataset",
    datasetSlugSuffix: "scriptoria-moss-image",
    requiredProfile: "IMAGE_DIT_DUAL_T4",
    compatibleProfiles: ["IMAGE_DIT_DUAL_T4"],
    approxGb: 16.1,
    slugs: [
      "moss-image-sft-int8-convrot",
      "qwen35-9b-int8-convrot",
      "moss-image-8step-dmd2-lora",
      "moss-color-depth-control-lora",
      "flux2-vae",
    ],
    notes: "Self-contained multi-character spatial DiT + 8-step DMD2.",
  },
  {
    id: "sdxl-anime-core-dataset",
    family: "sdxl_anime",
    role: "all_in_one",
    label: "SDXL Anime Core: NoobAI + Illustrious v2 + IPA + Detailers (~18.5 GB)",
    shortLabel: "SDXL Anime Dataset",
    datasetSlugSuffix: "scriptoria-sdxl-anime",
    requiredProfile: "IMAGE_CORE",
    compatibleProfiles: ["IMAGE_CORE", "BASE_COMFY"],
    approxGb: 18.5,
    slugs: [
      "noobai-xl-vpred-1-0",
      "illustrious-xl-v2-0",
      "sdxl-vae-fp16-fix",
      "noob-ipadapter-mark1",
      "clip-vision-g",
      "yolo-face-yolov8m",
      "sam-vit-b",
      "4x-animesharp",
    ],
    notes: "Parallel 2×16G T4 anime suite with NoobAI IPA Mk1 + FaceDetailer + 4x-AnimeSharp.",
  },
];

export function resolveImageDatasetPresetById(id?: string | null): ImageDatasetPreset | null {
  if (!id) return null;
  return IMAGE_DATASET_PRESETS.find((p) => p.id === id) ?? null;
}

export function getComfyEnvDatasetSuffix(profileId: WorkerProfileId | string): string {
  switch (profileId) {
    case "IMAGE_DIT_DUAL_T4":
      return "scriptoria-comfy-env-dit";
    case "IMAGE_GGUF_EDIT":
      return "scriptoria-comfy-env-gguf";
    case "IMAGE_CORE":
      return "scriptoria-comfy-env-core";
    default:
      return "scriptoria-comfy-env";
  }
}

export function getRecommendedDatasetsForProfile(
  username: string,
  profileId: WorkerProfileId | string,
  family: ImageModelFamily = "qwen_image"
): string[] {
  const envSlug = `${username}/${getComfyEnvDatasetSuffix(profileId)}`;
  if (family === "qwen_image") {
    return [
      envSlug,
      `${username}/scriptoria-qwen-img-shared`,
      `${username}/scriptoria-qwen21-pack`,
      `${username}/scriptoria-qwen-2512`,
    ];
  }
  const familyPresets = IMAGE_DATASET_PRESETS.filter((p) => p.family === family);
  return [envSlug, ...familyPresets.map((p) => `${username}/${p.datasetSlugSuffix}`)];
}
