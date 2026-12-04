import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  Camera,
  Check,
  Compass,
  Grid,
  HelpCircle,
  Loader2,
  Lock,
  Move,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Ruler,
  ScanLine,
  Sparkles,
  Trash2,
  View,
} from 'lucide-react';
import {
  formatDimensionsMeters,
  formatPrice,
  PRODUCTS,
  type Product,
} from '../data/products';
import type {
  ModelViewerElement,
  ModelViewerProgressEvent,
} from '../types/model-viewer';
import type { DeviceCapabilities } from '../utils/device';
import {
  classifyFloorPitch,
  computeDeviceToWorldBasis,
  computeNormalizedTiltDeg,
  getReticlePerspectiveAngle,
  OpticalFloorAnalyzer,
  OpticalFloorTracker,
  projectWorldRayToOffsetPct,
  triggerHaptic,
  type DeviceBasis,
  type PitchStatus,
  type TrackedFeatureDot,
  type Vec3,
} from '../utils/floorDetector';

interface LiveARCameraProps {
  initialProduct?: Product | null;
  capabilities: DeviceCapabilities;
  onOpenCatalog: () => void;
  onOpenProductDetail: (product: Product) => void;
  onOpenOnboarding: () => void;
}

type FloorStage = 'initializing' | 'scanning' | 'floor-detected' | 'placed';
type CameraState = 'requesting' | 'active' | 'denied' | 'unavailable';

interface TouchGestureState {
  mode: 'none' | 'drag' | 'pinch-rotate';
  startX: number;
  startY: number;
  startPosX: number;
  startPosY: number;
  startAngle: number;
  startDist: number;
  startRotation: number;
  startScale: number;
  moved: boolean;
}

export function LiveARCamera({
  initialProduct,
  capabilities,
  onOpenCatalog,
  onOpenProductDetail,
  onOpenOnboarding,
}: LiveARCameraProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const analyzerRef = useRef<OpticalFloorAnalyzer | null>(null);
  const trackerRef = useRef<OpticalFloorTracker | null>(null);
  const anchorWrapperRef = useRef<HTMLDivElement | null>(null);
  const modelViewerRef = useRef<ModelViewerElement | null>(null);
  const stageAreaRef = useRef<HTMLDivElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const [selectedProduct, setSelectedProduct] = useState<Product>(
    initialProduct ?? PRODUCTS[0]
  );
  const [cameraState, setCameraState] = useState<CameraState>('requesting');
  const [cameraError, setCameraError] = useState<string | null>(null);

  const [floorStage, setFloorStage] = useState<FloorStage>('initializing');
  const [scanProgress, setScanProgress] = useState<number>(0);
  const [scanHint, setScanHint] = useState<string>(
    'Point your camera at the floor and move slowly'
  );
  const [featureDots, setFeatureDots] = useState<TrackedFeatureDot[]>([]);
  const [needsMotionPermission, setNeedsMotionPermission] = useState<boolean>(false);
  const [floorVisibleWhilePlaced, setFloorVisibleWhilePlaced] = useState<boolean>(true);
  const [pitchStatus, setPitchStatus] = useState<PitchStatus>('unknown');
  const [reticleTiltDeg, setReticleTiltDeg] = useState<number>(60);
  const [offscreenDir, setOffscreenDir] = useState<'left' | 'right' | 'below' | 'above' | null>(null);

  const [reticlePoint, setReticlePoint] = useState<{ x: number; y: number }>({
    x: 50,
    y: 67,
  });

  // Single active placed furniture state
  const [placedPos, setPlacedPos] = useState<{ x: number; y: number }>({ x: 50, y: 67 });
  const placedPosRef = useRef<{ x: number; y: number }>({ x: 50, y: 67 });
  const [rotationDeg, setRotationDeg] = useState<number>(22);
  const rotationDegRef = useRef<number>(22);
  const [userScale, setUserScale] = useState<number>(1);
  const [dragMode, setDragMode] = useState<'move' | 'rotate'>('move');

  const [variants, setVariants] = useState<string[]>([]);
  const [selectedVariant, setSelectedVariant] = useState<string | null>(null);
  const [modelLoaded, setModelLoaded] = useState<boolean>(false);
  const [modelProgress, setModelProgress] = useState<number>(0);
  const [modelError, setModelError] = useState<boolean>(false);
  const [canActivateNativeAR, setCanActivateNativeAR] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Keep imperative refs synced for the 60fps world-lock loop
  useEffect(() => {
    placedPosRef.current = placedPos;
  }, [placedPos]);

  useEffect(() => {
    rotationDegRef.current = rotationDeg;
  }, [rotationDeg]);

  // Sync external initialProduct prop if changed via deep link
  useEffect(() => {
    if (initialProduct && initialProduct.id !== selectedProduct.id) {
      setSelectedProduct(initialProduct);
    }
  }, [initialProduct, selectedProduct.id]);

  // Sensor refs (updated at sensor rate without triggering React re-renders)
  const orientationRef = useRef<{
    alpha: number | null;
    beta: number | null;
    gamma: number | null;
  }>({
    alpha: null,
    beta: null,
    gamma: null,
  });
  const accRef = useRef<{ x: number; y: number; z: number } | null>(null);
  const smoothedTiltRef = useRef<number | null>(null);
  const prevPitchStatusRef = useRef<PitchStatus>('unknown');
  const outOfViewSinceRef = useRef<number | null>(null);

  // World-anchor snapshot captured at the exact moment user places or finishes dragging
  const cameraRequestIdRef = useRef<number>(0);
  const liveBasisRef = useRef<DeviceBasis | null>(null);
  const hasRelativeOrientationRef = useRef<boolean>(false);
  const lastOrientationTsRef = useRef<number>(0);
  const anchorRayRef = useRef<Vec3 | null>(null);
  const opticalOffsetRef = useRef<{ xPct: number; yPct: number }>({ xPct: 0, yPct: 0 });
  const currentWorldOffsetPctRef = useRef<{ xPct: number; yPct: number }>({ xPct: 0, yPct: 0 });
  const settledTargetPxRef = useRef<{ xPx: number; yPx: number }>({ xPx: 0, yPx: 0 });
  const smoothedRenderPxRef = useRef<{ xPx: number; yPx: number }>({ xPx: 0, yPx: 0 });

  const snapshotWorldAnchor = useCallback(() => {
    const basis = liveBasisRef.current;
    anchorRayRef.current = basis
      ? { x: basis.forward.x, y: basis.forward.y, z: basis.forward.z }
      : null;
    opticalOffsetRef.current = { xPct: 0, yPct: 0 };
    currentWorldOffsetPctRef.current = { xPct: 0, yPct: 0 };
    settledTargetPxRef.current = { xPx: 0, yPx: 0 };
    smoothedRenderPxRef.current = { xPx: 0, yPx: 0 };
    trackerRef.current?.reset();
    setOffscreenDir(null);
    if (anchorWrapperRef.current) {
      anchorWrapperRef.current.style.transform = 'translate3d(-50%, -74%, 0)';
    }
  }, []);

  const gestureRef = useRef<TouchGestureState>({
    mode: 'none',
    startX: 0,
    startY: 0,
    startPosX: 50,
    startPosY: 67,
    startAngle: 0,
    startDist: 1,
    startRotation: 22,
    startScale: 1,
    moved: false,
  });

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 2200);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const requestMotionPermission = useCallback(async (): Promise<boolean> => {
    let granted = true;
    try {
      const DeviceOrientationEvt = window.DeviceOrientationEvent as unknown as {
        requestPermission?: () => Promise<'granted' | 'denied'>;
      };
      if (typeof DeviceOrientationEvt?.requestPermission === 'function') {
        const res = await DeviceOrientationEvt.requestPermission();
        if (res !== 'granted') granted = false;
      }

      const DeviceMotionEvt = window.DeviceMotionEvent as unknown as {
        requestPermission?: () => Promise<'granted' | 'denied'>;
      };
      if (typeof DeviceMotionEvt?.requestPermission === 'function') {
        const res = await DeviceMotionEvt.requestPermission();
        if (res !== 'granted') granted = false;
      }
    } catch {
      granted = false;
    }
    setNeedsMotionPermission(!granted);
    return granted;
  }, []);

  const startBackCamera = useCallback(async () => {
    const reqId = ++cameraRequestIdRef.current;
    setCameraState('requesting');
    setCameraError(null);
    stopCamera();

    if (!capabilities.isSecureContext) {
      setCameraState('unavailable');
      setCameraError('HTTPS is required to open your back camera and detect the floor.');
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraState('unavailable');
      setCameraError(
        'Live camera access is unavailable in this browser. Open in Safari or Chrome on your phone, or browse the 3D catalog.'
      );
      return;
    }

    // Never block camera startup on iOS motion permission (requires an explicit user tap anyway)
    const DeviceOrientationEvt = window.DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (
      typeof DeviceOrientationEvt?.requestPermission === 'function' &&
      orientationRef.current.beta === null
    ) {
      setNeedsMotionPermission(true);
    }

    try {
      let stream: MediaStream;
      try {
        // Single fast constraint call using ideal:'environment' avoids 1-3s OverconstrainedError retries on phones
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 960, max: 1280 },
            height: { ideal: 540, max: 720 },
          },
          audio: false,
        });
      } catch (firstErr) {
        const name = firstErr instanceof DOMException ? firstErr.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          throw firstErr;
        }
        stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: false,
        });
      }

      // Discard stale stream if component unmounted or a newer request started
      if (reqId !== cameraRequestIdRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      streamRef.current = stream;
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        const playPromise = video.play().catch(() => undefined);
        // Reveal feed immediately once play resolves or after a brief cap so UI never hangs
        await Promise.race([
          playPromise,
          new Promise<void>((resolve) => window.setTimeout(resolve, 250)),
        ]);
      }

      if (reqId !== cameraRequestIdRef.current) return;

      analyzerRef.current?.reset();
      setCameraState('active');
      setFloorStage((prev) => (prev === 'placed' ? 'placed' : 'scanning'));
      setScanProgress((prev) => (prev === 100 ? 100 : 0));
      setFeatureDots([]);
    } catch (err) {
      if (reqId !== cameraRequestIdRef.current) return;
      const errorName = err instanceof DOMException ? err.name : '';
      if (errorName === 'NotAllowedError' || errorName === 'PermissionDeniedError') {
        setCameraState('denied');
        setCameraError(
          'Camera permission was denied. Allow back camera access so RoomFit AR can scan your floor.'
        );
      } else if (errorName === 'NotFoundError' || errorName === 'DevicesNotFoundError') {
        setCameraState('unavailable');
        setCameraError(
          'No camera was found on this device. You can still inspect every furniture model in 3D.'
        );
      } else {
        setCameraState('denied');
        setCameraError(
          'Tap "Retry Camera" to grant camera permission and start scanning your floor.'
        );
      }
    }
  }, [capabilities.isSecureContext, stopCamera]);

  // Launch back camera on mount & clean up on unmount
  useEffect(() => {
    startBackCamera();
    return () => {
      cameraRequestIdRef.current += 1;
      stopCamera();
    };
  }, [startBackCamera, stopCamera]);

  // Automatically restore camera stream when returning from background / iOS Quick Look / WebXR
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        const track = streamRef.current?.getVideoTracks()[0];
        if (!track || track.readyState === 'ended') {
          startBackCamera();
        } else if (videoRef.current?.paused) {
          videoRef.current.play().catch(() => undefined);
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [startBackCamera]);

  // Background idle pre-warming for lightweight local models so switching feels instant
  useEffect(() => {
    if (!modelLoaded) return;
    const timer = window.setTimeout(() => {
      const lightweight = PRODUCTS.filter(
        (p) =>
          p.id !== selectedProduct.id &&
          (p.glbUrl.includes('oak-dining-table') ||
            p.glbUrl.includes('walnut-platform-bed') ||
            p.glbUrl.includes('walnut-bookshelf'))
      );
      lightweight.forEach((p) => {
        fetch(p.glbUrl, { priority: 'low' } as RequestInit).catch(() => undefined);
      });
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [modelLoaded, selectedProduct.id]);

  // Device orientation & motion listeners — strictly SINGLE coordinate source
  // (never mix relative `deviceorientation` with north-referenced `deviceorientationabsolute`)
  useEffect(() => {
    const updateSmoothedTilt = () => {
      const raw = computeNormalizedTiltDeg(
        orientationRef.current.beta,
        orientationRef.current.gamma,
        accRef.current
      );
      if (raw === null) return;
      if (smoothedTiltRef.current === null) {
        smoothedTiltRef.current = raw;
      } else {
        smoothedTiltRef.current = smoothedTiltRef.current * 0.72 + raw * 0.28;
      }
    };

    const applyOrientation = (e: DeviceOrientationEvent) => {
      const hasAlpha = typeof e.alpha === 'number' && Number.isFinite(e.alpha);
      const hasBeta = typeof e.beta === 'number' && Number.isFinite(e.beta);
      const hasGamma = typeof e.gamma === 'number' && Number.isFinite(e.gamma);
      if (!hasAlpha && !hasBeta && !hasGamma) return;

      const nextAlpha = hasAlpha ? e.alpha! : orientationRef.current.alpha;
      const nextBeta = hasBeta ? e.beta! : orientationRef.current.beta;
      const nextGamma = hasGamma ? e.gamma! : orientationRef.current.gamma;

      orientationRef.current = {
        alpha: nextAlpha,
        beta: nextBeta,
        gamma: nextGamma,
      };

      if (nextAlpha !== null && nextBeta !== null && nextGamma !== null) {
        const nextBasis = computeDeviceToWorldBasis(nextAlpha, nextBeta, nextGamma);
        const now = performance.now();
        const prev = liveBasisRef.current;
        const dt = now - lastOrientationTsRef.current;

        // Spike rejection: ignore sudden indoor magnetometer glitches (> ~30 deg in < 90ms)
        if (prev && dt > 0 && dt < 90) {
          const dot =
            prev.forward.x * nextBasis.forward.x +
            prev.forward.y * nextBasis.forward.y +
            prev.forward.z * nextBasis.forward.z;
          if (dot < 0.86) {
            return;
          }
        }

        liveBasisRef.current = nextBasis;
        lastOrientationTsRef.current = now;
      }

      setNeedsMotionPermission(false);
      updateSmoothedTilt();
    };

    const handleRelativeOrientation = (e: DeviceOrientationEvent) => {
      if (typeof e.alpha === 'number' || typeof e.beta === 'number') {
        hasRelativeOrientationRef.current = true;
      }
      applyOrientation(e);
    };

    const handleAbsoluteOrientation = (e: DeviceOrientationEvent) => {
      // Ignore absolute stream whenever relative gyro stream is available to prevent ping-pong jumps
      if (hasRelativeOrientationRef.current) return;
      applyOrientation(e);
    };

    const handleMotion = (e: DeviceMotionEvent) => {
      const acc = e.accelerationIncludingGravity;
      if (
        acc &&
        typeof acc.x === 'number' &&
        typeof acc.y === 'number' &&
        typeof acc.z === 'number'
      ) {
        accRef.current = { x: acc.x, y: acc.y, z: acc.z };
        if (orientationRef.current.beta === null) {
          updateSmoothedTilt();
        }
      }
    };

    window.addEventListener('deviceorientation', handleRelativeOrientation, { passive: true });
    window.addEventListener(
      'deviceorientationabsolute' as keyof WindowEventMap,
      handleAbsoluteOrientation as EventListener,
      { passive: true }
    );
    window.addEventListener('devicemotion', handleMotion, { passive: true });

    return () => {
      window.removeEventListener('deviceorientation', handleRelativeOrientation);
      window.removeEventListener(
        'deviceorientationabsolute' as keyof WindowEventMap,
        handleAbsoluteOrientation as EventListener
      );
      window.removeEventListener('devicemotion', handleMotion);
    };
  }, []);

  // 60fps World-Locked Floor Anchor Loop using gimbal-lock-free SO(3) pinhole projection.
  // Optical flow runs ONLY as a fallback when no gyroscope is present (prevents double-counting/drift).
  useEffect(() => {
    if (cameraState !== 'active' || floorStage !== 'placed') {
      setOffscreenDir(null);
      return;
    }

    if (!trackerRef.current) {
      trackerRef.current = new OpticalFloorTracker();
    }
    trackerRef.current.reset();

    let rafId = 0;
    let lastFlowTs = 0;
    let lastDir: 'left' | 'right' | 'below' | 'above' | null = null;

    const tick = (now: number) => {
      const stage = stageAreaRef.current;
      const wrapper = anchorWrapperRef.current;
      const video = videoRef.current;

      if (stage && wrapper) {
        const isDraggingMove =
          gestureRef.current.mode === 'drag' && dragMode === 'move';

        const basis = liveBasisRef.current;

        // If sensor started reporting slightly after placement, lazily initialize anchor once
        if (anchorRayRef.current === null && basis !== null) {
          anchorRayRef.current = {
            x: basis.forward.x,
            y: basis.forward.y,
            z: basis.forward.z,
          };
        }

        const hasGyro = anchorRayRef.current !== null && basis !== null;
        const isLandscape = stage.clientWidth > stage.clientHeight;
        // Conservative rear-camera effective FOV prevents overshoot when panning
        const hFovDeg = isLandscape ? 68 : 58;
        const vFovDeg = isLandscape ? 46 : 72;

        let totalOffsetXPct = 0;
        let totalOffsetYPct = 0;
        let inFront = true;

        if (!isDraggingMove) {
          if (hasGyro) {
            const proj = projectWorldRayToOffsetPct(
              anchorRayRef.current!,
              basis!,
              hFovDeg,
              vFovDeg
            );
            totalOffsetXPct = proj.dxPct;
            totalOffsetYPct = proj.dyPct;
            inFront = proj.inFront;
          } else if (video && now - lastFlowTs >= 85) {
            // Non-gyro fallback only (e.g., laptop webcam or denied iOS motion sensor)
            lastFlowTs = now;
            const estX = placedPosRef.current.x + opticalOffsetRef.current.xPct;
            const estY = placedPosRef.current.y + opticalOffsetRef.current.yPct;

            if (estX > 12 && estX < 88 && estY > 28 && estY < 90) {
              const shift = trackerRef.current?.estimateShiftPct(video, estX, estY);
              if (shift && (shift.dxPct !== 0 || shift.dyPct !== 0)) {
                opticalOffsetRef.current.xPct = Math.max(
                  -45,
                  Math.min(45, opticalOffsetRef.current.xPct + shift.dxPct * 0.75)
                );
                opticalOffsetRef.current.yPct = Math.max(
                  -35,
                  Math.min(35, opticalOffsetRef.current.yPct + shift.dyPct * 0.75)
                );
              }
            } else {
              trackerRef.current?.reset();
            }
            totalOffsetXPct = opticalOffsetRef.current.xPct;
            totalOffsetYPct = opticalOffsetRef.current.yPct;
          } else if (!hasGyro) {
            totalOffsetXPct = opticalOffsetRef.current.xPct;
            totalOffsetYPct = opticalOffsetRef.current.yPct;
          }
        }

        currentWorldOffsetPctRef.current = {
          xPct: totalOffsetXPct,
          yPct: totalOffsetYPct,
        };

        const rawTargetXPx = (totalOffsetXPct / 100) * stage.clientWidth;
        const rawTargetYPx = (totalOffsetYPct / 100) * stage.clientHeight;

        if (isDraggingMove) {
          settledTargetPxRef.current.xPx = 0;
          settledTargetPxRef.current.yPx = 0;
          smoothedRenderPxRef.current.xPx = 0;
          smoothedRenderPxRef.current.yPx = 0;
        } else {
          // Hysteresis deadzone: completely eliminates hand tremor when holding phone still
          const deadzonePx = 4.0;
          const distFromSettled = Math.hypot(
            rawTargetXPx - settledTargetPxRef.current.xPx,
            rawTargetYPx - settledTargetPxRef.current.yPx
          );
          if (distFromSettled > deadzonePx) {
            // Pull settled target smoothly beyond the deadzone edge (no sudden jump)
            const ratio = (distFromSettled - deadzonePx) / distFromSettled;
            settledTargetPxRef.current.xPx +=
              (rawTargetXPx - settledTargetPxRef.current.xPx) * ratio;
            settledTargetPxRef.current.yPx +=
              (rawTargetYPx - settledTargetPxRef.current.yPx) * ratio;
          }

          const errPx = Math.hypot(
            settledTargetPxRef.current.xPx - smoothedRenderPxRef.current.xPx,
            settledTargetPxRef.current.yPx - smoothedRenderPxRef.current.yPx
          );
          // Velocity-adaptive low-pass filter: rock-steady when still, responsive when panning
          const alpha = errPx > 28 ? 0.36 : errPx > 10 ? 0.24 : 0.14;
          smoothedRenderPxRef.current.xPx +=
            (settledTargetPxRef.current.xPx - smoothedRenderPxRef.current.xPx) * alpha;
          smoothedRenderPxRef.current.yPx +=
            (settledTargetPxRef.current.yPx - smoothedRenderPxRef.current.yPx) * alpha;
        }

        wrapper.style.transform = `translate3d(calc(-50% + ${smoothedRenderPxRef.current.xPx.toFixed(
          1
        )}px), calc(-74% + ${smoothedRenderPxRef.current.yPx.toFixed(1)}px), 0)`;

        // Show directional helper if user turns away from the locked floor spot
        const screenX = placedPosRef.current.x + totalOffsetXPct;
        const screenY = placedPosRef.current.y + totalOffsetYPct;
        let nextDir: 'left' | 'right' | 'below' | 'above' | null = null;
        if (!inFront || screenX < -12) nextDir = totalOffsetXPct >= 0 ? 'right' : 'left';
        else if (screenX > 112) nextDir = 'right';
        else if (screenY > 118) nextDir = 'below';
        else if (screenY < 8) nextDir = 'above';

        if (nextDir !== lastDir) {
          lastDir = nextDir;
          setOffscreenDir(nextDir);
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [cameraState, floorStage, dragMode]);

  // Core Floor Plane Detection & Verification Loop
  useEffect(() => {
    if (cameraState !== 'active' || floorStage === 'initializing') {
      return;
    }

    if (!analyzerRef.current) {
      analyzerRef.current = new OpticalFloorAnalyzer();
    }
    const analyzer = analyzerRef.current;

    let progress = floorStage === 'floor-detected' || floorStage === 'placed' ? 100 : 0;
    let steadyTicks = 0;
    let lastShownProgress = progress;
    let lastShownHint = '';
    let lastReticleAngle = 60;

    const pushProgress = (next: number) => {
      const rounded = Math.round(next);
      if (rounded !== lastShownProgress) {
        lastShownProgress = rounded;
        setScanProgress(rounded);
      }
    };

    const pushHint = (next: string) => {
      if (next !== lastShownHint) {
        lastShownHint = next;
        setScanHint(next);
      }
    };

    const interval = window.setInterval(() => {
      const isPlaced = floorStage === 'placed';
      const pitch = classifyFloorPitch(
        smoothedTiltRef.current,
        isPlaced,
        prevPitchStatusRef.current
      );

      if (pitch.status !== prevPitchStatusRef.current) {
        prevPitchStatusRef.current = pitch.status;
        setPitchStatus(pitch.status);
      }

      // Smoothly update perspective angle of the floor reticle to match phone tilt
      if (!isPlaced && pitch.tiltDeg !== null) {
        const angle = getReticlePerspectiveAngle(pitch.tiltDeg);
        if (Math.abs(angle - lastReticleAngle) >= 2) {
          lastReticleAngle = angle;
          setReticleTiltDeg(angle);
        }
      }

      // Post-placement mid-air watchdog with 480ms grace period to avoid flicker
      if (isPlaced) {
        if (pitch.status === 'too-high') {
          const now = performance.now();
          if (outOfViewSinceRef.current === null) {
            outOfViewSinceRef.current = now;
          } else if (now - outOfViewSinceRef.current >= 480) {
            setFloorVisibleWhilePlaced(false);
          }
        } else {
          outOfViewSinceRef.current = null;
          setFloorVisibleWhilePlaced(true);
        }
        return;
      }

      if (needsMotionPermission) {
        progress = 0;
        steadyTicks = 0;
        pushProgress(0);
        pushHint('Tap "Enable Floor Sensor" to lock onto the floor');
        return;
      }

      // Strictly reject mid-air, wall, or ceiling angles
      if (pitch.status === 'too-high') {
        progress = Math.max(0, progress - 45);
        steadyTicks = 0;
        pushProgress(progress);
        setFeatureDots([]);
        pushHint('Tilt your phone down toward the floor');
        if (floorStage === 'floor-detected') {
          setFloorStage('scanning');
        }
        return;
      }

      if (pitch.status === 'too-flat') {
        progress = Math.max(0, progress - 24);
        steadyTicks = 0;
        pushProgress(progress);
        pushHint('Angle phone slightly forward across the floor');
        if (floorStage === 'floor-detected') {
          setFloorStage('scanning');
        }
        return;
      }

      const video = videoRef.current;
      if (!video) return;

      const hasSensor = pitch.status !== 'unknown';
      const analysis = analyzer.analyze(video, hasSensor);
      if (!analysis) return;

      if (analysis.isTooDark) {
        progress = 0;
        steadyTicks = 0;
        pushProgress(0);
        setFeatureDots([]);
        pushHint('Too dark — aim at a brighter area of the floor');
        if (floorStage === 'floor-detected') setFloorStage('scanning');
        return;
      }

      if (analysis.isLookingAtSkyOrLight) {
        progress = 0;
        steadyTicks = 0;
        pushProgress(0);
        setFeatureDots([]);
        pushHint('Point camera down at the floor (not lights or sky)');
        if (floorStage === 'floor-detected') setFloorStage('scanning');
        return;
      }

      setFeatureDots(analysis.dots);

      // Already locked onto floor: hold lock reliably unless camera goes blank/dark/tilted up
      if (floorStage === 'floor-detected') {
        if (!hasSensor && analysis.activeZones < 1 && analysis.avgEdge < 0.3) {
          progress = 50;
          pushProgress(50);
          setFloorStage('scanning');
          pushHint('Point your camera at the floor and move slowly');
        } else {
          pushHint('Floor detected, tap to place');
        }
        return;
      }

      // If camera is shaking violently, ask for a slower sweep
      if (analysis.avgMotion > 36) {
        progress = Math.max(0, progress - 6);
        pushProgress(progress);
        pushHint('Move your phone a little more slowly');
        return;
      }

      // When tilt sensor confirms downward floor angle, even smooth marble/vinyl floors pass!
      const surfaceValid =
        analysis.activeZones >= 2 ||
        analysis.avgEdge >= 0.42 ||
        (hasSensor && pitch.status === 'floor-angle' && analysis.avgLuma >= 28);

      if (!surfaceValid) {
        steadyTicks = 0;
        progress = Math.max(0, progress - 8);
        pushProgress(progress);
        pushHint('Point your camera at the floor and move slowly');
        return;
      }

      steadyTicks += 1;
      const hasGentleSweep = analysis.avgMotion >= 0.2 && analysis.avgMotion <= 18;
      const gain =
        hasSensor && hasGentleSweep
          ? 34
          : hasGentleSweep || analysis.activeZones >= 4
          ? 28
          : 20;

      progress = Math.min(100, progress + gain);
      pushProgress(progress);
      pushHint(
        progress < 72
          ? 'Point your camera at the floor and move slowly'
          : 'Locking onto floor...'
      );

      if (progress >= 100 && steadyTicks >= 2) {
        triggerHaptic(18);
        setFloorStage('floor-detected');
        pushHint('Floor detected, tap to place');
      }
    }, 105);

    return () => window.clearInterval(interval);
  }, [cameraState, floorStage, needsMotionPermission]);

  // Wire <model-viewer> progress, load, error, and instant cache hits
  useEffect(() => {
    const el = modelViewerRef.current;
    if (!el) return;

    setModelLoaded(false);
    setModelProgress(0);
    setModelError(false);
    setVariants([]);
    setSelectedVariant(null);

    const onProgress = (evt: Event) => {
      const e = evt as ModelViewerProgressEvent;
      setModelProgress(Math.round((e.detail?.totalProgress ?? 0) * 100));
    };

    const onLoad = () => {
      setModelProgress(100);
      setModelLoaded(true);
      setModelError(false);
      setCanActivateNativeAR(Boolean(el.canActivateAR));
      const list = el.availableVariants || [];
      setVariants(list);
      if (list.length > 0) {
        const initial = el.variantName ?? list[0];
        el.variantName = initial;
        setSelectedVariant(initial);
      }
      el.updateFraming();
    };

    const onError = () => {
      setModelError(true);
    };

    el.addEventListener('progress', onProgress);
    el.addEventListener('load', onLoad);
    el.addEventListener('error', onError);

    if (el.loaded) {
      onLoad();
    }

    return () => {
      el.removeEventListener('progress', onProgress);
      el.removeEventListener('load', onLoad);
      el.removeEventListener('error', onError);
    };
  }, [selectedProduct.id, cameraState]);

  // Reframe right when model becomes visible on the floor
  useEffect(() => {
    if (floorStage === 'placed' && modelViewerRef.current) {
      const el = modelViewerRef.current;
      const raf = requestAnimationFrame(() => el.updateFraming());
      return () => cancelAnimationFrame(raf);
    }
  }, [floorStage, selectedProduct.id]);

  // Strict tap-to-place: only allowed when floor is detected, camera tilted down, and tap in lower floor zone
  const handleStageTap = async (clientX: number, clientY: number) => {
    if (cameraState !== 'active') return;
    if (gestureRef.current.moved) {
      gestureRef.current.moved = false;
      return;
    }

    if (needsMotionPermission) {
      await requestMotionPermission();
      return;
    }

    if (floorStage !== 'floor-detected') {
      if (floorStage === 'scanning') {
        showToast(scanHint);
      }
      return;
    }

    const pitch = classifyFloorPitch(
      smoothedTiltRef.current,
      false,
      prevPitchStatusRef.current
    );
    if (pitch.status === 'too-high' || pitch.status === 'too-flat') {
      setFloorStage('scanning');
      setScanProgress(0);
      showToast('Tilt your phone down at the floor first');
      return;
    }

    const rect = stageAreaRef.current?.getBoundingClientRect();
    if (!rect) return;

    const xPct = ((clientX - rect.left) / rect.width) * 100;
    const yPct = ((clientY - rect.top) / rect.height) * 100;

    if (yPct < 45) {
      showToast('Tap on the floor below — cannot place in mid-air');
      return;
    }

    const clampedX = Math.min(82, Math.max(18, xPct));
    const clampedY = Math.min(82, Math.max(48, yPct));

    triggerHaptic(15);
    outOfViewSinceRef.current = null;
    setReticlePoint({ x: clampedX, y: clampedY });
    setPlacedPos({ x: clampedX, y: clampedY });
    placedPosRef.current = { x: clampedX, y: clampedY };
    setUserScale(1);
    setRotationDeg(22);
    rotationDegRef.current = 22;
    setFloorVisibleWhilePlaced(true);
    snapshotWorldAnchor();
    setFloorStage('placed');
    showToast('Locked to floor spot');
  };

  // Smooth multi-touch gestures: 1-finger move/rotate, 2-finger twist + pinch scale
  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (floorStage !== 'placed' || !floorVisibleWhilePlaced) return;

    if (e.touches.length === 1) {
      const t = e.touches[0];
      // Start dragging from where the anchored object currently appears on screen
      const visualX = Math.min(
        86,
        Math.max(14, placedPosRef.current.x + currentWorldOffsetPctRef.current.xPct)
      );
      const visualY = Math.min(
        84,
        Math.max(46, placedPosRef.current.y + currentWorldOffsetPctRef.current.yPct)
      );
      gestureRef.current = {
        ...gestureRef.current,
        mode: 'drag',
        startX: t.clientX,
        startY: t.clientY,
        startPosX: dragMode === 'move' ? visualX : placedPosRef.current.x,
        startPosY: dragMode === 'move' ? visualY : placedPosRef.current.y,
        startRotation: rotationDegRef.current,
        moved: false,
      };
    } else if (e.touches.length >= 2) {
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dx = t1.clientX - t0.clientX;
      const dy = t1.clientY - t0.clientY;
      gestureRef.current = {
        ...gestureRef.current,
        mode: 'pinch-rotate',
        startAngle: (Math.atan2(dy, dx) * 180) / Math.PI,
        startDist: Math.max(1, Math.hypot(dx, dy)),
        startRotation: rotationDeg,
        startScale: userScale,
        moved: true,
      };
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (floorStage !== 'placed' || !floorVisibleWhilePlaced) return;
    const rect = stageAreaRef.current?.getBoundingClientRect();
    if (!rect) return;

    if (e.touches.length === 1 && gestureRef.current.mode === 'drag') {
      const t = e.touches[0];
      const dx = t.clientX - gestureRef.current.startX;
      const dy = t.clientY - gestureRef.current.startY;
      if (Math.hypot(dx, dy) > 4) gestureRef.current.moved = true;

      if (dragMode === 'rotate') {
        setRotationDeg(gestureRef.current.startRotation + dx * 0.6);
      } else {
        const nextX = Math.min(
          86,
          Math.max(14, gestureRef.current.startPosX + (dx / rect.width) * 100)
        );
        const nextY = Math.min(
          84,
          Math.max(46, gestureRef.current.startPosY + (dy / rect.height) * 100)
        );
        setPlacedPos({ x: nextX, y: nextY });
      }
    } else if (e.touches.length >= 2 && gestureRef.current.mode === 'pinch-rotate') {
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dx = t1.clientX - t0.clientX;
      const dy = t1.clientY - t0.clientY;
      const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
      const dist = Math.max(1, Math.hypot(dx, dy));

      const angleDelta = angle - gestureRef.current.startAngle;
      const scaleRatio = dist / gestureRef.current.startDist;

      setRotationDeg(gestureRef.current.startRotation - angleDelta * 1.15);
      setUserScale(
        Math.min(2.0, Math.max(0.5, gestureRef.current.startScale * scaleRatio))
      );
    }
  };

  const handleTouchEnd = () => {
    if (gestureRef.current.mode === 'drag' && dragMode === 'move' && gestureRef.current.moved) {
      snapshotWorldAnchor();
    }
    gestureRef.current.mode = 'none';
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (floorStage !== 'placed' || !floorVisibleWhilePlaced) return;
    const visualX = Math.min(
      86,
      Math.max(14, placedPosRef.current.x + currentWorldOffsetPctRef.current.xPct)
    );
    const visualY = Math.min(
      84,
      Math.max(46, placedPosRef.current.y + currentWorldOffsetPctRef.current.yPct)
    );
    gestureRef.current = {
      ...gestureRef.current,
      mode: 'drag',
      startX: e.clientX,
      startY: e.clientY,
      startPosX: dragMode === 'move' ? visualX : placedPosRef.current.x,
      startPosY: dragMode === 'move' ? visualY : placedPosRef.current.y,
      startRotation: rotationDegRef.current,
      moved: false,
    };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (
      floorStage !== 'placed' ||
      !floorVisibleWhilePlaced ||
      gestureRef.current.mode !== 'drag'
    ) {
      return;
    }
    const rect = stageAreaRef.current?.getBoundingClientRect();
    if (!rect) return;
    const dx = e.clientX - gestureRef.current.startX;
    const dy = e.clientY - gestureRef.current.startY;
    if (Math.hypot(dx, dy) > 4) gestureRef.current.moved = true;

    if (dragMode === 'rotate') {
      setRotationDeg(gestureRef.current.startRotation + dx * 0.6);
    } else {
      const nextX = Math.min(
        86,
        Math.max(14, gestureRef.current.startPosX + (dx / rect.width) * 100)
      );
      const nextY = Math.min(
        84,
        Math.max(46, gestureRef.current.startPosY + (dy / rect.height) * 100)
      );
      setPlacedPos({ x: nextX, y: nextY });
    }
  };

  const handleMouseUp = () => {
    if (gestureRef.current.mode === 'drag' && dragMode === 'move' && gestureRef.current.moved) {
      snapshotWorldAnchor();
    }
    gestureRef.current.mode = 'none';
  };

  const handleBringHere = () => {
    triggerHaptic(12);
    setPlacedPos({ x: 50, y: 67 });
    placedPosRef.current = { x: 50, y: 67 };
    setFloorVisibleWhilePlaced(true);
    outOfViewSinceRef.current = null;
    snapshotWorldAnchor();
    showToast('Re-anchored to center floor');
  };

  const handleResetRealSize = () => {
    triggerHaptic(10);
    setUserScale(1);
    showToast('Reset to real 1:1 size');
  };

  const handleRescanFloor = () => {
    triggerHaptic(10);
    setFloorStage('scanning');
    setScanProgress(0);
    setFloorVisibleWhilePlaced(true);
    outOfViewSinceRef.current = null;
    setOffscreenDir(null);
    setScanHint('Point your camera at the floor and move slowly');
    analyzerRef.current?.reset();
    trackerRef.current?.reset();
  };

  const handleRemovePlacedProduct = () => {
    triggerHaptic(10);
    setFloorStage('floor-detected');
    setFloorVisibleWhilePlaced(true);
    outOfViewSinceRef.current = null;
    setOffscreenDir(null);
    setUserScale(1);
    setRotationDeg(22);
    showToast('Removed — tap floor to place another');
  };

  // Strictly one product active at a time; keeps the SAME locked floor spot when switching
  const handleSelectProductInAR = (item: Product) => {
    if (item.id === selectedProduct.id) return;
    triggerHaptic(10);
    setSelectedProduct(item);
    setUserScale(1);
    setRotationDeg(22);
    if (floorStage === 'placed') {
      showToast(`Trying ${item.category} on same spot`);
    }
  };

  const handleVariantChange = (variant: string) => {
    triggerHaptic(8);
    setSelectedVariant(variant);
    if (modelViewerRef.current) {
      modelViewerRef.current.variantName = variant;
    }
  };

  const handleTakeScreenshot = async () => {
    const video = videoRef.current;
    const stage = stageAreaRef.current;
    const viewer = modelViewerRef.current;
    if (!stage) return;

    triggerHaptic(14);
    try {
      const width = stage.clientWidth || 1080;
      const height = stage.clientHeight || 1920;
      const outCanvas = document.createElement('canvas');
      outCanvas.width = width;
      outCanvas.height = height;
      const ctx = outCanvas.getContext('2d');
      if (!ctx) return;

      if (video && video.videoWidth > 0 && video.videoHeight > 0) {
        const videoAspect = video.videoWidth / video.videoHeight;
        const stageAspect = width / height;
        let sx = 0;
        let sy = 0;
        let sw = video.videoWidth;
        let sh = video.videoHeight;
        if (videoAspect > stageAspect) {
          sw = video.videoHeight * stageAspect;
          sx = (video.videoWidth - sw) / 2;
        } else {
          sh = video.videoWidth / stageAspect;
          sy = (video.videoHeight - sh) / 2;
        }
        ctx.drawImage(video, sx, sy, sw, sh, 0, 0, width, height);
      } else {
        ctx.fillStyle = '#1c1917';
        ctx.fillRect(0, 0, width, height);
      }

      if (
        viewer &&
        floorStage === 'placed' &&
        floorVisibleWhilePlaced &&
        typeof viewer.toBlob === 'function'
      ) {
        const blob = await viewer.toBlob({ mimeType: 'image/png', idealAspect: true });
        const bitmap = await createImageBitmap(blob);
        const stageRect = stage.getBoundingClientRect();
        const viewerRect = viewer.getBoundingClientRect();
        ctx.drawImage(
          bitmap,
          viewerRect.left - stageRect.left,
          viewerRect.top - stageRect.top,
          viewerRect.width,
          viewerRect.height
        );
      }

      const dataUrl = outCanvas.toDataURL('image/png');
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `${selectedProduct.id}-roomfit-ar.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      showToast('Room photo saved');
    } catch {
      showToast('Unable to capture screenshot');
    }
  };

  const handleLaunchNativeAR = async () => {
    const viewer = modelViewerRef.current;
    if (!viewer || !viewer.canActivateAR) {
      showToast('Place directly on the detected floor below');
      return;
    }
    triggerHaptic(12);
    try {
      stopCamera();
      await viewer.activateAR();
    } catch {
      startBackCamera();
      showToast('Returned to live camera AR mode');
    }
  };

  const instructionText = useMemo(() => {
    if (floorStage === 'floor-detected') return 'Floor detected, tap to place';
    if (floorStage === 'placed') {
      return floorVisibleWhilePlaced
        ? 'Drag to move, twist to rotate'
        : 'Point camera back down at the floor';
    }
    return scanHint;
  }, [floorStage, floorVisibleWhilePlaced, scanHint]);

  const depthScale = useMemo(() => {
    const t = (placedPos.y - 46) / (84 - 46);
    return 0.76 + Math.max(0, Math.min(1, t)) * 0.48;
  }, [placedPos.y]);

  // Scale box proportionally to screen width on small phones vs tablets/desktops
  const baseBoxPx = capabilities.isMobile ? 265 : 310;
  const effectiveSizePx = Math.round(baseBoxPx * depthScale * userScale);
  const isPlacedAndVisible = floorStage === 'placed' && floorVisibleWhilePlaced;
  const isAimedTooHigh = pitchStatus === 'too-high' || !floorVisibleWhilePlaced;

  return (
    <div className="relative w-full h-[calc(100dvh-3.5rem)] bg-stone-950 overflow-hidden select-none">
      {/* Live Back Camera Stream */}
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        className="absolute inset-0 w-full h-full object-cover"
      />

      {/* Camera Starting Indicator */}
      {cameraState === 'requesting' && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-stone-950 text-white gap-3 p-6 text-center">
          <Loader2 className="w-7 h-7 animate-spin text-emerald-400" />
          <p className="text-sm font-medium">Opening back camera...</p>
          <p className="text-xs text-stone-400 max-w-xs">
            Allow camera access if prompted so RoomFit AR can detect your floor.
          </p>
        </div>
      )}

      {/* Interactive Floor Stage */}
      <div
        ref={stageAreaRef}
        onClick={(e) => handleStageTap(e.clientX, e.clientY)}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        className="relative z-10 w-full h-full touch-none"
      >
        {/* Subtle Floor Zone Horizon Guide during scan / placement */}
        {cameraState === 'active' && floorStage !== 'placed' && (
          <div
            className="pointer-events-none absolute inset-x-0 bottom-0 h-[55%] border-t border-dashed border-white/20 bg-gradient-to-t from-emerald-950/20 via-transparent to-transparent"
            aria-hidden="true"
          />
        )}

        {/* Tracked Floor Surface Feature Dots */}
        {cameraState === 'active' &&
          floorStage !== 'placed' &&
          pitchStatus !== 'too-high' &&
          featureDots.map((dot) => (
            <div
              key={dot.id}
              className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 transition-opacity duration-150"
              style={{
                left: `${dot.x}%`,
                top: `${dot.y}%`,
                opacity: 0.35 + dot.strength * 0.55,
              }}
            >
              <div
                className={`w-2 h-2 rounded-full border ${
                  floorStage === 'floor-detected'
                    ? 'bg-emerald-400 border-white shadow-[0_0_8px_rgba(52,211,153,0.9)]'
                    : 'bg-white/80 border-white/40'
                }`}
              />
            </div>
          ))}

        {/* Dynamic Perspective Floor Detection Reticle */}
        {cameraState === 'active' && floorStage !== 'placed' && (
          <div
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center"
            style={{ left: `${reticlePoint.x}%`, top: `${reticlePoint.y}%` }}
          >
            {pitchStatus === 'too-high' ? (
              <div className="flex flex-col items-center gap-2 bg-amber-950/85 backdrop-blur-md border border-amber-400/50 text-amber-100 px-4 py-3 rounded-2xl shadow-lg">
                <ArrowDown className="w-6 h-6 text-amber-300 animate-bounce" />
                <span className="text-xs font-medium whitespace-nowrap">
                  Aim camera down at the floor
                </span>
              </div>
            ) : (
              <>
                <div
                  className="relative flex items-center justify-center transition-transform duration-150"
                  style={{
                    transform: `perspective(520px) rotateX(${reticleTiltDeg}deg)`,
                  }}
                >
                  <div
                    className={`reticle-ring w-44 h-44 sm:w-48 sm:h-48 rounded-full border-[3px] flex items-center justify-center transition-colors duration-200 ${
                      floorStage === 'floor-detected'
                        ? 'border-emerald-400 bg-emerald-400/20 shadow-[0_0_32px_rgba(52,211,153,0.48)]'
                        : 'border-white/80 border-dashed bg-black/15'
                    }`}
                  >
                    <div
                      className={`w-24 h-24 sm:w-28 sm:h-28 rounded-full border transition-colors ${
                        floorStage === 'floor-detected'
                          ? 'border-emerald-300/90'
                          : 'border-white/45'
                      }`}
                    />
                    <div
                      className={`absolute w-3 h-3 rounded-full ${
                        floorStage === 'floor-detected' ? 'bg-emerald-400' : 'bg-white'
                      }`}
                    />
                  </div>
                </div>

                {floorStage === 'scanning' && !needsMotionPermission && (
                  <div className="mt-2 flex flex-col items-center gap-1.5">
                    <div className="w-36 h-1.5 rounded-full bg-black/55 overflow-hidden border border-white/15">
                      <div
                        className="h-full bg-emerald-400 transition-all duration-100"
                        style={{ width: `${Math.max(scanProgress, 6)}%` }}
                      />
                    </div>
                    <span className="text-[11px] font-mono text-white/95 bg-black/55 px-2.5 py-0.5 rounded-md tabular-nums">
                      Scanning floor {scanProgress}%
                    </span>
                  </div>
                )}

                {floorStage === 'floor-detected' && (
                  <div className="mt-2.5 px-4 py-1.5 rounded-xl bg-emerald-400 text-stone-950 text-xs font-semibold shadow-lg whitespace-nowrap">
                    {modelLoaded
                      ? `Tap floor to place ${selectedProduct.category}`
                      : `Preparing ${selectedProduct.category} (${modelProgress}%)`}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* Off-screen directional helper when user pans away from the locked floor spot */}
        {cameraState === 'active' &&
          floorStage === 'placed' &&
          floorVisibleWhilePlaced &&
          offscreenDir && (
            <div className="pointer-events-auto absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-20 flex flex-col items-center gap-2">
              <div className="px-4 py-2 rounded-xl bg-stone-950/85 backdrop-blur-md border border-white/15 text-white text-xs font-medium shadow-lg whitespace-nowrap">
                {offscreenDir === 'left' && `← ${selectedProduct.category} is locked to your left`}
                {offscreenDir === 'right' && `${selectedProduct.category} is locked to your right →`}
                {offscreenDir === 'below' && `↓ Aim down to see locked ${selectedProduct.category}`}
                {offscreenDir === 'above' && `↑ Aim slightly up to see ${selectedProduct.category}`}
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleBringHere();
                }}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-400 text-stone-950 text-xs font-semibold shadow-lg active:scale-95 transition-transform"
              >
                Bring to this spot
              </button>
            </div>
          )}

        {/* Single Placed 3D Furniture Model anchored via 60fps world-lock translate3d.
            Mounted once camera is active so WebGL init never delays camera startup on phones.
            `transform` is intentionally owned imperatively by anchorWrapperRef so React re-renders never reset position. */}
        {cameraState === 'active' && (
          <div
            ref={anchorWrapperRef}
            className="absolute pointer-events-none will-change-transform"
            style={{
              left: `${placedPos.x}%`,
              top: `${placedPos.y}%`,
              width: `${effectiveSizePx}px`,
              height: `${effectiveSizePx}px`,
              visibility: isPlacedAndVisible ? 'visible' : 'hidden',
              opacity: isPlacedAndVisible ? 1 : 0,
            }}
          >
            {/* Soft ambient contact shadow anchoring the piece on the real floor */}
            {modelLoaded && isPlacedAndVisible && (
              <div
                className="absolute left-1/2 bottom-[16%] -translate-x-1/2 w-[74%] h-[18%] rounded-full bg-black/38 blur-md"
                aria-hidden="true"
              />
            )}

            <model-viewer
              key={selectedProduct.id}
              ref={modelViewerRef}
              className="ar-live-model-viewer relative z-10"
              src={selectedProduct.glbUrl}
              ios-src={selectedProduct.usdzUrl}
              alt={selectedProduct.name}
              ar
              ar-modes="webxr scene-viewer quick-look"
              ar-placement="floor"
              ar-scale="auto"
              shadow-intensity="1.25"
              shadow-softness="0.9"
              environment-image="neutral"
              tone-mapping="commerce"
              camera-orbit={`${rotationDeg}deg 72deg auto`}
              disable-tap
              loading="eager"
            />

          {/* Live progress pill if model is still downloading */}
          {!modelLoaded && isPlacedAndVisible && (
            <div className="absolute inset-0 z-20 flex items-center justify-center">
              <div className="px-4 py-2.5 rounded-xl bg-stone-950/85 backdrop-blur-md text-white text-xs text-center border border-white/15 shadow-lg w-48 space-y-1.5">
                <p className="font-medium">
                  {modelError ? 'Could not load 3D model' : `Loading 3D ${modelProgress}%`}
                </p>
                {!modelError && (
                  <div className="w-full h-1.5 rounded-full bg-white/20 overflow-hidden">
                    <div
                      className="h-full bg-emerald-400 transition-all duration-150"
                      style={{ width: `${Math.max(modelProgress, 8)}%` }}
                    />
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
        )}

        {/* Camera Permission Denied / Unavailable Fallback */}
        {(cameraState === 'denied' || cameraState === 'unavailable') && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-stone-950/88 backdrop-blur-md p-5">
            <div className="w-full max-w-md rounded-2xl bg-white text-stone-900 p-6 shadow-2xl space-y-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
                  <AlertCircle className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold">
                    {cameraState === 'denied'
                      ? 'Back camera access required'
                      : 'Camera unavailable here'}
                  </h2>
                  <p className="text-sm text-stone-600 mt-1 leading-relaxed">
                    {cameraError}
                  </p>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
                {cameraState === 'denied' && (
                  <button
                    type="button"
                    onClick={startBackCamera}
                    className="flex-1 min-h-[48px] px-4 py-2.5 rounded-xl bg-emerald-950 text-white text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-emerald-900 active:scale-[0.99] transition-all"
                  >
                    <RefreshCw className="w-4 h-4" />
                    <span>Retry Camera</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onOpenCatalog}
                  className="flex-1 min-h-[48px] px-4 py-2.5 rounded-xl border border-stone-300 bg-white text-stone-900 text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-stone-50 active:scale-[0.99] transition-all"
                >
                  <Grid className="w-4 h-4" />
                  <span>Browse 3D Catalog</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Top HUD: Compact, daylight-legible instruction & real dimensions */}
        {cameraState === 'active' && (
          <div className="pointer-events-none absolute inset-x-0 top-0 z-20 p-3 sm:p-4 flex flex-col items-center gap-2">
            <div className="w-full max-w-2xl flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenCatalog();
                }}
                aria-label="Open furniture catalog"
                className="pointer-events-auto min-h-[44px] min-w-[44px] px-3 py-2 rounded-xl bg-stone-950/75 backdrop-blur-md border border-white/15 text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 active:scale-95 transition-transform"
              >
                <Grid className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">Catalog</span>
              </button>

              <div
                className={`flex-1 max-w-sm backdrop-blur-md border px-3.5 py-2.5 rounded-xl shadow-lg text-center transition-colors ${
                  isAimedTooHigh
                    ? 'bg-amber-950/90 border-amber-400/50 text-amber-100'
                    : floorStage === 'floor-detected'
                    ? 'bg-emerald-950/90 border-emerald-400/50 text-white'
                    : 'bg-stone-950/80 border-white/15 text-white'
                }`}
              >
                <div className="flex items-center justify-center gap-2 text-xs sm:text-sm font-medium leading-snug">
                  <ScanLine
                    className={`w-4 h-4 shrink-0 ${
                      isAimedTooHigh
                        ? 'text-amber-300'
                        : floorStage === 'floor-detected' || floorStage === 'placed'
                        ? 'text-emerald-400'
                        : 'text-white/80'
                    }`}
                  />
                  <span className="truncate">{instructionText}</span>
                </div>
              </div>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenOnboarding();
                }}
                aria-label="How it works"
                className="pointer-events-auto min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-stone-950/75 backdrop-blur-md border border-white/15 text-white active:scale-95 transition-transform"
              >
                <HelpCircle className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2">
              <div className="bg-white/92 backdrop-blur-md text-stone-900 px-3 py-1.5 rounded-lg shadow-sm border border-stone-200/70 inline-flex items-center gap-1.5 text-xs font-mono tabular-nums">
                <Ruler className="w-3.5 h-3.5 text-emerald-900 shrink-0" />
                <span>{formatDimensionsMeters(selectedProduct.dimensions)}</span>
                {floorStage === 'placed' && userScale !== 1 && (
                  <span className="text-stone-500">· {Math.round(userScale * 100)}%</span>
                )}
              </div>

              {floorStage === 'placed' && floorVisibleWhilePlaced && (
                <div className="bg-emerald-950/90 backdrop-blur-md text-emerald-200 px-2.5 py-1.5 rounded-lg border border-emerald-400/35 inline-flex items-center gap-1 text-[11px] font-medium shadow-sm">
                  <Lock className="w-3 h-3 text-emerald-400 shrink-0" />
                  <span>Anchored</span>
                </div>
              )}

              {needsMotionPermission && floorStage !== 'placed' && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    requestMotionPermission();
                  }}
                  className="pointer-events-auto min-h-[38px] px-3.5 py-1.5 rounded-lg bg-amber-400 text-stone-950 text-xs font-semibold inline-flex items-center gap-1.5 shadow-md active:scale-95 transition-transform"
                >
                  <Compass className="w-4 h-4" />
                  <span>Enable Floor Sensor</span>
                </button>
              )}

              {!capabilities.isDesktop && canActivateNativeAR && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleLaunchNativeAR();
                  }}
                  className="pointer-events-auto min-h-[38px] px-3.5 py-1.5 rounded-lg bg-emerald-400 text-stone-950 text-xs font-semibold inline-flex items-center gap-1.5 shadow-md active:scale-95 transition-transform"
                >
                  <View className="w-4 h-4" />
                  <span>Native 3D AR</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Bottom Thumb-Zone HUD: Actions, Variants, Single-Product Switcher */}
        {cameraState === 'active' && (
          <div
            onClick={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            className="absolute inset-x-0 bottom-0 z-20 pt-8 px-3 sm:px-4 pb-safe bg-gradient-to-t from-black/88 via-black/50 to-transparent space-y-2.5"
          >
            {/* Single-row scrollable quick-action bar when furniture is placed */}
            {floorStage === 'placed' && (
              <div className="max-w-2xl mx-auto flex items-center sm:justify-center gap-2 overflow-x-auto scrollbar-none pb-0.5">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(8);
                    setDragMode((m) => (m === 'move' ? 'rotate' : 'move'));
                  }}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl bg-stone-900/90 backdrop-blur-md border border-white/20 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 active:scale-95 transition-transform"
                >
                  {dragMode === 'move' ? (
                    <>
                      <Move className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Move</span>
                    </>
                  ) : (
                    <>
                      <RotateCw className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Rotate</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleResetRealSize}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl bg-white/95 text-stone-900 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 shadow-sm active:scale-95 transition-transform"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-emerald-900" />
                  <span>Reset 1:1</span>
                </button>

                <button
                  type="button"
                  onClick={handleRemovePlacedProduct}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl bg-stone-900/90 backdrop-blur-md border border-white/20 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 active:scale-95 transition-transform"
                >
                  <Trash2 className="w-3.5 h-3.5 text-amber-300" />
                  <span>Remove</span>
                </button>

                <button
                  type="button"
                  onClick={handleRescanFloor}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl bg-stone-900/90 backdrop-blur-md border border-white/20 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 active:scale-95 transition-transform"
                >
                  <ScanLine className="w-3.5 h-3.5" />
                  <span>Re-scan</span>
                </button>

                <button
                  type="button"
                  onClick={handleTakeScreenshot}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl bg-emerald-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 shadow-sm active:scale-95 transition-transform"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>Save Photo</span>
                </button>
              </div>
            )}

            {/* Color Variants Strip (only when active model exposes variants) */}
            {variants.length > 0 && isPlacedAndVisible && (
              <div className="max-w-2xl mx-auto flex items-center sm:justify-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5">
                <Sparkles className="w-3.5 h-3.5 text-emerald-300 shrink-0 mr-0.5" />
                {variants.map((variant) => (
                  <button
                    key={variant}
                    type="button"
                    onClick={() => handleVariantChange(variant)}
                    className={`min-h-[38px] px-3 py-1 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors active:scale-95 ${
                      selectedVariant === variant
                        ? 'bg-white text-stone-900'
                        : 'bg-stone-900/80 text-white/90 border border-white/15'
                    }`}
                  >
                    {variant}
                  </button>
                ))}
              </div>
            )}

            {/* Single-Active Furniture Picker Carousel */}
            <div className="max-w-3xl mx-auto flex items-center gap-2 overflow-x-auto scrollbar-none pb-0.5">
              {PRODUCTS.map((item) => {
                const active = item.id === selectedProduct.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectProductInAR(item)}
                    aria-pressed={active}
                    className={`min-h-[54px] px-2.5 py-1.5 rounded-xl flex items-center gap-2.5 shrink-0 transition-all border active:scale-95 ${
                      active
                        ? 'bg-white text-stone-900 border-white shadow-md'
                        : 'bg-stone-950/78 text-white border-white/15 backdrop-blur-md hover:bg-stone-900'
                    }`}
                  >
                    <img
                      src={item.thumbnail}
                      alt={item.name}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      className="w-10 h-10 rounded-lg object-cover shrink-0 bg-stone-200"
                    />
                    <div className="text-left pr-1">
                      <p className="text-xs font-semibold leading-tight whitespace-nowrap">
                        {item.category}
                      </p>
                      <p
                        className={`text-[11px] font-mono tabular-nums ${
                          active ? 'text-stone-600' : 'text-stone-300'
                        }`}
                      >
                        {formatPrice(item.price)}
                      </p>
                    </div>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => onOpenProductDetail(selectedProduct)}
                className="min-h-[54px] px-3.5 py-2 rounded-xl bg-stone-900/88 border border-white/20 text-white text-xs font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 active:scale-95 transition-transform"
              >
                <View className="w-4 h-4 text-emerald-400" />
                <span>3D Details</span>
              </button>
            </div>
          </div>
        )}

        {/* Toast Feedback */}
        {toastMessage && (
          <div
            role="status"
            className="pointer-events-none fixed top-28 left-1/2 -translate-x-1/2 z-40 bg-stone-950/92 text-white text-xs font-medium px-4 py-2 rounded-xl shadow-lg border border-white/15 inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>{toastMessage}</span>
          </div>
        )}
      </div>
    </div>
  );
}
