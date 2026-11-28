"use client";

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { ImageRenderReceiptV1 } from "@/types/media-contract";
import type { VlmQaResult } from "@/lib/orchestrator/vm-helpers";

export type ImageActivityKind = "single" | "batch" | "director" | "vlm_qa";

export interface ImageTelemetryActivity {
  id: string;
  label: string;
  kind: ImageActivityKind;
  startedAt: number;
  elapsedMs: number;
}

export interface ImageSessionStats {
  totalRenders: number;
  hotCacheHits: number;
  qaCount: number;
  qaPassCount: number;
}

interface ImageTelemetryContextValue {
  activeActivity: ImageTelemetryActivity | null;
  lastReceipt: ImageRenderReceiptV1 | null;
  sessionStats: ImageSessionStats;
  autoVlmQa: boolean;
  setAutoVlmQa: (enabled: boolean) => void;
  beginActivity: (opts: { label: string; kind: ImageActivityKind }) => string;
  endActivity: (id: string) => void;
  recordRenderReceipt: (receipt: ImageRenderReceiptV1) => void;
  recordVlmQa: (qa: VlmQaResult) => void;
  resetSessionStats: () => void;
}

const STATS_KEY = "scriptoria_image_telemetry_v1";
const ImageTelemetryContext = createContext<ImageTelemetryContextValue | null>(null);

/**
 * Downscales an image URL or data URL client-side to max 896px JPEG q=0.82
 * so VLM QA payloads stay ~90 KB and complete well inside Cloudflare's 100s timeout.
 */
export async function downscaleImageToDataUrl(srcUrl: string, maxDim = 896): Promise<string> {
  if (!srcUrl) throw new Error("Missing image source URL");
  const img = new Image();
  img.crossOrigin = "anonymous";
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("Failed to load image for VLM QA"));
    img.src = srcUrl;
  });
  const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
  const w = Math.max(1, Math.round((img.width || maxDim) * scale));
  const h = Math.max(1, Math.round((img.height || maxDim) * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas context unavailable");
  ctx.drawImage(img, 0, 0, w, h);
  return canvas.toDataURL("image/jpeg", 0.82);
}

export function ImageTelemetryProvider({ children }: { children: React.ReactNode }) {
  const [activeActivity, setActiveActivity] = useState<ImageTelemetryActivity | null>(null);
  const [lastReceipt, setLastReceipt] = useState<ImageRenderReceiptV1 | null>(null);
  const [autoVlmQa, setAutoVlmQa] = useState(false);
  const [sessionStats, setSessionStats] = useState<ImageSessionStats>({
    totalRenders: 0,
    hotCacheHits: 0,
    qaCount: 0,
    qaPassCount: 0,
  });
  const activeIdRef = useRef<string | null>(null);

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      try {
        const raw = window.sessionStorage.getItem(STATS_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw) as ImageSessionStats;
        if (typeof parsed.totalRenders === "number") {
          setSessionStats(parsed);
        }
      } catch {
        // ignore storage errors
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, []);

  const activeId = activeActivity?.id ?? null;
  useEffect(() => {
    if (!activeId) return;
    const timer = window.setInterval(() => {
      setActiveActivity((cur) =>
        cur && cur.id === activeId ? { ...cur, elapsedMs: Date.now() - cur.startedAt } : cur
      );
    }, 100);
    return () => window.clearInterval(timer);
  }, [activeId]);

  const persistStats = useCallback((next: ImageSessionStats) => {
    try {
      window.sessionStorage.setItem(STATS_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  }, []);

  const beginActivity = useCallback(
    (opts: { label: string; kind: ImageActivityKind }) => {
      const id = `img-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      activeIdRef.current = id;
      setActiveActivity({
        id,
        label: opts.label,
        kind: opts.kind,
        startedAt: Date.now(),
        elapsedMs: 0,
      });
      return id;
    },
    []
  );

  const endActivity = useCallback((id: string) => {
    if (activeIdRef.current === id) {
      activeIdRef.current = null;
      setActiveActivity(null);
    }
  }, []);

  const recordRenderReceipt = useCallback(
    (receipt: ImageRenderReceiptV1) => {
      setLastReceipt(receipt);
      setSessionStats((prev) => {
        const next: ImageSessionStats = {
          totalRenders: prev.totalRenders + 1,
          hotCacheHits: prev.hotCacheHits + (receipt.metrics?.hotCacheHit ? 1 : 0),
          qaCount: prev.qaCount + (receipt.vlmQa ? 1 : 0),
          qaPassCount:
            prev.qaPassCount + (receipt.vlmQa && !receipt.vlmQa.retryRecommended ? 1 : 0),
        };
        persistStats(next);
        return next;
      });
    },
    [persistStats]
  );

  const recordVlmQa = useCallback(
    (qa: VlmQaResult) => {
      setLastReceipt((prev) => (prev ? { ...prev, vlmQa: qa } : prev));
      setSessionStats((prev) => {
        const next: ImageSessionStats = {
          ...prev,
          qaCount: prev.qaCount + 1,
          qaPassCount: prev.qaPassCount + (!qa.retryRecommended ? 1 : 0),
        };
        persistStats(next);
        return next;
      });
    },
    [persistStats]
  );

  const resetSessionStats = useCallback(() => {
    const empty = { totalRenders: 0, hotCacheHits: 0, qaCount: 0, qaPassCount: 0 };
    setSessionStats(empty);
    try {
      window.sessionStorage.removeItem(STATS_KEY);
    } catch {
      // ignore
    }
  }, []);

  return (
    <ImageTelemetryContext.Provider
      value={{
        activeActivity,
        lastReceipt,
        sessionStats,
        autoVlmQa,
        setAutoVlmQa,
        beginActivity,
        endActivity,
        recordRenderReceipt,
        recordVlmQa,
        resetSessionStats,
      }}
    >
      {children}
    </ImageTelemetryContext.Provider>
  );
}

export function useImageTelemetry() {
  const ctx = useContext(ImageTelemetryContext);
  if (!ctx) {
    throw new Error("useImageTelemetry must be used within ImageTelemetryProvider");
  }
  return ctx;
}
