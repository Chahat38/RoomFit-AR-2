export type PitchStatus = 'unknown' | 'floor-angle' | 'too-high' | 'too-flat';

export interface TrackedFeatureDot {
  id: number;
  x: number;
  y: number;
  strength: number;
}

export interface PitchSample {
  /** Normalized tilt from flat-down (0 deg = straight down at floor, 90 deg = upright at wall, >90 = ceiling) */
  tiltDeg: number | null;
  status: PitchStatus;
}

export interface FloorFrameAnalysis {
  avgLuma: number;
  upperLuma: number;
  avgEdge: number;
  avgMotion: number;
  activeZones: number;
  dots: TrackedFeatureDot[];
  isTooDark: boolean;
  isLookingAtSkyOrLight: boolean;
}

const ANALYSIS_W = 64;
const ANALYSIS_H = 48;
const ROI_X = 6;
const ROI_Y = 24;
const ROI_W = 52;
const ROI_H = 21;

/**
 * Computes normalized camera tilt angle relative to the floor plane:
 *   0°  = phone flat face-up, rear camera pointing straight down at the floor
 *   45° = natural floor-scanning angle
 *   90° = phone vertical, rear camera pointing straight ahead at a wall / mid-air
 *  >90° = rear camera pointing upward toward ceiling / sky
 */
export function computeNormalizedTiltDeg(
  beta: number | null,
  gamma: number | null,
  acc: { x: number; y: number; z: number } | null
): number | null {
  const screenAngle =
    typeof window !== 'undefined'
      ? (window.screen?.orientation?.angle ??
          (window.innerWidth > window.innerHeight ? 90 : 0))
      : 0;

  // Prefer DeviceOrientation angles when available
  if (beta !== null && gamma !== null) {
    const normalizedAngle = ((screenAngle % 360) + 360) % 360;
    if (normalizedAngle === 90) {
      // Landscape-left: gamma goes -90 (upright) -> 0 (flat down)
      if (gamma > 10) return 90 + Math.min(90, gamma);
      return Math.abs(gamma);
    }
    if (normalizedAngle === 270) {
      // Landscape-right: gamma goes +90 (upright) -> 0 (flat down)
      if (gamma < -10) return 90 + Math.min(90, Math.abs(gamma));
      return Math.abs(gamma);
    }
    // Portrait: beta 0 = flat face-up (rear cam down), 90 = vertical, >90 or <0 = tilted backward/up
    if (beta < -5) return 95 + Math.min(85, Math.abs(beta));
    return Math.max(0, Math.min(180, beta));
  }

  // Fallback to accelerometer gravity vector (signed, so ceiling is rejected!)
  if (acc) {
    const mag = Math.hypot(acc.x, acc.y, acc.z);
    if (mag > 4) {
      // On standard W3C DeviceMotion, lying flat face-up gives z ~ +9.8 (iOS can invert sign; check orientation first)
      const gz = acc.z / mag;
      // acos(clamp(gz)) -> 0° flat face-up, 90° upright, 180° face-down
      const clamped = Math.max(-1, Math.min(1, gz));
      return (Math.acos(clamped) * 180) / Math.PI;
    }
  }

  return null;
}

/**
 * Classifies smoothed phone tilt angle with hysteresis so hand jitter never causes flicker.
 */
export function classifyFloorPitch(
  smoothedTiltDeg: number | null,
  isPlaced: boolean,
  prevStatus: PitchStatus
): PitchSample {
  if (smoothedTiltDeg === null) {
    return { tiltDeg: null, status: 'unknown' };
  }

  // Hysteresis margin avoids rapid oscillation right at the threshold edge
  const wasHigh = prevStatus === 'too-high';
  const maxFloorTilt = isPlaced
    ? wasHigh
      ? 79
      : 84
    : wasHigh
    ? 66
    : 72;
  const minFloorTilt = prevStatus === 'too-flat' ? 11 : 7;

  if (smoothedTiltDeg > maxFloorTilt) {
    return { tiltDeg: smoothedTiltDeg, status: 'too-high' };
  }
  if (smoothedTiltDeg < minFloorTilt) {
    return { tiltDeg: smoothedTiltDeg, status: 'too-flat' };
  }
  return { tiltDeg: smoothedTiltDeg, status: 'floor-angle' };
}

/**
 * Computes perspective rotateX angle for the floor reticle so it visually lies flat
 * against the floor plane based on the live phone tilt angle.
 */
export function getReticlePerspectiveAngle(tiltDeg: number | null): number {
  if (tiltDeg === null) return 60;
  // When tiltDeg = 10° (looking almost straight down), reticle is nearly circular (rotateX ~ 18°)
  // When tiltDeg = 70° (looking across the floor), reticle is steeply foreshortened (rotateX ~ 70°)
  return Math.max(18, Math.min(72, Math.round(tiltDeg * 0.92 + 8)));
}

/**
 * Lightweight, zero-allocation (reuses typed arrays) optical floor analyzer.
 * Computes both horizontal and vertical gradients (detects wood planks, tile grout, carpets)
 * and true frame-to-frame motion using a previous-frame grayscale buffer.
 */
export class OpticalFloorAnalyzer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private prevLuma: Uint8Array;
  private hasPrev = false;
  private zoneEdge = new Float32Array(6);
  private zoneCount = new Int32Array(6);

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = ANALYSIS_W;
    this.canvas.height = ANALYSIS_H;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.prevLuma = new Uint8Array(ROI_W * ROI_H);
  }

  reset(): void {
    this.hasPrev = false;
  }

  analyze(video: HTMLVideoElement, hasOrientationSensor: boolean): FloorFrameAnalysis | null {
    if (!this.ctx || video.readyState < 2 || video.videoWidth === 0) {
      return null;
    }

    this.ctx.drawImage(video, 0, 0, ANALYSIS_W, ANALYSIS_H);

    // 1. Sample upper strip (sky / ceiling / overhead lamp glare detection)
    const upperData = this.ctx.getImageData(6, 2, 52, 10).data;
    let upperSum = 0;
    const upperPixels = upperData.length >> 2;
    for (let i = 0; i < upperData.length; i += 4) {
      upperSum += (upperData[i] * 77 + upperData[i + 1] * 150 + upperData[i + 2] * 29) >> 8;
    }
    const upperLuma = upperSum / upperPixels;

    // 2. Sample lower floor ROI (3 cols x 2 rows = 6 spatial zones)
    const frame = this.ctx.getImageData(ROI_X, ROI_Y, ROI_W, ROI_H).data;
    this.zoneEdge.fill(0);
    this.zoneCount.fill(0);

    let totalLuma = 0;
    let totalMotion = 0;
    const pixelCount = ROI_W * ROI_H;

    for (let py = 0; py < ROI_H; py++) {
      const rowOffset = py * ROI_W;
      const zRow = py < ROI_H >> 1 ? 0 : 3;

      for (let px = 0; px < ROI_W; px++) {
        const idx = rowOffset + px;
        const rgba = idx << 2;
        const luma = (frame[rgba] * 77 + frame[rgba + 1] * 150 + frame[rgba + 2] * 29) >> 8;
        totalLuma += luma;

        // Horizontal + vertical edge energy (Sobel-lite catches both vertical & horizontal tile/plank lines)
        if (px > 0 && py > 0) {
          const leftRgba = rgba - 4;
          const upRgba = (idx - ROI_W) << 2;
          const leftLuma =
            (frame[leftRgba] * 77 + frame[leftRgba + 1] * 150 + frame[leftRgba + 2] * 29) >> 8;
          const upLuma =
            (frame[upRgba] * 77 + frame[upRgba + 1] * 150 + frame[upRgba + 2] * 29) >> 8;
          const grad = (Math.abs(luma - leftLuma) + Math.abs(luma - upLuma)) * 0.5;

          const zCol = px < 17 ? 0 : px < 35 ? 1 : 2;
          const z = zRow + zCol;
          this.zoneEdge[z] += grad;
          this.zoneCount[z] += 1;
        }

        // True frame-to-frame motion against PREVIOUS frame grayscale buffer
        if (this.hasPrev) {
          totalMotion += Math.abs(luma - this.prevLuma[idx]);
        }
        this.prevLuma[idx] = luma;
      }
    }

    const avgMotion = this.hasPrev ? totalMotion / pixelCount : 0;
    this.hasPrev = true;

    const avgLuma = totalLuma / pixelCount;
    const dots: TrackedFeatureDot[] = [];
    let activeZones = 0;
    let edgeSum = 0;

    for (let z = 0; z < 6; z++) {
      const e = this.zoneCount[z] > 0 ? this.zoneEdge[z] / this.zoneCount[z] : 0;
      edgeSum += e;
      if (e >= 0.45) {
        activeZones += 1;
        const col = z % 3;
        const row = z < 3 ? 0 : 1;
        dots.push({
          id: z,
          x: 24 + col * 26,
          y: 56 + row * 15,
          strength: Math.min(1, e / 5.5),
        });
      }
    }

    const avgEdge = edgeSum / 6;
    const isTooDark = avgLuma < 18;
    const isLookingAtSkyOrLight =
      !hasOrientationSensor && upperLuma > 222 && avgLuma < 115;

    return {
      avgLuma,
      upperLuma,
      avgEdge,
      avgMotion,
      activeZones,
      dots,
      isTooDark,
      isLookingAtSkyOrLight,
    };
  }
}

/**
 * Wraps an angle difference into [-180, 180] degrees to avoid 0/360 jump discontinuities.
 */
export function wrapAngleDeg(delta: number): number {
  let d = ((delta + 180) % 360 + 360) % 360 - 180;
  if (d < -180) d += 360;
  return d;
}

/**
 * Computes screen-space angular motion (yaw, pitch) from W3C DeviceOrientationEvent
 * adjusted for portrait/landscape orientation.
 * - Turning phone RIGHT decreases yaw (so a fixed world object shifts LEFT on screen).
 * - Tilting phone UP increases pitch (so a fixed floor spot shifts DOWN on screen).
 */
export function extractCameraYawPitch(
  alpha: number | null,
  beta: number | null,
  gamma: number | null
): { yaw: number | null; pitch: number | null } {
  if (beta === null && gamma === null && alpha === null) {
    return { yaw: null, pitch: null };
  }

  const screenAngle =
    typeof window !== 'undefined'
      ? (window.screen?.orientation?.angle ??
          (window.innerWidth > window.innerHeight ? 90 : 0))
      : 0;
  const normAngle = ((screenAngle % 360) + 360) % 360;

  let pitch: number | null = null;
  if (normAngle === 90 && gamma !== null) {
    pitch = gamma > 10 ? 90 + Math.min(90, gamma) : Math.abs(gamma);
  } else if (normAngle === 270 && gamma !== null) {
    pitch = gamma < -10 ? 90 + Math.min(90, Math.abs(gamma)) : Math.abs(gamma);
  } else if (beta !== null) {
    pitch = beta;
  }

  // Use compass alpha for horizontal yaw when available
  let yaw: number | null = alpha;
  if (yaw !== null && pitch !== null) {
    // When looking almost straight down, alpha stays well-defined; when passing vertical, clamp jitter
    if (normAngle === 90) yaw = (alpha! - 90 + 360) % 360;
    else if (normAngle === 270) yaw = (alpha! + 90) % 360;
  }

  return { yaw, pitch };
}

/**
 * Lightweight grayscale SAD (Sum of Absolute Differences) optical flow tracker.
 * Tracks how much the actual floor image shifts between consecutive video frames
 * so the placed furniture stays anchored to the floor even during lateral movement
 * or on devices without full gyroscope sensors.
 */
export class OpticalFloorTracker {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private prev: Uint8Array;
  private curr: Uint8Array;
  private hasPrev = false;
  private readonly w = 64;
  private readonly h = 48;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.w;
    this.canvas.height = this.h;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    this.prev = new Uint8Array(this.w * this.h);
    this.curr = new Uint8Array(this.w * this.h);
  }

  reset(): void {
    this.hasPrev = false;
  }

  /**
   * Returns estimated floor shift in viewport percentage units (dxPct, dyPct)
   * since the previous call, or null if confidence is low / frame unavailable.
   */
  estimateShiftPct(
    video: HTMLVideoElement,
    anchorXPct: number,
    anchorYPct: number
  ): { dxPct: number; dyPct: number } | null {
    if (!this.ctx || video.readyState < 2 || video.videoWidth === 0) return null;

    this.ctx.drawImage(video, 0, 0, this.w, this.h);
    const data = this.ctx.getImageData(0, 0, this.w, this.h).data;

    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      this.curr[p] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
    }

    if (!this.hasPrev) {
      this.prev.set(this.curr);
      this.hasPrev = true;
      return null;
    }

    // Center search patch near the placed floor anchor (clamped safely inside frame)
    const patchHalf = 8; // 17x17 patch
    const searchR = 4; // search +-4 px (up to ~6-8% shift per tick)
    const margin = patchHalf + searchR + 1;

    const cx = Math.max(margin, Math.min(this.w - 1 - margin, Math.round((anchorXPct / 100) * this.w)));
    const cy = Math.max(margin, Math.min(this.h - 1 - margin, Math.round((anchorYPct / 100) * this.h)));

    // Verify patch has enough texture contrast to avoid false drift on blank white floors
    let minV = 255;
    let maxV = 0;
    for (let py = -patchHalf; py <= patchHalf; py += 2) {
      const row = (cy + py) * this.w;
      for (let px = -patchHalf; px <= patchHalf; px += 2) {
        const v = this.prev[row + cx + px];
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }
    }

    if (maxV - minV < 14) {
      this.prev.set(this.curr);
      return null;
    }

    let bestDx = 0;
    let bestDy = 0;
    let bestSad = Infinity;
    let zeroSad = Infinity;

    for (let dy = -searchR; dy <= searchR; dy++) {
      for (let dx = -searchR; dx <= searchR; dx++) {
        let sad = 0;
        for (let py = -patchHalf; py <= patchHalf; py += 2) {
          const prevRow = (cy + py) * this.w;
          const currRow = (cy + py + dy) * this.w;
          for (let px = -patchHalf; px <= patchHalf; px += 2) {
            sad += Math.abs(this.prev[prevRow + cx + px] - this.curr[currRow + cx + px + dx]);
          }
        }
        if (dx === 0 && dy === 0) zeroSad = sad;
        if (sad < bestSad) {
          bestSad = sad;
          bestDx = dx;
          bestDy = dy;
        }
      }
    }

    this.prev.set(this.curr);

    // Require clear match improvement over zero-shift to reject sensor noise jitter
    if (bestSad > zeroSad * 0.86 || (bestDx === 0 && bestDy === 0)) {
      return { dxPct: 0, dyPct: 0 };
    }

    return {
      dxPct: (bestDx / this.w) * 100,
      dyPct: (bestDy / this.h) * 100,
    };
  }
}

/**
 * Triggers a light, non-intrusive haptic tick on Android browsers that support Vibration API.
 */
export function triggerHaptic(durationMs = 12): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(durationMs);
    }
  } catch {
    // Ignore silently when unsupported or blocked
  }
}
