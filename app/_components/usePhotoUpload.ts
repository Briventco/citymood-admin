"use client";

import { useState } from "react";
import type { MediaItem } from "@/lib/admin/repo";
import { resizeForUpload } from "@/lib/admin/resize-image";
import type { Media } from "@/lib/admin/types";
import { replacePhotoFile, uploadPhoto } from "../media-actions";

/** Resize in the browser, then upload. Returns the new media row, or sets `error`. */
export function usePhotoUpload() {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function upload(
    file: File,
    meta: { alt?: string; caption?: string; credit?: string; skipResize?: boolean } = {},
  ): Promise<MediaItem | null> {
    setError(null);
    setUploading(true);
    try {
      const ready = meta.skipResize ? file : (await resizeForUpload(file)).file;
      const form = new FormData();
      form.set("file", ready);
      if (meta.alt) form.set("alt", meta.alt);
      if (meta.caption) form.set("caption", meta.caption);
      if (meta.credit) form.set("credit", meta.credit);
      const result = await uploadPhoto(form);
      if (!result.ok) {
        setError(result.error);
        return null;
      }
      return result.data;
    } catch (e) {
      setError(e instanceof Error ? e.message : "The upload didn’t work. Try again.");
      return null;
    } finally {
      setUploading(false);
    }
  }

  async function replaceFile(id: string, file: File, options: { skipResize?: boolean } = {}): Promise<Media | null> {
    setError(null);
    setUploading(true);
    try {
      const ready = options.skipResize ? file : (await resizeForUpload(file)).file;
      const form = new FormData();
      form.set("file", ready);
      const result = await replacePhotoFile(id, form);
      if (!result.ok) {
        setError(result.error);
        return null;
      }
      return result.data;
    } catch (e) {
      setError(e instanceof Error ? e.message : "The photo couldn’t be updated. Try again.");
      return null;
    } finally {
      setUploading(false);
    }
  }

  return { upload, replaceFile, uploading, error, clearError: () => setError(null) };
}
