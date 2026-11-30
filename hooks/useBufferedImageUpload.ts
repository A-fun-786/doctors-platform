"use client";

import { useState, useEffect, useCallback } from "react";

/**
 * Manages a buffered local image file + object URL preview so uploads
 * only occur on explicit form save and object URLs are always revoked.
 */
export function useBufferedImageUpload() {
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  const selectFile = useCallback(
    (file: File) => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
      setPendingFile(file);
      setPreviewUrl(URL.createObjectURL(file));
    },
    [previewUrl]
  );

  const clearPending = useCallback(() => {
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }
    setPendingFile(null);
    setPreviewUrl(null);
  }, [previewUrl]);

  return {
    pendingFile,
    previewUrl,
    selectFile,
    clearPending,
  };
}
