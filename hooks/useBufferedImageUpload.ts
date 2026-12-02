"use client";

import { useState, useEffect, useCallback, useRef } from "react";

/**
 * Manages a buffered local image file + object URL preview so uploads
 * only occur on explicit form save and object URLs are always revoked.
 */
export function useBufferedImageUpload() {
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const activePreviewUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (activePreviewUrlRef.current) {
        URL.revokeObjectURL(activePreviewUrlRef.current);
        activePreviewUrlRef.current = null;
      }
    };
  }, []);

  const selectFile = useCallback((file: File) => {
    if (activePreviewUrlRef.current) {
      URL.revokeObjectURL(activePreviewUrlRef.current);
    }
    const nextUrl = URL.createObjectURL(file);
    activePreviewUrlRef.current = nextUrl;
    setPendingFile(file);
    setPreviewUrl(nextUrl);
  }, []);

  const clearPending = useCallback(() => {
    if (activePreviewUrlRef.current) {
      URL.revokeObjectURL(activePreviewUrlRef.current);
      activePreviewUrlRef.current = null;
    }
    setPendingFile(null);
    setPreviewUrl(null);
  }, []);

  return {
    pendingFile,
    previewUrl,
    selectFile,
    clearPending,
  };
}
