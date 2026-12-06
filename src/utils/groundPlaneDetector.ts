export interface GroundPlaneEstimate {
  /** Whether a horizontal tabletop/ground surface is confidently locked */
  locked: boolean;
  /** Surface lock confidence 0..1 */
  confidence: number;
  /** Detected horizon / tabletop top edge as normalized Y (0.38..0.72) */
  horizonNormY: number;
  /** Recommended resting anchor Y on the detected surface (52..84%) */
  anchorYPercent: number;
  /** Valid vertical band [minYPercent, maxYPercent] belonging to the detected plane */
  surfaceMinYPercent: number;
  surfaceMaxYPercent: number;
  /** Estimated perspective pitch angle of the physical surface (degrees, 8..28) */
  surfacePitchDeg: number;
  /** Estimated subtle roll angle of the surface (degrees, -5..5) */
  surfaceRollDeg: number;
  /** Estimated room directional light azimuth (-42..42 deg) from upper-frame luminance */
  lightAngleDeg: number;
  /** Estimated light elevation angle (32..68 deg) */
  lightElevationDeg: number;
  /** Sampled physical surface RGB tint under the anchor point */
  surfaceRgb: [number, number, number];
  /** Average luminance of the detected tabletop (0..1) */
  surfaceLuminance: number;
  /** Dynamic ShadowMaterial opacity matched to surface brightness (0.26..0.58) */
  shadowOpacity: number;
  /** Source of the current ground plane estimate */
  source: 'camera' | 'photo' | 'studio';
}

export function createStudioGroundPlane(
  deskTheme: 'oak' | 'slate'
): GroundPlaneEstimate {
  const isOak = deskTheme === 'oak';
  return {
    locked: true,
    confidence: 0.98,
    horizonNormY: 0.54,
    anchorYPercent: 68,
    surfaceMinYPercent: 56,
    surfaceMaxYPercent: 86,
    surfacePitchDeg: 18,
    surfaceRollDeg: 0,
    lightAngleDeg: 18,
    lightElevationDeg: 52,
    surfaceRgb: isOak ? [204, 178, 146] : [30, 50, 68],
    surfaceLuminance: isOak ? 0.68 : 0.22,
    shadowOpacity: isOak ? 0.48 : 0.56,
    source: 'studio',
  };
}

let sharedScratchCanvas: HTMLCanvasElement | null = null;
let sharedScratchCtx: CanvasRenderingContext2D | null = null;

function getScratchContext(w: number, h: number): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null;
  if (!sharedScratchCanvas) {
    sharedScratchCanvas = document.createElement('canvas');
    sharedScratchCtx = sharedScratchCanvas.getContext('2d', {
      willReadFrequently: true,
    });
  }
  if (!sharedScratchCanvas || !sharedScratchCtx) return null;
  if (sharedScratchCanvas.width !== w || sharedScratchCanvas.height !== h) {
    sharedScratchCanvas.width = w;
    sharedScratchCanvas.height = h;
  }
  return sharedScratchCtx;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Real-time lightweight computer-vision ground-plane & ambient lighting detector.
 * Samples an active HTMLVideoElement or HTMLImageElement onto a 96x72 scratch canvas,
 * locates the strongest horizontal tabletop transition & flat low-variance landing band,
 * infers perspective pitch/roll and upper-hemisphere light direction, and samples
 * physical surface color/luminance under the bottle anchor for Shadow Catcher tinting.
 */
export function analyzeGroundPlaneFromMedia(
  source: HTMLVideoElement | HTMLImageElement,
  anchorXPercent: number,
  anchorYPercent: number,
  sourceKind: 'camera' | 'photo',
  devicePitchHintDeg?: number | null,
  deviceRollHintDeg?: number | null
): GroundPlaneEstimate | null {
  const srcW =
    source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
  const srcH =
    source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
  if (!srcW || !srcH) return null;

  const w = 96;
  const h = 72;
  const ctx = getScratchContext(w, h);
  if (!ctx) return null;

  try {
    ctx.drawImage(source, 0, 0, w, h);
  } catch {
    return null;
  }

  let data: Uint8ClampedArray;
  try {
    data = ctx.getImageData(0, 0, w, h).data;
  } catch {
    return null;
  }

  // Build grayscale luminance buffer
  const lum = new Float32Array(w * h);
  for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
    lum[p] = (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) / 255;
  }

  // 1. Scan rows y in [34%..74%] to find the dominant horizontal tabletop/horizon edge
  // and measure local smoothness (low horizontal variance = flat surface) below it.
  const yStart = Math.floor(h * 0.34);
  const yEnd = Math.floor(h * 0.74);
  let bestHorizonRow = Math.floor(h * 0.54);
  let bestScore = -1;
  let maxEdgeEnergy = 0.001;

  for (let y = yStart; y <= yEnd; y += 1) {
    let rowEdge = 0;
    let belowFlatness = 0;
    let belowCount = 0;
    for (let x = 6; x < w - 6; x += 2) {
      const above = lum[(y - 2) * w + x];
      const below = lum[(y + 2) * w + x];
      rowEdge += Math.abs(below - above);
    }
    rowEdge /= (w - 12) / 2;
    if (rowEdge > maxEdgeEnergy) maxEdgeEnergy = rowEdge;

    // Measure smoothness in a horizontal band just beneath candidate horizon
    const bandTop = Math.min(h - 3, y + 3);
    const bandBot = Math.min(h - 2, y + 14);
    for (let by = bandTop; by <= bandBot; by += 2) {
      for (let x = 10; x < w - 10; x += 3) {
        const diff = Math.abs(lum[by * w + x + 1] - lum[by * w + x - 1]);
        belowFlatness += 1 - Math.min(1, diff * 4.5);
        belowCount += 1;
      }
    }
    const smoothness = belowCount > 0 ? belowFlatness / belowCount : 0.5;
    // Slight preference for natural desk-height bands around 48%..64%
    const heightPrior = 1 - Math.abs(y / h - 0.55) * 0.65;
    const score = (rowEdge * 1.45 + smoothness * 0.55) * heightPrior;
    if (score > bestScore) {
      bestScore = score;
      bestHorizonRow = y;
    }
  }

  const horizonNormY = clamp(bestHorizonRow / h, 0.38, 0.72);
  const surfaceMinYPercent = Math.round(clamp(horizonNormY * 100 + 3, 44, 75));
  const surfaceMaxYPercent = 88;
  const recommendedAnchorY = Math.round(
    clamp(surfaceMinYPercent + (surfaceMaxYPercent - surfaceMinYPercent) * 0.42, 56, 82)
  );

  // 2. Estimate subtle horizon roll by comparing left-half vs right-half edge peak row
  let leftPeakY = bestHorizonRow;
  let rightPeakY = bestHorizonRow;
  let leftPeakVal = -1;
  let rightPeakVal = -1;
  const rollWindow = 6;
  for (
    let y = Math.max(2, bestHorizonRow - rollWindow);
    y <= Math.min(h - 3, bestHorizonRow + rollWindow);
    y += 1
  ) {
    let lSum = 0;
    let rSum = 0;
    for (let x = 8; x < w / 2 - 4; x += 2) {
      lSum += Math.abs(lum[(y + 2) * w + x] - lum[(y - 2) * w + x]);
    }
    for (let x = w / 2 + 4; x < w - 8; x += 2) {
      rSum += Math.abs(lum[(y + 2) * w + x] - lum[(y - 2) * w + x]);
    }
    if (lSum > leftPeakVal) {
      leftPeakVal = lSum;
      leftPeakY = y;
    }
    if (rSum > rightPeakVal) {
      rightPeakVal = rSum;
      rightPeakY = y;
    }
  }
  const visualRollDeg = clamp(((rightPeakY - leftPeakY) / w) * 65, -5, 5);
  const surfaceRollDeg =
    typeof deviceRollHintDeg === 'number' && Number.isFinite(deviceRollHintDeg)
      ? clamp(deviceRollHintDeg * 0.35 + visualRollDeg * 0.65, -6, 6)
      : visualRollDeg;

  // 3. Estimate camera pitch relative to the horizontal ground plane
  const visualPitchDeg = clamp(8 + (0.76 - horizonNormY) * 52, 10, 28);
  const surfacePitchDeg =
    typeof devicePitchHintDeg === 'number' && Number.isFinite(devicePitchHintDeg)
      ? clamp(devicePitchHintDeg * 0.45 + visualPitchDeg * 0.55, 8, 28)
      : visualPitchDeg;

  // 4. Infer directional room light angle from upper-hemisphere left vs right luminance
  let leftUpperLum = 0;
  let rightUpperLum = 0;
  let upperHalfCount = 0;
  const upperEndY = Math.max(10, Math.floor(h * horizonNormY));
  for (let y = 2; y < upperEndY; y += 2) {
    for (let x = 4; x < w / 2; x += 2) {
      leftUpperLum += lum[y * w + x];
      upperHalfCount += 1;
    }
    for (let x = w / 2; x < w - 4; x += 2) {
      rightUpperLum += lum[y * w + x];
    }
  }
  const avgLeft = upperHalfCount > 0 ? leftUpperLum / upperHalfCount : 0.5;
  const avgRight = upperHalfCount > 0 ? rightUpperLum / upperHalfCount : 0.5;
  // Positive lightAngleDeg means light comes from upper-right (casts shadow left)
  const lightDelta = avgRight - avgLeft;
  const lightAngleDeg = Math.round(clamp(lightDelta * 130, -40, 40));
  const avgUpperLum = (avgLeft + avgRight) * 0.5;
  const lightElevationDeg = Math.round(clamp(38 + avgUpperLum * 28, 34, 66));

  // 5. Sample actual physical surface RGB & luminance directly around the anchor point
  const ax = clamp(Math.round((anchorXPercent / 100) * (w - 1)), 4, w - 5);
  const ay = clamp(Math.round((anchorYPercent / 100) * (h - 1)), 4, h - 5);
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let lumSum = 0;
  let varSum = 0;
  let sampleCount = 0;

  for (let dy = -3; dy <= 3; dy += 1) {
    for (let dx = -5; dx <= 5; dx += 1) {
      const sx = clamp(ax + dx, 0, w - 1);
      const sy = clamp(ay + dy, 0, h - 1);
      const idx = (sy * w + sx) * 4;
      rSum += data[idx];
      gSum += data[idx + 1];
      bSum += data[idx + 2];
      lumSum += lum[sy * w + sx];
      sampleCount += 1;
    }
  }
  const surfaceLum = sampleCount > 0 ? lumSum / sampleCount : 0.5;
  for (let dy = -3; dy <= 3; dy += 1) {
    for (let dx = -5; dx <= 5; dx += 1) {
      const sx = clamp(ax + dx, 0, w - 1);
      const sy = clamp(ay + dy, 0, h - 1);
      const d = lum[sy * w + sx] - surfaceLum;
      varSum += d * d;
    }
  }
  const localStd = Math.sqrt(varSum / Math.max(1, sampleCount));
  const surfaceRgb: [number, number, number] = [
    Math.round(rSum / Math.max(1, sampleCount)),
    Math.round(gSum / Math.max(1, sampleCount)),
    Math.round(bSum / Math.max(1, sampleCount)),
  ];

  // Higher confidence when the anchor rests on a reasonably uniform tabletop below a clear edge
  const flatnessFactor = clamp(1 - localStd * 2.8, 0.35, 1);
  const edgeFactor = clamp(maxEdgeEnergy * 3.2, 0.35, 1);
  const confidence = clamp(0.42 + flatnessFactor * 0.36 + edgeFactor * 0.21, 0.45, 0.98);
  const locked = confidence >= 0.62;

  // Bright surfaces need slightly stronger, crisper shadows; very dark surfaces soften gently
  const shadowOpacity = clamp(0.32 + surfaceLum * 0.24, 0.28, 0.56);

  return {
    locked,
    confidence,
    horizonNormY,
    anchorYPercent: recommendedAnchorY,
    surfaceMinYPercent,
    surfaceMaxYPercent,
    surfacePitchDeg: Math.round(surfacePitchDeg * 10) / 10,
    surfaceRollDeg: Math.round(surfaceRollDeg * 10) / 10,
    lightAngleDeg,
    lightElevationDeg,
    surfaceRgb,
    surfaceLuminance: surfaceLum,
    shadowOpacity,
    source: sourceKind,
  };
}

export function smoothGroundPlaneEstimate(
  prev: GroundPlaneEstimate,
  next: GroundPlaneEstimate,
  alpha = 0.24
): GroundPlaneEstimate {
  if (prev.source !== next.source) return next;
  return {
    locked: next.locked,
    confidence: lerp(prev.confidence, next.confidence, alpha),
    horizonNormY: lerp(prev.horizonNormY, next.horizonNormY, alpha),
    anchorYPercent: Math.round(lerp(prev.anchorYPercent, next.anchorYPercent, alpha)),
    surfaceMinYPercent: Math.round(
      lerp(prev.surfaceMinYPercent, next.surfaceMinYPercent, alpha)
    ),
    surfaceMaxYPercent: next.surfaceMaxYPercent,
    surfacePitchDeg:
      Math.round(lerp(prev.surfacePitchDeg, next.surfacePitchDeg, alpha) * 10) / 10,
    surfaceRollDeg:
      Math.round(lerp(prev.surfaceRollDeg, next.surfaceRollDeg, alpha) * 10) / 10,
    lightAngleDeg: Math.round(lerp(prev.lightAngleDeg, next.lightAngleDeg, alpha)),
    lightElevationDeg: Math.round(
      lerp(prev.lightElevationDeg, next.lightElevationDeg, alpha)
    ),
    surfaceRgb: [
      Math.round(lerp(prev.surfaceRgb[0], next.surfaceRgb[0], alpha)),
      Math.round(lerp(prev.surfaceRgb[1], next.surfaceRgb[1], alpha)),
      Math.round(lerp(prev.surfaceRgb[2], next.surfaceRgb[2], alpha)),
    ],
    surfaceLuminance: lerp(prev.surfaceLuminance, next.surfaceLuminance, alpha),
    shadowOpacity: lerp(prev.shadowOpacity, next.shadowOpacity, alpha),
    source: next.source,
  };
}
