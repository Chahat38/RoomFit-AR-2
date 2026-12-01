import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  Check,
  Compass,
  Grid,
  HelpCircle,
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

interface LiveARCameraProps {
  initialProduct?: Product | null;
  capabilities: DeviceCapabilities;
  onOpenCatalog: () => void;
  onOpenProductDetail: (product: Product) => void;
  onOpenOnboarding: () => void;
}

type FloorStage = 'initializing' | 'scanning' | 'floor-detected' | 'placed';
type CameraState = 'requesting' | 'active' | 'denied' | 'unavailable';
type PitchStatus = 'unknown' | 'floor-angle' | 'too-high' | 'too-flat';

interface TrackedFeatureDot {
  id: number;
  x: number;
  y: number;
  strength: number;
}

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
}

/**
 * Evaluates whether the rear camera is aimed toward the floor.
 * During scanning, requires downward floor tilt (beta 10..70 deg).
 * After placement, allows comfortable room viewing up to 84 deg while hiding if aimed at ceiling/sky.
 */
function evaluateFloorPitch(
  beta: number | null,
  gamma: number | null,
  gravityZRatio: number | null,
  isPlaced: boolean
): PitchStatus {
  if (beta === null && gamma === null && gravityZRatio === null) {
    return 'unknown';
  }

  const maxPitchDeg = isPlaced ? 84 : 70;
  const minGravityRatio = isPlaced ? 0.1 : 0.3;

  const isLandscape =
    typeof window !== 'undefined' && window.innerWidth > window.innerHeight;

  if (isLandscape && gamma !== null) {
    const absGamma = Math.abs(gamma);
    if (absGamma > maxPitchDeg) return 'too-high';
    if (absGamma < 8) return 'too-flat';
    if (gravityZRatio !== null && gravityZRatio < minGravityRatio) return 'too-high';
    return 'floor-angle';
  }

  if (beta !== null) {
    if (beta > maxPitchDeg || beta < -5) return 'too-high';
    if (beta < 8) return 'too-flat';
    if (gravityZRatio !== null && gravityZRatio < minGravityRatio) return 'too-high';
    return 'floor-angle';
  }

  if (gravityZRatio !== null) {
    if (gravityZRatio < minGravityRatio) return 'too-high';
    if (gravityZRatio > 0.99) return 'too-flat';
    return 'floor-angle';
  }

  return 'unknown';
}

export function LiveARCamera({
  initialProduct,
  capabilities,
  onOpenCatalog,
  onOpenProductDetail,
  onOpenOnboarding,
}: LiveARCameraProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const analysisCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const modelViewerRef = useRef<ModelViewerElement | null>(null);
  const stageAreaRef = useRef<HTMLDivElement | null>(null);
  const prevFrameSampleRef = useRef<Uint8ClampedArray | null>(null);

  const [selectedProduct, setSelectedProduct] = useState<Product>(
    initialProduct ?? PRODUCTS[0]
  );
  const [cameraState, setCameraState] = useState<CameraState>('requesting');
  const [cameraError, setCameraError] = useState<string | null>(null);

  const [floorStage, setFloorStage] = useState<FloorStage>('initializing');
  const [scanProgress, setScanProgress] = useState<number>(0);
  const [scanHint, setScanHint] = useState<string>(
    'Point your camera at the floor and move your phone slowly'
  );
  const [featureDots, setFeatureDots] = useState<TrackedFeatureDot[]>([]);
  const [needsMotionPermission, setNeedsMotionPermission] = useState<boolean>(false);
  const [floorVisibleWhilePlaced, setFloorVisibleWhilePlaced] = useState<boolean>(true);
  const [pitchStatus, setPitchStatus] = useState<PitchStatus>('unknown');

  const [reticlePoint, setReticlePoint] = useState<{ x: number; y: number }>({
    x: 50,
    y: 68,
  });

  // Placed furniture transform state
  const [placedPos, setPlacedPos] = useState<{ x: number; y: number }>({ x: 50, y: 68 });
  const [rotationDeg, setRotationDeg] = useState<number>(25);
  const [userScale, setUserScale] = useState<number>(1);
  const [dragMode, setDragMode] = useState<'move' | 'rotate'>('move');

  const [variants, setVariants] = useState<string[]>([]);
  const [selectedVariant, setSelectedVariant] = useState<string | null>(null);
  const [modelLoaded, setModelLoaded] = useState<boolean>(false);
  const [modelProgress, setModelProgress] = useState<number>(0);
  const [modelError, setModelError] = useState<boolean>(false);
  const [canActivateNativeAR, setCanActivateNativeAR] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const orientationRef = useRef<{ beta: number | null; gamma: number | null }>({
    beta: null,
    gamma: null,
  });
  const gravityZRatioRef = useRef<number | null>(null);
  const gestureRef = useRef<TouchGestureState>({
    mode: 'none',
    startX: 0,
    startY: 0,
    startPosX: 50,
    startPosY: 68,
    startAngle: 0,
    startDist: 1,
    startRotation: 25,
    startScale: 1,
  });

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 2400);
  }, []);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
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
    setCameraState('requesting');
    setCameraError(null);
    stopCamera();

    if (!capabilities.isSecureContext) {
      setCameraState('unavailable');
      setCameraError(
        'HTTPS is required to open your back camera and detect the floor.'
      );
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraState('unavailable');
      setCameraError(
        'Live camera access is unavailable in this browser. Open in Safari or Chrome on your phone, or browse the 3D catalog.'
      );
      return;
    }

    const DeviceOrientationEvt = window.DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (typeof DeviceOrientationEvt?.requestPermission === 'function') {
      const ok = await requestMotionPermission();
      if (!ok) {
        setNeedsMotionPermission(true);
      }
    }

    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { exact: 'environment' },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
      }

      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }

      prevFrameSampleRef.current = null;
      setCameraState('active');
      setFloorStage((prev) => (prev === 'placed' ? 'placed' : 'scanning'));
      setScanProgress(0);
      setFeatureDots([]);
    } catch (err) {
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
          'Tap "Open Back Camera" to grant camera permission and start scanning your floor.'
        );
      }
    }
  }, [capabilities.isSecureContext, requestMotionPermission, stopCamera]);

  useEffect(() => {
    startBackCamera();
    return () => {
      stopCamera();
    };
  }, [startBackCamera, stopCamera]);

  useEffect(() => {
    const handleOrientation = (e: DeviceOrientationEvent) => {
      if (typeof e.beta === 'number' || typeof e.gamma === 'number') {
        orientationRef.current = {
          beta: typeof e.beta === 'number' ? e.beta : null,
          gamma: typeof e.gamma === 'number' ? e.gamma : null,
        };
        setNeedsMotionPermission(false);
      }
    };

    const handleMotion = (e: DeviceMotionEvent) => {
      const acc = e.accelerationIncludingGravity;
      if (
        acc &&
        typeof acc.x === 'number' &&
        typeof acc.y === 'number' &&
        typeof acc.z === 'number'
      ) {
        const mag = Math.hypot(acc.x, acc.y, acc.z);
        if (mag > 4) {
          gravityZRatioRef.current = Math.abs(acc.z) / mag;
          setNeedsMotionPermission(false);
        }
      }
    };

    window.addEventListener('deviceorientation', handleOrientation);
    window.addEventListener(
      'deviceorientationabsolute' as keyof WindowEventMap,
      handleOrientation as EventListener
    );
    window.addEventListener('devicemotion', handleMotion);
    return () => {
      window.removeEventListener('deviceorientation', handleOrientation);
      window.removeEventListener(
        'deviceorientationabsolute' as keyof WindowEventMap,
        handleOrientation as EventListener
      );
      window.removeEventListener('devicemotion', handleMotion);
    };
  }, []);

  // Continuous Floor Plane Verification Loop
  useEffect(() => {
    if (cameraState !== 'active' || floorStage === 'initializing') {
      return;
    }

    const canvas = analysisCanvasRef.current ?? document.createElement('canvas');
    analysisCanvasRef.current = canvas;
    const W = 72;
    const H = 54;
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    let progress = floorStage === 'floor-detected' || floorStage === 'placed' ? 100 : 0;
    let steadySweepTicks = 0;

    const interval = window.setInterval(() => {
      const isPlaced = floorStage === 'placed';
      const currentPitch = evaluateFloorPitch(
        orientationRef.current.beta,
        orientationRef.current.gamma,
        gravityZRatioRef.current,
        isPlaced
      );
      setPitchStatus(currentPitch);

      if (isPlaced) {
        if (currentPitch === 'too-high') {
          setFloorVisibleWhilePlaced(false);
        } else {
          setFloorVisibleWhilePlaced(true);
        }
        return;
      }

      if (needsMotionPermission) {
        progress = 0;
        setScanProgress(0);
        setScanHint('Tap "Enable Floor Sensor" so we can verify the floor angle');
        return;
      }

      if (currentPitch === 'too-high') {
        steadySweepTicks = 0;
        progress = 0;
        setScanProgress(0);
        setFeatureDots([]);
        setScanHint('Point your camera down at the floor (not in the air)');
        if (floorStage === 'floor-detected') {
          setFloorStage('scanning');
        }
        return;
      }

      if (currentPitch === 'too-flat') {
        steadySweepTicks = 0;
        progress = Math.max(0, progress - 25);
        setScanProgress(progress);
        setScanHint('Step back and aim across the floor');
        if (floorStage === 'floor-detected') {
          setFloorStage('scanning');
        }
        return;
      }

      const video = videoRef.current;
      if (!video || video.readyState < 2 || !ctx) return;

      ctx.drawImage(video, 0, 0, W, H);

      const upperFrame = ctx.getImageData(8, 2, 56, 14).data;
      let upperLumaSum = 0;
      for (let i = 0; i < upperFrame.length; i += 4) {
        upperLumaSum +=
          0.299 * upperFrame[i] + 0.587 * upperFrame[i + 1] + 0.114 * upperFrame[i + 2];
      }
      const upperLuma = upperLumaSum / (upperFrame.length / 4);

      const roiX = 6;
      const roiY = 27;
      const roiW = 60;
      const roiH = 24;
      const frame = ctx.getImageData(roiX, roiY, roiW, roiH).data;

      const prev = prevFrameSampleRef.current;
      let totalLuma = 0;
      let totalMotion = 0;

      const zoneEdge = new Float32Array(6);
      const zoneCount = new Int32Array(6);

      for (let py = 0; py < roiH; py++) {
        for (let px = 0; px < roiW; px++) {
          const i = (py * roiW + px) * 4;
          const luma =
            0.299 * frame[i] + 0.587 * frame[i + 1] + 0.114 * frame[i + 2];
          totalLuma += luma;

          if (px > 0) {
            const leftIdx = i - 4;
            const leftLuma =
              0.299 * frame[leftIdx] +
              0.587 * frame[leftIdx + 1] +
              0.114 * frame[leftIdx + 2];
            const col = Math.min(2, Math.floor((px / roiW) * 3));
            const row = Math.min(1, Math.floor((py / roiH) * 2));
            const z = row * 3 + col;
            zoneEdge[z] += Math.abs(luma - leftLuma);
            zoneCount[z] += 1;
          }

          if (prev && prev.length === frame.length) {
            const prevLuma =
              0.299 * frame[i] + 0.587 * frame[i + 1] + 0.114 * frame[i + 2];
            totalMotion += Math.abs(luma - prevLuma);
          }
        }
      }

      prevFrameSampleRef.current = new Uint8ClampedArray(frame);

      const pixelCount = roiW * roiH;
      const avgLuma = totalLuma / pixelCount;
      const avgMotion = prev ? totalMotion / pixelCount : 0;

      if (avgLuma < 18) {
        steadySweepTicks = 0;
        progress = 0;
        setScanProgress(0);
        setFeatureDots([]);
        setScanHint('Too dark — point your camera at a well-lit floor');
        if (floorStage === 'floor-detected') setFloorStage('scanning');
        return;
      }

      if (currentPitch === 'unknown' && upperLuma > 225 && avgLuma < 110) {
        steadySweepTicks = 0;
        progress = 0;
        setScanProgress(0);
        setFeatureDots([]);
        setScanHint('Point your camera down at the floor (not bright lights or sky)');
        if (floorStage === 'floor-detected') setFloorStage('scanning');
        return;
      }

      const detectedDots: TrackedFeatureDot[] = [];
      let activeZones = 0;
      let totalEdge = 0;

      for (let z = 0; z < 6; z++) {
        const edgeAvg = zoneCount[z] > 0 ? zoneEdge[z] / zoneCount[z] : 0;
        totalEdge += edgeAvg;
        if (edgeAvg >= 0.55) {
          activeZones += 1;
          const col = z % 3;
          const row = Math.floor(z / 3);
          detectedDots.push({
            id: z,
            x: 24 + col * 26,
            y: 55 + row * 16,
            strength: Math.min(1, edgeAvg / 6),
          });
        }
      }

      const avgEdge = totalEdge / 6;
      setFeatureDots(detectedDots);

      if (floorStage === 'floor-detected') {
        if (activeZones < 1 && avgEdge < 0.4) {
          progress = 55;
          setScanProgress(55);
          setFloorStage('scanning');
          setScanHint('Floor lost — point your camera at the floor');
        } else {
          setScanHint('Floor detected, tap on the floor to place');
        }
        return;
      }

      if (activeZones < 2 && avgEdge < 0.5) {
        steadySweepTicks = 0;
        progress = Math.max(0, progress - 6);
        setScanProgress(progress);
        setScanHint('Point your camera at the floor and move your phone slowly');
        return;
      }

      if (avgMotion > 38) {
        progress = Math.max(0, progress - 5);
        setScanProgress(progress);
        setScanHint('Move your phone a little more slowly over the floor');
        return;
      }

      steadySweepTicks += 1;
      const hasSweepMotion = avgMotion >= 0.15;
      const gain = hasSweepMotion ? 32 : 22;
      progress = Math.min(100, progress + gain);
      setScanProgress(progress);
      setScanHint(
        progress < 75
          ? 'Point your camera at the floor and move your phone slowly'
          : 'Locking onto floor...'
      );

      if (progress >= 100 && steadySweepTicks >= 2) {
        setFloorStage('floor-detected');
        setScanHint('Floor detected, tap on the floor to place');
      }
    }, 110);

    return () => window.clearInterval(interval);
  }, [cameraState, floorStage, capabilities.isMobile, needsMotionPermission]);

  // Wire <model-viewer> progress, load, error, and initial cached-loaded check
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

    // Handle immediate cache hits where load already completed before listener attached
    if (el.loaded) {
      onLoad();
    }

    return () => {
      el.removeEventListener('progress', onProgress);
      el.removeEventListener('load', onLoad);
      el.removeEventListener('error', onError);
    };
  }, [selectedProduct.id]);

  // Re-frame model-viewer as soon as it becomes visible on the floor
  useEffect(() => {
    if (floorStage === 'placed' && modelViewerRef.current) {
      const el = modelViewerRef.current;
      requestAnimationFrame(() => {
        el.updateFraming();
      });
    }
  }, [floorStage, selectedProduct.id]);

  const handleStageTap = async (clientX: number, clientY: number) => {
    if (cameraState !== 'active') return;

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

    const currentPitch = evaluateFloorPitch(
      orientationRef.current.beta,
      orientationRef.current.gamma,
      gravityZRatioRef.current,
      false
    );
    if (currentPitch === 'too-high' || currentPitch === 'too-flat') {
      setFloorStage('scanning');
      setScanProgress(0);
      showToast('Point your camera down at the floor first');
      return;
    }

    const rect = stageAreaRef.current?.getBoundingClientRect();
    if (!rect) return;

    const xPct = ((clientX - rect.left) / rect.width) * 100;
    const yPct = ((clientY - rect.top) / rect.height) * 100;

    if (yPct < 48) {
      showToast('Tap on the detected floor below — cannot place in mid-air');
      return;
    }

    const clampedX = Math.min(82, Math.max(18, xPct));
    const clampedY = Math.min(84, Math.max(50, yPct));

    setReticlePoint({ x: clampedX, y: clampedY });
    setPlacedPos({ x: clampedX, y: clampedY });
    setUserScale(1);
    setRotationDeg(25);
    setFloorVisibleWhilePlaced(true);
    setFloorStage('placed');
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (floorStage !== 'placed' || !floorVisibleWhilePlaced) return;

    if (e.touches.length === 1) {
      const t = e.touches[0];
      gestureRef.current = {
        ...gestureRef.current,
        mode: 'drag',
        startX: t.clientX,
        startY: t.clientY,
        startPosX: placedPos.x,
        startPosY: placedPos.y,
        startRotation: rotationDeg,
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

      if (dragMode === 'rotate') {
        setRotationDeg(gestureRef.current.startRotation + dx * 0.55);
      } else {
        const nextX = Math.min(
          86,
          Math.max(14, gestureRef.current.startPosX + (dx / rect.width) * 100)
        );
        const nextY = Math.min(
          86,
          Math.max(48, gestureRef.current.startPosY + (dy / rect.height) * 100)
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
    gestureRef.current.mode = 'none';
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (floorStage !== 'placed' || !floorVisibleWhilePlaced) return;
    gestureRef.current = {
      ...gestureRef.current,
      mode: 'drag',
      startX: e.clientX,
      startY: e.clientY,
      startPosX: placedPos.x,
      startPosY: placedPos.y,
      startRotation: rotationDeg,
    };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (
      floorStage !== 'placed' ||
      !floorVisibleWhilePlaced ||
      gestureRef.current.mode !== 'drag'
    )
      return;
    const rect = stageAreaRef.current?.getBoundingClientRect();
    if (!rect) return;
    const dx = e.clientX - gestureRef.current.startX;
    const dy = e.clientY - gestureRef.current.startY;
    if (dragMode === 'rotate') {
      setRotationDeg(gestureRef.current.startRotation + dx * 0.55);
    } else {
      const nextX = Math.min(
        86,
        Math.max(14, gestureRef.current.startPosX + (dx / rect.width) * 100)
      );
      const nextY = Math.min(
        86,
        Math.max(48, gestureRef.current.startPosY + (dy / rect.height) * 100)
      );
      setPlacedPos({ x: nextX, y: nextY });
    }
  };

  const handleMouseUp = () => {
    gestureRef.current.mode = 'none';
  };

  const handleResetRealSize = () => {
    setUserScale(1);
    showToast('Reset to 1:1 real-world size');
  };

  const handleRescanFloor = () => {
    setFloorStage('scanning');
    setScanProgress(0);
    setFloorVisibleWhilePlaced(true);
    setScanHint('Point your camera at the floor and move your phone slowly');
    prevFrameSampleRef.current = null;
  };

  const handleRemovePlacedProduct = () => {
    setFloorStage('floor-detected');
    setFloorVisibleWhilePlaced(true);
    setUserScale(1);
    setRotationDeg(25);
    showToast('Removed from floor — tap floor to place another');
  };

  const handleSelectProductInAR = (item: Product) => {
    if (item.id === selectedProduct.id) return;
    setSelectedProduct(item);
    setUserScale(1);
    setRotationDeg(25);
    if (floorStage === 'placed') {
      showToast(`Switched to ${item.category}`);
    }
  };

  const handleVariantChange = (variant: string) => {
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
      showToast('Room AR photo saved');
    } catch {
      showToast('Unable to capture screenshot');
    }
  };

  const handleLaunchNativeAR = async () => {
    const viewer = modelViewerRef.current;
    if (!viewer || !viewer.canActivateAR) {
      showToast('Continue placing on the detected floor in this camera view');
      return;
    }
    try {
      stopCamera();
      await viewer.activateAR();
    } catch {
      startBackCamera();
      showToast('Continuing in live camera floor-scan mode');
    }
  };

  const instructionText = useMemo(() => {
    if (floorStage === 'floor-detected') return 'Floor detected, tap on the floor to place';
    if (floorStage === 'placed') {
      return floorVisibleWhilePlaced
        ? 'Drag to move, twist to rotate'
        : 'Floor out of view — point camera back down at the floor';
    }
    return scanHint;
  }, [floorStage, floorVisibleWhilePlaced, scanHint]);

  const depthScale = useMemo(() => {
    const t = (placedPos.y - 48) / (86 - 48);
    return 0.78 + Math.max(0, Math.min(1, t)) * 0.45;
  }, [placedPos.y]);

  const effectiveSizePx = Math.round(290 * depthScale * userScale);

  const isPlacedAndVisible = floorStage === 'placed' && floorVisibleWhilePlaced;

  return (
    <div className="relative w-full h-[calc(100dvh-3.5rem)] bg-stone-950 overflow-hidden select-none">
      {/* Live Back Camera Video Stream */}
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        className="absolute inset-0 w-full h-full object-cover"
      />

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
        {/* Visual Floor Zone Boundary Guide during scanning/floor-detected */}
        {cameraState === 'active' && floorStage !== 'placed' && (
          <div
            className="pointer-events-none absolute inset-x-0 bottom-0 h-[52%] border-t border-dashed border-white/20 bg-gradient-to-t from-emerald-950/20 via-transparent to-transparent"
            aria-hidden="true"
          />
        )}

        {/* Live Tracked Floor Feature Dots */}
        {cameraState === 'active' &&
          floorStage !== 'placed' &&
          pitchStatus !== 'too-high' &&
          featureDots.map((dot) => (
            <div
              key={dot.id}
              className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 transition-all duration-150"
              style={{ left: `${dot.x}%`, top: `${dot.y}%`, opacity: 0.4 + dot.strength * 0.5 }}
            >
              <div
                className={`w-2.5 h-2.5 rounded-full border ${
                  floorStage === 'floor-detected'
                    ? 'bg-emerald-400 border-white shadow-[0_0_8px_rgba(52,211,153,0.9)]'
                    : 'bg-white/80 border-white/40'
                }`}
              />
            </div>
          ))}

        {/* Floor Detection Reticle */}
        {cameraState === 'active' && floorStage !== 'placed' && (
          <div
            className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center"
            style={{ left: `${reticlePoint.x}%`, top: `${reticlePoint.y}%` }}
          >
            <div
              className="relative flex items-center justify-center"
              style={{ transform: 'perspective(520px) rotateX(64deg)' }}
            >
              <div
                className={`reticle-ring w-48 h-48 rounded-full border-[3px] flex items-center justify-center transition-colors duration-300 ${
                  pitchStatus === 'too-high'
                    ? 'border-amber-400/75 border-dashed bg-amber-950/25'
                    : floorStage === 'floor-detected'
                    ? 'border-emerald-400 bg-emerald-400/20 shadow-[0_0_36px_rgba(52,211,153,0.5)]'
                    : 'border-white/80 border-dashed bg-black/15'
                }`}
              >
                <div
                  className={`w-28 h-28 rounded-full border transition-colors ${
                    pitchStatus === 'too-high'
                      ? 'border-amber-300/60'
                      : floorStage === 'floor-detected'
                      ? 'border-emerald-300/90'
                      : 'border-white/45'
                  }`}
                />
                <div
                  className={`absolute w-3.5 h-3.5 rounded-full ${
                    pitchStatus === 'too-high'
                      ? 'bg-amber-400'
                      : floorStage === 'floor-detected'
                      ? 'bg-emerald-400'
                      : 'bg-white'
                  }`}
                />
              </div>
            </div>

            {floorStage === 'scanning' && pitchStatus !== 'too-high' && !needsMotionPermission && (
              <div className="mt-2 flex flex-col items-center gap-1.5">
                <div className="w-40 h-1.5 rounded-full bg-black/50 overflow-hidden border border-white/15">
                  <div
                    className="h-full bg-emerald-400 transition-all duration-150"
                    style={{ width: `${Math.max(scanProgress, 4)}%` }}
                  />
                </div>
                <span className="text-[11px] font-mono text-white/90 bg-black/50 px-2 py-0.5 rounded tabular-nums">
                  Floor scan {scanProgress}%
                </span>
              </div>
            )}

            {floorStage === 'floor-detected' && (
              <div className="mt-3 px-3.5 py-1.5 rounded-xl bg-emerald-500 text-stone-950 text-xs font-semibold shadow-lg">
                {modelLoaded
                  ? `Tap floor here to place ${selectedProduct.category.toLowerCase()}`
                  : `Loading ${selectedProduct.category.toLowerCase()} (${modelProgress}%) — tap floor`}
              </div>
            )}
          </div>
        )}

        {/* Preloaded & Placed 3D Furniture Model (visibility keeps WebGL active so it appears instantly on tap) */}
        <div
          className="absolute -translate-x-1/2 -translate-y-[74%] pointer-events-none"
          style={{
            left: `${placedPos.x}%`,
            top: `${placedPos.y}%`,
            width: `${effectiveSizePx}px`,
            height: `${effectiveSizePx}px`,
            visibility: isPlacedAndVisible ? 'visible' : 'hidden',
            opacity: isPlacedAndVisible ? 1 : 0,
          }}
        >
          <model-viewer
            key={selectedProduct.id}
            ref={modelViewerRef}
            className="ar-live-model-viewer"
            src={selectedProduct.glbUrl}
            ios-src={selectedProduct.usdzUrl}
            alt={selectedProduct.name}
            ar
            ar-modes="webxr scene-viewer quick-look"
            ar-placement="floor"
            ar-scale="auto"
            shadow-intensity="1.2"
            shadow-softness="0.85"
            environment-image="neutral"
            tone-mapping="commerce"
            camera-orbit={`${rotationDeg}deg 72deg auto`}
            disable-tap
            loading="eager"
          />

          {/* Clear loading indicator with real percentage if GLB is still downloading */}
          {!modelLoaded && isPlacedAndVisible && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2">
              <div className="px-3.5 py-2.5 rounded-xl bg-stone-950/85 backdrop-blur-md text-white text-xs text-center border border-white/15 shadow-lg w-48 space-y-1.5">
                <p className="font-medium">
                  {modelError ? 'Model failed to load' : `Loading 3D model ${modelProgress}%`}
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

        {/* Camera Permission / Unavailable Fallback Overlay */}
        {(cameraState === 'denied' || cameraState === 'unavailable') && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-stone-950/85 backdrop-blur-md p-5">
            <div className="w-full max-w-md rounded-2xl bg-white text-stone-900 p-6 shadow-2xl space-y-4">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
                  <AlertCircle className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold">
                    {cameraState === 'denied'
                      ? 'Back camera access required'
                      : 'Camera unavailable on this device'}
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
                    className="flex-1 min-h-[48px] px-4 py-2.5 rounded-xl bg-emerald-950 text-white text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-emerald-900 transition-colors"
                  >
                    <RefreshCw className="w-4 h-4" />
                    <span>Open Back Camera</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onOpenCatalog}
                  className="flex-1 min-h-[48px] px-4 py-2.5 rounded-xl border border-stone-300 bg-white text-stone-900 text-sm font-medium inline-flex items-center justify-center gap-2 hover:bg-stone-50 transition-colors"
                >
                  <Grid className="w-4 h-4" />
                  <span>Browse 3D Catalog</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Top HUD: Stage Instructions + Real-World Dimensions */}
        {cameraState === 'active' && (
          <div className="pointer-events-none absolute inset-x-0 top-0 z-20 p-3 sm:p-4 flex flex-col items-center gap-2">
            <div className="w-full max-w-2xl flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenCatalog();
                }}
                className="pointer-events-auto min-h-[44px] px-3.5 py-2 rounded-xl bg-stone-950/75 backdrop-blur-md border border-white/15 text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-stone-900/90"
              >
                <Grid className="w-4 h-4" />
                <span>Catalog</span>
              </button>

              <div
                className={`backdrop-blur-md border px-4 py-2.5 rounded-xl shadow-lg text-center max-w-xs sm:max-w-sm transition-colors ${
                  pitchStatus === 'too-high' || !floorVisibleWhilePlaced
                    ? 'bg-amber-950/90 border-amber-400/50 text-amber-100'
                    : floorStage === 'floor-detected'
                    ? 'bg-emerald-950/90 border-emerald-400/50 text-white'
                    : 'bg-stone-950/80 border-white/15 text-white'
                }`}
              >
                <div className="flex items-center justify-center gap-2 text-xs sm:text-sm font-medium">
                  <ScanLine
                    className={`w-4 h-4 shrink-0 ${
                      pitchStatus === 'too-high' || !floorVisibleWhilePlaced
                        ? 'text-amber-300'
                        : floorStage === 'floor-detected' || floorStage === 'placed'
                        ? 'text-emerald-400'
                        : 'text-white/80'
                    }`}
                  />
                  <span>{instructionText}</span>
                </div>
              </div>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenOnboarding();
                }}
                aria-label="How it works"
                className="pointer-events-auto min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-stone-950/75 backdrop-blur-md border border-white/15 text-white hover:bg-stone-900/90"
              >
                <HelpCircle className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2">
              <div className="bg-white/90 backdrop-blur-md text-stone-900 px-3 py-1.5 rounded-lg shadow-sm border border-stone-200/70 inline-flex items-center gap-2 text-xs font-mono tabular-nums">
                <Ruler className="w-3.5 h-3.5 text-emerald-900" />
                <span>{formatDimensionsMeters(selectedProduct.dimensions)}</span>
                {floorStage === 'placed' && userScale !== 1 && (
                  <span className="text-stone-500">· {Math.round(userScale * 100)}%</span>
                )}
              </div>

              {needsMotionPermission && floorStage !== 'placed' && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    requestMotionPermission();
                  }}
                  className="pointer-events-auto min-h-[38px] px-3.5 py-1.5 rounded-lg bg-amber-400 text-stone-950 text-xs font-semibold inline-flex items-center gap-1.5 shadow-md"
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
                  className="pointer-events-auto min-h-[38px] px-3.5 py-1.5 rounded-lg bg-emerald-500 text-stone-950 text-xs font-semibold inline-flex items-center gap-1.5 shadow-md"
                >
                  <View className="w-4 h-4" />
                  <span>True 3D AR Floor Mode</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Bottom HUD: Placement Controls + Furniture Picker */}
        {cameraState === 'active' && (
          <div
            onClick={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            className="absolute inset-x-0 bottom-0 z-20 p-3 sm:p-4 bg-gradient-to-t from-black/85 via-black/45 to-transparent space-y-2.5"
          >
            {floorStage === 'placed' && (
              <div className="max-w-2xl mx-auto flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setDragMode((m) => (m === 'move' ? 'rotate' : 'move'))}
                  className="min-h-[42px] px-3.5 py-2 rounded-xl bg-stone-900/90 backdrop-blur-md border border-white/20 text-white text-xs font-medium inline-flex items-center gap-1.5"
                >
                  {dragMode === 'move' ? (
                    <>
                      <Move className="w-3.5 h-3.5 text-emerald-400" />
                      <span>1-finger: Move</span>
                    </>
                  ) : (
                    <>
                      <RotateCw className="w-3.5 h-3.5 text-emerald-400" />
                      <span>1-finger: Rotate</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleResetRealSize}
                  className="min-h-[42px] px-3.5 py-2 rounded-xl bg-white/95 text-stone-900 text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-emerald-900" />
                  <span>Reset to real size</span>
                </button>

                <button
                  type="button"
                  onClick={handleRemovePlacedProduct}
                  className="min-h-[42px] px-3.5 py-2 rounded-xl bg-stone-900/90 backdrop-blur-md border border-white/20 text-white text-xs font-medium inline-flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5 text-amber-300" />
                  <span>Remove</span>
                </button>

                <button
                  type="button"
                  onClick={handleRescanFloor}
                  className="min-h-[42px] px-3.5 py-2 rounded-xl bg-stone-900/90 backdrop-blur-md border border-white/20 text-white text-xs font-medium inline-flex items-center gap-1.5"
                >
                  <ScanLine className="w-3.5 h-3.5" />
                  <span>Re-scan</span>
                </button>

                <button
                  type="button"
                  onClick={handleTakeScreenshot}
                  className="min-h-[42px] px-3.5 py-2 rounded-xl bg-emerald-900 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>Screenshot</span>
                </button>
              </div>
            )}

            {variants.length > 0 && isPlacedAndVisible && (
              <div className="max-w-2xl mx-auto flex items-center justify-center gap-1.5 overflow-x-auto pb-0.5">
                <Sparkles className="w-3.5 h-3.5 text-emerald-300 shrink-0 mr-1" />
                {variants.map((variant) => (
                  <button
                    key={variant}
                    type="button"
                    onClick={() => handleVariantChange(variant)}
                    className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                      selectedVariant === variant
                        ? 'bg-white text-stone-900'
                        : 'bg-stone-900/75 text-white/90 border border-white/15'
                    }`}
                  >
                    {variant}
                  </button>
                ))}
              </div>
            )}

            {/* Horizontal Furniture Selector Strip */}
            <div className="max-w-3xl mx-auto flex items-center gap-2 overflow-x-auto pb-1">
              {PRODUCTS.map((item) => {
                const active = item.id === selectedProduct.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectProductInAR(item)}
                    aria-pressed={active}
                    className={`min-h-[52px] px-2.5 py-1.5 rounded-xl flex items-center gap-2.5 shrink-0 transition-all border ${
                      active
                        ? 'bg-white text-stone-900 border-white shadow-md'
                        : 'bg-stone-950/75 text-white border-white/15 backdrop-blur-md hover:bg-stone-900'
                    }`}
                  >
                    <img
                      src={item.thumbnail}
                      alt={item.name}
                      referrerPolicy="no-referrer"
                      className="w-9 h-9 rounded-lg object-cover shrink-0 bg-stone-200"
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
                className="min-h-[52px] px-3.5 py-2 rounded-xl bg-stone-900/85 border border-white/20 text-white text-xs font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1.5"
              >
                <View className="w-4 h-4 text-emerald-400" />
                <span>3D Details</span>
              </button>
            </div>
          </div>
        )}

        {toastMessage && (
          <div
            role="status"
            className="pointer-events-none fixed top-28 left-1/2 -translate-x-1/2 z-40 bg-stone-950/90 text-white text-xs font-medium px-4 py-2 rounded-xl shadow-lg border border-white/15 inline-flex items-center gap-1.5"
          >
            <Check className="w-3.5 h-3.5 text-emerald-400" />
            <span>{toastMessage}</span>
          </div>
        )}
      </div>
    </div>
  );
}
