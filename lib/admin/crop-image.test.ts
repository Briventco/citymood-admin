import { describe, expect, it } from "vitest";
import { applyCropDrag, fitCropToAspect, moveCrop, outputPixelSize, rotatedDimensions } from "./crop-image";

describe("crop-image geometry", () => {
  it("fits a 16:9 crop centered inside a portrait photo", () => {
    const crop = fitCropToAspect(1000, 1500, 16 / 9);
    expect(crop.x).toBeCloseTo(0, 6);
    expect(crop.width).toBeCloseTo(1, 6);
    expect(crop.height).toBeCloseTo((1000 / 1500) / (16 / 9), 6);
    expect(crop.y).toBeCloseTo((1 - crop.height) / 2, 6);
  });

  it("fits a 3:2 crop centered inside a wide panorama", () => {
    const crop = fitCropToAspect(2400, 800, 3 / 2);
    expect(crop.y).toBeCloseTo(0, 6);
    expect(crop.height).toBeCloseTo(1, 6);
    expect(crop.width).toBeCloseTo(0.5, 6);
    expect(crop.x).toBeCloseTo(0.25, 6);
  });

  it("returns the full image for free aspect", () => {
    expect(fitCropToAspect(1200, 800, null)).toEqual({ x: 0, y: 0, width: 1, height: 1 });
  });

  it("moves a crop rectangle while clamping inside bounds", () => {
    const start = { x: 0.2, y: 0.2, width: 0.5, height: 0.4 };
    expect(moveCrop(start, 0.5, -0.5)).toEqual({ x: 0.5, y: 0, width: 0.5, height: 0.4 });
    expect(moveCrop(start, -0.5, 0.8)).toEqual({ x: 0, y: 0.6, width: 0.5, height: 0.4 });
  });

  it("preserves aspect ratio when dragging a corner handle", () => {
    const imgW = 1600;
    const imgH = 1200;
    const ratio = 16 / 9;
    const start = fitCropToAspect(imgW, imgH, ratio);
    const resized = applyCropDrag(start, "se", -0.25, -0.2, imgW, imgH, ratio);
    expect(resized.x).toBeCloseTo(start.x, 6);
    expect(resized.y).toBeCloseTo(start.y, 6);
    const actualRatio = (resized.width * imgW) / (resized.height * imgH);
    expect(actualRatio).toBeCloseTo(ratio, 4);
    expect(resized.x + resized.width).toBeLessThanOrEqual(1);
    expect(resized.y + resized.height).toBeLessThanOrEqual(1);
  });

  it("allows freeform resize independently per side", () => {
    const start = { x: 0.1, y: 0.1, width: 0.8, height: 0.8 };
    const resized = applyCropDrag(start, "nw", 0.1, 0.2, 1000, 1000, null);
    expect(resized.x).toBeCloseTo(0.2, 5);
    expect(resized.y).toBeCloseTo(0.3, 5);
    expect(resized.width).toBeCloseTo(0.7, 5);
    expect(resized.height).toBeCloseTo(0.6, 5);
  });

  it("swaps dimensions for 90 and 270 degree rotations", () => {
    expect(rotatedDimensions(1200, 800, 0)).toEqual({ width: 1200, height: 800 });
    expect(rotatedDimensions(1200, 800, 90)).toEqual({ width: 800, height: 1200 });
    expect(rotatedDimensions(1200, 800, 180)).toEqual({ width: 1200, height: 800 });
    expect(rotatedDimensions(1200, 800, 270)).toEqual({ width: 800, height: 1200 });
  });

  it("caps output size to MAX_SIDE while keeping smaller crops crisp", () => {
    expect(outputPixelSize(4000, 3000, { x: 0, y: 0, width: 1, height: 1 })).toEqual({ width: 2000, height: 1500 });
    expect(outputPixelSize(1200, 800, { x: 0.1, y: 0.1, width: 0.5, height: 0.5 })).toEqual({ width: 600, height: 400 });
  });
});
