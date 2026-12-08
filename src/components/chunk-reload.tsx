"use client";

import { useEffect } from "react";
import { isChunkLoadFailure, reloadForChunkFailure } from "@/lib/chunk-load-failure";

/**
 * After a deploy, a tab still on the old build can fail to load a chunk; that rejection never reaches an error
 * boundary, so the page hangs on its skeleton. Catch it and reload once (`lib/chunk-load-failure.ts`).
 */
export function ChunkReload() {
  useEffect(() => {
    const onRejection = (e: PromiseRejectionEvent) => {
      if (isChunkLoadFailure(e.reason)) reloadForChunkFailure();
    };
    const onError = (e: ErrorEvent) => {
      if (isChunkLoadFailure(e.error ?? e.message)) reloadForChunkFailure();
    };
    window.addEventListener("unhandledrejection", onRejection);
    window.addEventListener("error", onError);
    return () => {
      window.removeEventListener("unhandledrejection", onRejection);
      window.removeEventListener("error", onError);
    };
  }, []);
  return null;
}
