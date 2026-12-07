"use client";

import { Crop, RotateCcw, RotateCw, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  ASPECT_PRESETS,
  applyCropDrag,
  fitCropToAspect,
  moveCrop,
  outputPixelSize,
  renderCroppedImage,
  rotatedDimensions,
  type AspectPresetId,
  type CropHandle,
  type CropRect,
  type Rotation,
} from "@/lib/admin/crop-image";
import { MAX_ORIGINAL_BYTES } from "@/lib/admin/resize-image";
import { Notice, button } from "./ui";

export type CropSource =
  | { kind: "file"; file: File }
  | { kind: "url"; url: string; name?: string };

export type CustomAspectPreset = { label: string; ratio: number };

type Props = {
  source: CropSource | null;
  title?: string;
  confirmLabel?: string;
  /** Shows a "Use full photo" button for new uploads when no cropping is needed. */
  onUseOriginal?: () => void;
  defaultAspect?: AspectPresetId;
  /** Optional custom aspect ratio (e.g. an ad slot like 970×90), selected by default when provided. */
  customPreset?: CustomAspectPreset;
  busy?: boolean;
  error?: string | null;
  onApply: (croppedFile: File) => void | Promise<void>;
  onCancel: () => void;
};

type DragState = {
  handle: CropHandle;
  startX: number;
  startY: number;
  startCrop: CropRect;
  boxW: number;
  boxH: number;
};

const HANDLES: { id: Exclude<CropHandle, "move">; label: string; className: string }[] = [
  { id: "nw", label: "Resize top-left corner", className: "-top-2 -left-2 cursor-nwse-resize size-4 border-2 border-cm-black bg-cm-lime" },
  { id: "ne", label: "Resize top-right corner", className: "-top-2 -right-2 cursor-nesw-resize size-4 border-2 border-cm-black bg-cm-lime" },
  { id: "sw", label: "Resize bottom-left corner", className: "-bottom-2 -left-2 cursor-nesw-resize size-4 border-2 border-cm-black bg-cm-lime" },
  { id: "se", label: "Resize bottom-right corner", className: "-bottom-2 -right-2 cursor-nwse-resize size-4 border-2 border-cm-black bg-cm-lime" },
  { id: "n", label: "Resize top edge", className: "-top-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize h-3 w-8 border border-cm-black bg-cm-white" },
  { id: "s", label: "Resize bottom edge", className: "-bottom-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize h-3 w-8 border border-cm-black bg-cm-white" },
  { id: "w", label: "Resize left edge", className: "top-1/2 -left-1.5 -translate-y-1/2 cursor-ew-resize h-8 w-3 border border-cm-black bg-cm-white" },
  { id: "e", label: "Resize right edge", className: "top-1/2 -right-1.5 -translate-y-1/2 cursor-ew-resize h-8 w-3 border border-cm-black bg-cm-white" },
];

function drawRotatedToCanvas(canvas: HTMLCanvasElement, img: HTMLImageElement, rotation: Rotation, maxSide: number) {
  const natW = img.naturalWidth;
  const natH = img.naturalHeight;
  const { width: rotW, height: rotH } = rotatedDimensions(natW, natH, rotation);
  const scale = Math.min(1, maxSide / Math.max(rotW, rotH));
  const w = Math.max(1, Math.round(rotW * scale));
  const h = Math.max(1, Math.round(rotH * scale));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, w, h);
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate((rotation * Math.PI) / 180);
  const drawW = rotation === 90 || rotation === 270 ? h : w;
  const drawH = rotation === 90 || rotation === 270 ? w : h;
  ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();
}

function CropEditorBody({
  source,
  title,
  confirmLabel,
  onUseOriginal,
  defaultAspect,
  customPreset,
  busy,
  error,
  onApply,
  onCancel,
}: Omit<Props, "source"> & { source: CropSource }) {
  const stageContainerRef = useRef<HTMLDivElement>(null);
  const stageCanvasRef = useRef<HTMLCanvasElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const stageBoxRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);

  const customRatio = customPreset?.ratio ?? null;
  const presets: readonly { id: AspectPresetId | "custom"; label: string; ratio: number | null }[] = customPreset
    ? [{ id: "custom", label: customPreset.label, ratio: customPreset.ratio }, ...ASPECT_PRESETS]
    : ASPECT_PRESETS;
  const initialPresetId: AspectPresetId | "custom" = customPreset ? "custom" : (defaultAspect ?? "16:9");

  const [stageBounds, setStageBounds] = useState<{ w: number; h: number }>({ w: 480, h: 360 });
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [aspectId, setAspectId] = useState<AspectPresetId | "custom">(initialPresetId);
  const [rotation, setRotation] = useState<Rotation>(0);
  const [crop, setCrop] = useState<CropRect>({ x: 0, y: 0, width: 1, height: 1 });
  const [rendering, setRendering] = useState(false);

  useEffect(() => {
    const el = stageContainerRef.current;
    if (!el) return;
    const measure = () => {
      const innerW = Math.max(200, el.clientWidth - 24);
      const maxH = Math.max(220, Math.min(440, Math.round(window.innerHeight * 0.52)));
      setStageBounds({ w: innerW, h: maxH });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const preset = presets.find((p) => p.id === aspectId) ?? presets[0];

  // Load the image into an HTMLImageElement via a local object URL so canvas export is never tainted by CORS.
  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;

    async function load() {
      try {
        let blob: Blob;
        if (source.kind === "file") {
          if (!source.file.type.startsWith("image/")) {
            throw new Error("Choose a photo (JPEG, PNG, WebP or HEIC).");
          }
          if (source.file.size > MAX_ORIGINAL_BYTES) {
            throw new Error("That photo is over 10 MB. Choose a smaller one.");
          }
          blob = source.file;
        } else {
          const response = await fetch(source.url, { mode: "cors", cache: "no-store" });
          if (!response.ok) throw new Error("We couldn’t load that photo for editing. Try again.");
          blob = await response.blob();
        }
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        const element = new Image();
        element.decoding = "async";
        await new Promise<void>((resolve, reject) => {
          element.onload = () => resolve();
          element.onerror = () => reject(new Error("This browser can’t read that photo. Try a JPEG or PNG."));
          element.src = objectUrl!;
        });
        if (cancelled) return;
        const initialRatio =
          customRatio ?? (ASPECT_PRESETS.find((p) => p.id === (defaultAspect ?? "16:9")) ?? ASPECT_PRESETS[0]).ratio;
        setImg(element);
        setCrop(fitCropToAspect(element.naturalWidth, element.naturalHeight, initialRatio));
        setLoadError(null);
      } catch (e) {
        if (cancelled) return;
        setLoadError(e instanceof Error ? e.message : "We couldn’t load that photo.");
      }
    }

    void load();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [source, defaultAspect, customRatio]);

  const dims = img ? rotatedDimensions(img.naturalWidth, img.naturalHeight, rotation) : null;
  const displayBox = dims
    ? (() => {
        const scale = Math.min(stageBounds.w / dims.width, stageBounds.h / dims.height);
        return {
          width: Math.max(80, Math.round(dims.width * scale)),
          height: Math.max(80, Math.round(dims.height * scale)),
        };
      })()
    : null;

  // Draw the rotated full image onto the main stage canvas.
  useEffect(() => {
    if (!img || !stageCanvasRef.current) return;
    drawRotatedToCanvas(stageCanvasRef.current, img, rotation, 1600);
  }, [img, rotation]);

  // Draw the live cropped preview onto the side preview canvas.
  useEffect(() => {
    if (!img || !stageCanvasRef.current || !previewCanvasRef.current) return;
    const src = stageCanvasRef.current;
    const dst = previewCanvasRef.current;
    const sx = crop.x * src.width;
    const sy = crop.y * src.height;
    const sw = Math.max(1, crop.width * src.width);
    const sh = Math.max(1, crop.height * src.height);
    const maxPreviewW = 480;
    const previewRatio = sw / sh;
    const pw = maxPreviewW;
    const ph = Math.max(1, Math.round(pw / previewRatio));
    if (dst.width !== pw || dst.height !== ph) {
      dst.width = pw;
      dst.height = ph;
    }
    const ctx = dst.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, pw, ph);
    ctx.drawImage(src, sx, sy, sw, sh, 0, 0, pw, ph);
  }, [img, rotation, crop]);

  function selectPreset(nextId: AspectPresetId | "custom") {
    setAspectId(nextId);
    if (!dims) return;
    const nextPreset = presets.find((p) => p.id === nextId) ?? presets[0];
    setCrop(fitCropToAspect(dims.width, dims.height, nextPreset.ratio));
  }

  function rotateBy(delta: 90 | -90) {
    const next = (((rotation + delta) % 360) + 360) % 360 as Rotation;
    setRotation(next);
    if (!img) return;
    const nextDims = rotatedDimensions(img.naturalWidth, img.naturalHeight, next);
    setCrop(fitCropToAspect(nextDims.width, nextDims.height, preset.ratio));
  }

  function resetCrop() {
    setRotation(0);
    if (!img) return;
    setCrop(fitCropToAspect(img.naturalWidth, img.naturalHeight, preset.ratio));
  }

  function startDrag(handle: CropHandle, e: React.PointerEvent<HTMLElement>) {
    if (!stageBoxRef.current || !dims) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = stageBoxRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    dragRef.current = {
      handle,
      startX: e.clientX,
      startY: e.clientY,
      startCrop: crop,
      boxW: rect.width,
      boxH: rect.height,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function onDragMove(e: React.PointerEvent<HTMLElement>) {
    const drag = dragRef.current;
    if (!drag || !dims) return;
    const dx = (e.clientX - drag.startX) / drag.boxW;
    const dy = (e.clientY - drag.startY) / drag.boxH;
    setCrop(applyCropDrag(drag.startCrop, drag.handle, dx, dy, dims.width, dims.height, preset.ratio));
  }

  function endDrag(e: React.PointerEvent<HTMLElement>) {
    if (!dragRef.current) return;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  }

  async function apply() {
    if (!img) return;
    setRendering(true);
    setLoadError(null);
    try {
      const name = source.kind === "file" ? source.file.name : source.name ?? "photo";
      const file = await renderCroppedImage(img, crop, rotation, name);
      await onApply(file);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "We couldn’t save the cropped photo. Try again.");
    } finally {
      setRendering(false);
    }
  }

  const outSize = dims ? outputPixelSize(dims.width, dims.height, crop) : null;
  const working = rendering || !!busy;
  const rightPct = Math.max(0, 100 - (crop.x + crop.width) * 100);
  const bottomPct = Math.max(0, 100 - (crop.y + crop.height) * 100);

  return (
    <div className="flex max-h-[calc(100vh-24px)] flex-col">
      <div className="flex items-center justify-between gap-3 border-b border-cm-rule px-5 py-3">
        <div className="flex items-center gap-2">
          <Crop aria-hidden="true" className="size-4" />
          <h2 id="image-crop-title" className="text-sm font-extrabold uppercase tracking-[0.1em]">
            {title ?? "Edit & crop photo"}
          </h2>
        </div>
        <button type="button" onClick={onCancel} disabled={working} aria-label="Close" className={button.icon}>
          <X aria-hidden="true" className="size-5" />
        </button>
      </div>

      <div className="overflow-y-auto px-5 py-4">
        {(loadError || error) && (
          <div className="mb-4">
            <Notice tone="error">{loadError ?? error}</Notice>
          </div>
        )}

        <div className="flex flex-wrap items-start gap-5">
          {/* Main interactive crop stage */}
          <div className="min-w-0 flex-[3_1_360px]">
            <div
              ref={stageContainerRef}
              className="flex min-h-[260px] items-center justify-center border border-cm-black bg-cm-black p-3 sm:min-h-[360px]"
            >
              {!img && !loadError ? (
                <p role="status" className="text-sm text-cm-meta-dark">
                  Loading photo…
                </p>
              ) : img && dims && displayBox ? (
                <div
                  ref={stageBoxRef}
                  className="relative shrink-0 select-none"
                  style={{ width: displayBox.width, height: displayBox.height }}
                >
                  <canvas
                    ref={stageCanvasRef}
                    className="block h-full w-full"
                    aria-label="Photo to crop"
                  />

                  {/* Darkened backdrop outside selection */}
                  <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 bg-cm-black/65" style={{ height: `${crop.y * 100}%` }} />
                  <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 bg-cm-black/65" style={{ height: `${bottomPct}%` }} />
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute left-0 bg-cm-black/65"
                    style={{ top: `${crop.y * 100}%`, height: `${crop.height * 100}%`, width: `${crop.x * 100}%` }}
                  />
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute right-0 bg-cm-black/65"
                    style={{ top: `${crop.y * 100}%`, height: `${crop.height * 100}%`, width: `${rightPct}%` }}
                  />

                  {/* Interactive selection box */}
                  <div
                    role="application"
                    tabIndex={0}
                    aria-label="Selected visible area. Drag to move, drag corners or edges to resize, or use arrow keys."
                    onPointerDown={(e) => startDrag("move", e)}
                    onPointerMove={onDragMove}
                    onPointerUp={endDrag}
                    onPointerCancel={endDrag}
                    onKeyDown={(e) => {
                      const step = e.shiftKey ? 0.08 : 0.02;
                      const delta: Record<string, [number, number]> = {
                        ArrowLeft: [-step, 0],
                        ArrowRight: [step, 0],
                        ArrowUp: [0, -step],
                        ArrowDown: [0, step],
                      };
                      const move = delta[e.key];
                      if (!move) return;
                      e.preventDefault();
                      setCrop((c) => moveCrop(c, move[0], move[1]));
                    }}
                    className="absolute cursor-move touch-none border-2 border-cm-lime"
                    style={{
                      left: `${crop.x * 100}%`,
                      top: `${crop.y * 100}%`,
                      width: `${crop.width * 100}%`,
                      height: `${crop.height * 100}%`,
                    }}
                  >
                    {/* Rule-of-thirds guides */}
                    <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-1/3 border-l border-cm-white/35" />
                    <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-2/3 border-l border-cm-white/35" />
                    <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-1/3 border-t border-cm-white/35" />
                    <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-2/3 border-t border-cm-white/35" />

                    {/* Resize handles */}
                    {HANDLES.map((h) => (
                      <button
                        key={h.id}
                        type="button"
                        tabIndex={-1}
                        aria-label={h.label}
                        onPointerDown={(e) => startDrag(h.id, e)}
                        onPointerMove={onDragMove}
                        onPointerUp={endDrag}
                        onPointerCancel={endDrag}
                        className={`absolute touch-none ${h.className}`}
                      />
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
            <p className="mt-2 text-[13px] text-cm-meta">
              Drag inside the lime box to move it, or pull any corner or edge to select the exact part shown on the live site.
            </p>
          </div>

          {/* Controls & Live Site Preview */}
          <div className="flex min-w-0 flex-[2_1_240px] flex-col gap-4">
            <div>
              <p className="mb-1.5 text-[12px] font-extrabold uppercase tracking-[0.1em]">Frame ratio</p>
              <div className="flex flex-wrap gap-1.5">
                {presets.map((p) => {
                  const active = p.id === aspectId;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => selectPreset(p.id)}
                      disabled={!img || working}
                      aria-pressed={active}
                      className={`min-h-9 border px-2.5 text-[13px] font-bold ${
                        active
                          ? "border-2 border-cm-black bg-cm-lime text-cm-black"
                          : "border-cm-rule bg-cm-white text-cm-black hover:border-cm-black"
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <p className="mb-1.5 text-[12px] font-extrabold uppercase tracking-[0.1em]">Rotate</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => rotateBy(-90)} disabled={!img || working} className={button.outline}>
                  <RotateCcw aria-hidden="true" className="size-4" />
                  Left
                </button>
                <button type="button" onClick={() => rotateBy(90)} disabled={!img || working} className={button.outline}>
                  <RotateCw aria-hidden="true" className="size-4" />
                  Right
                </button>
                <button type="button" onClick={resetCrop} disabled={!img || working} className={button.outline}>
                  Reset
                </button>
              </div>
            </div>

            <div className="border border-cm-rule bg-cm-paper p-3">
              <div className="mb-2 flex items-baseline justify-between gap-2">
                <p className="text-[12px] font-extrabold uppercase tracking-[0.1em]">Live site preview</p>
                {outSize && (
                  <span className="text-xs text-cm-meta">
                    {outSize.width} × {outSize.height} px
                  </span>
                )}
              </div>
              <div className="border border-cm-rule bg-cm-white p-2">
                <div className="flex items-center justify-center overflow-hidden bg-cm-paper">
                  <canvas
                    ref={previewCanvasRef}
                    className="block max-h-[190px] w-full object-contain"
                    aria-label="Preview of cropped image as seen on the live site"
                  />
                </div>
                <p className="mt-2 flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-[0.1em]">
                  <span aria-hidden="true" className="size-2.5 bg-cm-lime outline outline-1 outline-cm-black" />
                  Visible on live site
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2.5 border-t border-cm-rule bg-cm-paper px-5 py-3">
        <button type="button" onClick={apply} disabled={!img || working} className={button.primary}>
          {working ? "Saving photo…" : confirmLabel ?? "Apply crop"}
        </button>
        {onUseOriginal && (
          <button type="button" onClick={onUseOriginal} disabled={!img || working} className={button.secondary}>
            Use full photo
          </button>
        )}
        <button type="button" onClick={onCancel} disabled={working} className={`${button.outline} ml-auto`}>
          Cancel
        </button>
      </div>
    </div>
  );
}

export function ImageCropModal(props: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const open = props.source !== null;

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const key = props.source
    ? props.source.kind === "file"
      ? `file:${props.source.file.name}:${props.source.file.size}:${props.source.file.lastModified}`
      : `url:${props.source.url}`
    : "closed";

  return (
    <dialog
      ref={ref}
      aria-labelledby="image-crop-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!props.busy) props.onCancel();
      }}
      className="m-auto max-h-[calc(100vh-24px)] w-[min(960px,calc(100vw-24px))] border-2 border-cm-black bg-cm-white p-0 text-cm-black backdrop:bg-cm-black/70"
    >
      {props.source && <CropEditorBody key={key} {...props} source={props.source} />}
    </dialog>
  );
}
