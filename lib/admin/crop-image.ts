// Client-side image cropping & rotation utilities. Pure geometry functions are
// exported separately so they can be unit-tested in Node without a browser DOM.

import { MAX_SIDE } from "./resize-image";

export type CropRect = {
  /** Normalized 0..1 coordinates relative to the (possibly rotated) image. */
  x: number;
  y: number;
  width: number;
  height: number;
};

export type CropHandle = "move" | "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

export type Rotation = 0 | 90 | 180 | 270;

export type AspectPresetId = "16:9" | "3:2" | "4:3" | "1:1" | "free";

export type AspectPreset = {
  id: AspectPresetId;
  label: string;
  /** Width / height, or null for freeform. */
  ratio: number | null;
};

export const ASPECT_PRESETS: readonly AspectPreset[] = [
  { id: "16:9", label: "Live site (16:9)", ratio: 16 / 9 },
  { id: "3:2", label: "Card (3:2)", ratio: 3 / 2 },
  { id: "4:3", label: "4:3", ratio: 4 / 3 },
  { id: "1:1", label: "Square", ratio: 1 },
  { id: "free", label: "Free", ratio: null },
];

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function rotatedDimensions(width: number, height: number, rotation: Rotation): { width: number; height: number } {
  return rotation === 90 || rotation === 270 ? { width: height, height: width } : { width, height };
}

/** Largest centered normalized crop rectangle matching `targetRatio` (or full image if null). */
export function fitCropToAspect(imgW: number, imgH: number, targetRatio: number | null): CropRect {
  if (!targetRatio || imgW <= 0 || imgH <= 0) {
    return { x: 0, y: 0, width: 1, height: 1 };
  }
  const naturalRatio = imgW / imgH;
  if (naturalRatio > targetRatio) {
    const width = targetRatio / naturalRatio;
    return { x: (1 - width) / 2, y: 0, width, height: 1 };
  }
  const height = naturalRatio / targetRatio;
  return { x: 0, y: (1 - height) / 2, width: 1, height };
}

/** Moves a crop rectangle by normalized deltas while keeping it inside [0, 1]. */
export function moveCrop(rect: CropRect, dx: number, dy: number): CropRect {
  return {
    x: clamp(rect.x + dx, 0, Math.max(0, 1 - rect.width)),
    y: clamp(rect.y + dy, 0, Math.max(0, 1 - rect.height)),
    width: rect.width,
    height: rect.height,
  };
}

/** Resizes (or moves) a crop rectangle from a handle drag in normalized deltas. */
export function applyCropDrag(
  start: CropRect,
  handle: CropHandle,
  dx: number,
  dy: number,
  imgW: number,
  imgH: number,
  targetRatio: number | null,
): CropRect {
  if (handle === "move") return moveCrop(start, dx, dy);
  if (imgW <= 0 || imgH <= 0) return start;

  const minPx = Math.min(Math.max(40, Math.min(imgW, imgH) * 0.08), imgW, imgH);
  let left = start.x * imgW;
  let top = start.y * imgH;
  let right = (start.x + start.width) * imgW;
  let bottom = (start.y + start.height) * imgH;
  const pdx = dx * imgW;
  const pdy = dy * imgH;

  if (!targetRatio) {
    if (handle.includes("w")) left = clamp(left + pdx, 0, right - minPx);
    if (handle.includes("e")) right = clamp(right + pdx, left + minPx, imgW);
    if (handle.includes("n")) top = clamp(top + pdy, 0, bottom - minPx);
    if (handle.includes("s")) bottom = clamp(bottom + pdy, top + minPx, imgH);
    return {
      x: left / imgW,
      y: top / imgH,
      width: (right - left) / imgW,
      height: (bottom - top) / imgH,
    };
  }

  // Aspect-locked edge drags: anchor opposite edge, stay centered on perpendicular axis.
  if (handle === "e" || handle === "w") {
    const cy = (top + bottom) / 2;
    const maxW = Math.min(handle === "e" ? imgW - left : right, imgH * targetRatio);
    const minW = Math.min(maxW, Math.max(minPx, minPx * targetRatio));
    const w = clamp((right - left) + (handle === "e" ? pdx : -pdx), minW, maxW);
    const h = w / targetRatio;
    const nextLeft = handle === "e" ? left : right - w;
    const nextTop = clamp(cy - h / 2, 0, Math.max(0, imgH - h));
    return { x: nextLeft / imgW, y: nextTop / imgH, width: w / imgW, height: h / imgH };
  }

  if (handle === "n" || handle === "s") {
    const cx = (left + right) / 2;
    const maxH = Math.min(handle === "s" ? imgH - top : bottom, imgW / targetRatio);
    const minH = Math.min(maxH, Math.max(minPx, minPx / targetRatio));
    const h = clamp((bottom - top) + (handle === "s" ? pdy : -pdy), minH, maxH);
    const w = h * targetRatio;
    const nextTop = handle === "s" ? top : bottom - h;
    const nextLeft = clamp(cx - w / 2, 0, Math.max(0, imgW - w));
    return { x: nextLeft / imgW, y: nextTop / imgH, width: w / imgW, height: h / imgH };
  }

  // Aspect-locked corner drags: anchor the opposite corner.
  const sx = handle.includes("e") ? 1 : -1;
  const sy = handle.includes("s") ? 1 : -1;
  const ax = sx > 0 ? left : right;
  const ay = sy > 0 ? top : bottom;
  const maxW = sx > 0 ? imgW - ax : ax;
  const maxH = sy > 0 ? imgH - ay : ay;
  const boundW = Math.min(maxW, maxH * targetRatio);
  const minW = Math.min(boundW, Math.max(minPx, minPx * targetRatio));

  const rawW = (right - left) + sx * pdx;
  const rawH = (bottom - top) + sy * pdy;
  const candidateW = Math.abs(pdx) / Math.max(0.01, targetRatio) >= Math.abs(pdy) ? rawW : rawH * targetRatio;
  const w = clamp(candidateW, minW, boundW);
  const h = w / targetRatio;
  const nextLeft = sx > 0 ? ax : ax - w;
  const nextTop = sy > 0 ? ay : ay - h;
  return { x: nextLeft / imgW, y: nextTop / imgH, width: w / imgW, height: h / imgH };
}

/** Pixel dimensions of a crop selection (capped to MAX_SIDE on the longest edge). */
export function outputPixelSize(imgW: number, imgH: number, crop: CropRect): { width: number; height: number } {
  const rawW = Math.max(1, Math.round(crop.width * imgW));
  const rawH = Math.max(1, Math.round(crop.height * imgH));
  const scale = Math.min(1, MAX_SIDE / Math.max(rawW, rawH));
  return {
    width: Math.max(1, Math.round(rawW * scale)),
    height: Math.max(1, Math.round(rawH * scale)),
  };
}

const canvasToBlob = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

/**
 * Renders the rotated and cropped selection onto an offscreen canvas and encodes
 * it as WebP (or JPEG fallback), capped at MAX_SIDE px on the longest side.
 */
export async function renderCroppedImage(
  source: HTMLImageElement,
  crop: CropRect,
  rotation: Rotation,
  baseName = "photo",
): Promise<File> {
  const natW = source.naturalWidth;
  const natH = source.naturalHeight;
  if (!natW || !natH) throw new Error("We couldn’t read that photo. Try another one.");

  const { width: rotW, height: rotH } = rotatedDimensions(natW, natH, rotation);

  // Step 1: draw rotated full image (if rotated) so crop coordinates map 1:1.
  let drawSource: CanvasImageSource = source;
  if (rotation !== 0) {
    const rotatedCanvas = document.createElement("canvas");
    rotatedCanvas.width = rotW;
    rotatedCanvas.height = rotH;
    const rctx = rotatedCanvas.getContext("2d");
    if (!rctx) throw new Error("We couldn’t prepare that photo.");
    rctx.translate(rotW / 2, rotH / 2);
    rctx.rotate((rotation * Math.PI) / 180);
    rctx.drawImage(source, -natW / 2, -natH / 2, natW, natH);
    drawSource = rotatedCanvas;
  }

  // Step 2: extract cropped rectangle and resize down to MAX_SIDE if larger.
  const sx = Math.round(clamp(crop.x, 0, 1) * rotW);
  const sy = Math.round(clamp(crop.y, 0, 1) * rotH);
  const sw = Math.max(1, Math.min(rotW - sx, Math.round(clamp(crop.width, 0.01, 1) * rotW)));
  const sh = Math.max(1, Math.min(rotH - sy, Math.round(clamp(crop.height, 0.01, 1) * rotH)));
  const out = outputPixelSize(rotW, rotH, { x: sx / rotW, y: sy / rotH, width: sw / rotW, height: sh / rotH });

  const outCanvas = document.createElement("canvas");
  outCanvas.width = out.width;
  outCanvas.height = out.height;
  const ctx = outCanvas.getContext("2d");
  if (!ctx) throw new Error("We couldn’t prepare that photo.");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(drawSource, sx, sy, sw, sh, 0, 0, out.width, out.height);

  let blob = await canvasToBlob(outCanvas, "image/webp", 0.85);
  if (!blob || blob.type !== "image/webp") blob = await canvasToBlob(outCanvas, "image/jpeg", 0.85);
  if (!blob) throw new Error("We couldn’t save the cropped photo. Try again.");

  const ext = blob.type === "image/webp" ? "webp" : "jpg";
  const cleanName = baseName.replace(/\.[^.]+$/, "") || "photo";
  return new File([blob], `${cleanName}.${ext}`, { type: blob.type });
}
