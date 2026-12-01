import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  Check,
  Maximize2,
  RotateCcw,
  Ruler,
  ScanLine,
  Sparkles,
} from 'lucide-react';
import {
  formatDimensionsMeters,
  formatPrice,
  type Product,
} from '../data/products';
import type {
  ARStatus,
  ARTrackingStatus,
  ModelViewerARStatusEvent,
  ModelViewerARTrackingEvent,
  ModelViewerElement,
  ModelViewerProgressEvent,
} from '../types/model-viewer';
import type { DeviceCapabilities } from '../utils/device';
import { ARButton } from './ARButton';
import { QRFallback } from './QRFallback';

interface ProductViewerProps {
  product: Product;
  capabilities: DeviceCapabilities;
  onBack: () => void;
}

type ARStage = 'idle' | 'scanning-floor' | 'floor-detected' | 'placed';

function getSwatchColor(variantName: string, hintMap?: Record<string, string>): string {
  const lower = variantName.toLowerCase();
  if (hintMap) {
    for (const [key, hex] of Object.entries(hintMap)) {
      if (lower.includes(key.toLowerCase())) return hex;
    }
  }
  if (lower.includes('black') || lower.includes('charcoal')) return '#27272A';
  if (lower.includes('navy') || lower.includes('blue')) return '#253B59';
  if (lower.includes('peacock') || lower.includes('teal')) return '#1E5B63';
  if (lower.includes('mango') || lower.includes('orange')) return '#D97724';
  if (lower.includes('olive') || lower.includes('green') || lower.includes('emerald')) return '#24523A';
  if (lower.includes('walnut') || lower.includes('leather') || lower.includes('brown')) return '#5C3B24';
  if (lower.includes('oak') || lower.includes('ash') || lower.includes('linen') || lower.includes('champagne'))
    return '#D4C3AA';
  if (lower.includes('red') || lower.includes('burgundy')) return '#8F2D2D';
  return '#A8A29E';
}

export function ProductViewer({ product, capabilities, onBack }: ProductViewerProps) {
  const modelViewerRef = useRef<ModelViewerElement | null>(null);

  const [loadProgress, setLoadProgress] = useState<number>(0);
  const [isLoaded, setIsLoaded] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<boolean>(false);

  const [variants, setVariants] = useState<string[]>([]);
  const [selectedVariant, setSelectedVariant] = useState<string | null>(null);

  const [canActivateAR, setCanActivateAR] = useState<boolean>(false);
  const [arStage, setArStage] = useState<ARStage>('idle');
  const [arScaleMode, setArScaleMode] = useState<'auto' | 'fixed'>('auto');
  const [scaleResetFeedback, setScaleResetFeedback] = useState<boolean>(false);

  const [unsupportedNotice, setUnsupportedNotice] = useState<string | null>(null);
  const [showQRModal, setShowQRModal] = useState<boolean>(false);
  const [screenshotToast, setScreenshotToast] = useState<string | null>(null);

  const shareUrl = useMemo(() => {
    if (typeof window === 'undefined') return '';
    const url = new URL(window.location.href);
    url.searchParams.set('product', product.id);
    return url.toString();
  }, [product.id]);

  // Reset state cleanly when switching products
  useEffect(() => {
    setLoadProgress(0);
    setIsLoaded(false);
    setLoadError(false);
    setVariants([]);
    setSelectedVariant(null);
    setArStage('idle');
    setArScaleMode('auto');
    setUnsupportedNotice(null);
    setScreenshotToast(null);
  }, [product.id]);

  // Wire <model-viewer> DOM events: progress, load, error, ar-status, ar-tracking
  useEffect(() => {
    const el = modelViewerRef.current;
    if (!el) return;

    let floorDetectTimer: number | undefined;

    const handleProgress = (evt: Event) => {
      const e = evt as ModelViewerProgressEvent;
      const pct = Math.round((e.detail?.totalProgress ?? 0) * 100);
      setLoadProgress(pct);
    };

    const handleLoad = () => {
      setLoadProgress(100);
      setIsLoaded(true);
      setLoadError(false);
      setCanActivateAR(Boolean(el.canActivateAR));

      const available = el.availableVariants || [];
      setVariants(available);
      if (available.length > 0) {
        const current = el.variantName ?? available[0];
        el.variantName = current;
        setSelectedVariant(current);
      }
    };

    const handleError = () => {
      setLoadError(true);
      setIsLoaded(true);
    };

    const handleARStatus = (evt: Event) => {
      const e = evt as ModelViewerARStatusEvent;
      const status: ARStatus = e.detail?.status;

      window.clearTimeout(floorDetectTimer);

      if (status === 'session-started') {
        // Camera opened; furniture MUST NOT be placed until a floor plane is detected
        setArStage('scanning-floor');
      } else if (status === 'object-placed') {
        setArStage('placed');
      } else if (status === 'failed') {
        setArStage('idle');
        setUnsupportedNotice(
          'AR session could not start on this browser. You can continue inspecting the 3D model below.'
        );
      } else {
        setArStage('idle');
      }
    };

    const handleARTracking = (evt: Event) => {
      const e = evt as ModelViewerARTrackingEvent;
      const tracking: ARTrackingStatus = e.detail?.status;

      setArStage((prev) => {
        if (prev === 'placed') return prev;
        if (tracking === 'tracking') return 'floor-detected';
        if (tracking === 'not-tracking') return 'scanning-floor';
        return prev;
      });
    };

    el.addEventListener('progress', handleProgress);
    el.addEventListener('load', handleLoad);
    el.addEventListener('error', handleError);
    el.addEventListener('ar-status', handleARStatus);
    el.addEventListener('ar-tracking', handleARTracking);

    // Check capability shortly after custom element upgrade
    const capCheck = window.setTimeout(() => {
      if (modelViewerRef.current) {
        setCanActivateAR(Boolean(modelViewerRef.current.canActivateAR));
      }
    }, 300);

    return () => {
      window.clearTimeout(capCheck);
      window.clearTimeout(floorDetectTimer);
      el.removeEventListener('progress', handleProgress);
      el.removeEventListener('load', handleLoad);
      el.removeEventListener('error', handleError);
      el.removeEventListener('ar-status', handleARStatus);
      el.removeEventListener('ar-tracking', handleARTracking);
    };
  }, [product.id]);

  const handleVariantChange = (variant: string) => {
    setSelectedVariant(variant);
    if (modelViewerRef.current) {
      modelViewerRef.current.variantName = variant;
    }
  };

  const handleResetRealSize = () => {
    const el = modelViewerRef.current;
    if (el) {
      el.scale = '1 1 1';
      el.updateFraming();
    }
    setArScaleMode('fixed');
    setScaleResetFeedback(true);
    window.setTimeout(() => {
      setScaleResetFeedback(false);
    }, 1800);
  };

  const handleToggleAutoScale = () => {
    setArScaleMode((prev) => (prev === 'auto' ? 'fixed' : 'auto'));
  };

  const handleTakeScreenshot = async () => {
    const el = modelViewerRef.current;
    if (!el || typeof el.toBlob !== 'function') return;

    try {
      const blob = await el.toBlob({ mimeType: 'image/png', idealAspect: true });
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = `${product.id}-roomfit-preview.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(blobUrl);

      setScreenshotToast('Screenshot saved');
      window.setTimeout(() => setScreenshotToast(null), 2400);
    } catch {
      setScreenshotToast('Screenshot is unavailable in this view');
      window.setTimeout(() => setScreenshotToast(null), 2400);
    }
  };

  const arInstructionText = useMemo(() => {
    if (arStage === 'floor-detected') return 'Floor detected, tap to place';
    if (arStage === 'placed') return 'Drag to move, twist to rotate';
    return 'Point your camera at the floor and move your phone slowly';
  }, [arStage]);

  const dimensionsLabel = formatDimensionsMeters(product.dimensions);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-12 pt-4 sm:pt-6">
      {/* Back navigation */}
      <div className="mb-4 sm:mb-6 flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] -ml-2 px-3 py-2 rounded-xl inline-flex items-center gap-2 text-sm font-medium text-stone-700 hover:text-stone-900 hover:bg-stone-200/60 transition-colors focus-visible:outline-2 focus-visible:outline-emerald-900"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to catalog</span>
        </button>

        <span className="text-xs text-stone-500 font-mono tabular-nums">
          Scale 1:1 · {dimensionsLabel}
        </span>
      </div>

      {/* Main 2-column responsive layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-10 items-start">
        {/* Left: Interactive 3D & AR Viewport */}
        <div className="lg:col-span-7">
          <div className="relative aspect-[4/3] sm:aspect-[16/12] w-full rounded-2xl overflow-hidden bg-[#EFECE6] border border-stone-200/80 shadow-xs">
            {/* Loading Skeleton + Progress Bar while 3D GLB loads */}
            {!isLoaded && (
              <div
                className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-[#F3F1EC] p-6"
                aria-live="polite"
              >
                <div className="w-3/4 max-w-xs space-y-4 text-center">
                  <div className="w-16 h-16 mx-auto rounded-2xl bg-stone-200/90 animate-pulse" />
                  <div className="space-y-2">
                    <p className="text-sm font-medium text-stone-800">
                      Loading 3D furniture model
                    </p>
                    <p className="text-xs font-mono text-stone-500 tabular-nums">
                      {loadProgress}%
                    </p>
                  </div>
                  <div className="w-full h-1.5 bg-stone-200 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-emerald-900 transition-all duration-150 ease-out"
                      style={{ width: `${Math.max(loadProgress, 6)}%` }}
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Error Fallback */}
            {loadError && (
              <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-[#F3F1EC] p-6 text-center">
                <AlertTriangle className="w-8 h-8 text-amber-700 mb-2" />
                <p className="text-sm font-semibold text-stone-900">
                  3D model failed to load
                </p>
                <p className="text-xs text-stone-600 mt-1 max-w-xs">
                  Check your connection or verify the model URL in src/data/products.ts.
                </p>
              </div>
            )}

            {/* Google <model-viewer> Web Component */}
            <model-viewer
              ref={modelViewerRef}
              src={product.glbUrl}
              ios-src={product.usdzUrl}
              poster={product.thumbnail}
              alt={`${product.name} in 3D`}
              ar
              ar-modes="webxr scene-viewer quick-look"
              ar-placement="floor"
              ar-scale={arScaleMode}
              camera-controls
              shadow-intensity="1"
              shadow-softness="0.85"
              environment-image="neutral"
              tone-mapping="commerce"
              touch-action="pan-y"
              interaction-prompt="auto"
              loading="eager"
            >
              {/* Studio 3D overlay controls (hidden inside live WebXR AR camera feed) */}
              <div className="studio-only-overlay pointer-events-none absolute inset-x-0 top-0 p-3 sm:p-4 flex items-start justify-between gap-2">
                <div className="bg-white/90 backdrop-blur-md border border-stone-200/80 rounded-lg px-3 py-1.5 text-xs text-stone-700 shadow-xs">
                  Drag to orbit · Pinch to zoom
                </div>

                <button
                  type="button"
                  onClick={handleTakeScreenshot}
                  disabled={!isLoaded || loadError}
                  className="pointer-events-auto min-h-[40px] px-3 py-1.5 rounded-lg bg-white/90 backdrop-blur-md border border-stone-200/80 text-xs font-medium text-stone-800 inline-flex items-center gap-1.5 shadow-xs hover:bg-white transition-colors disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-emerald-900"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>Take screenshot</span>
                </button>
              </div>

              {/* WebXR DOM Overlay HUD (active ONLY inside live AR camera session) */}
              <div className="ar-hud-overlay pointer-events-none absolute inset-0 flex-col justify-between p-4 sm:p-6">
                {/* Top AR Instruction & Real-World Dimensions */}
                <div className="flex flex-col items-center gap-2.5 pt-2">
                  <div className="bg-stone-950/80 backdrop-blur-md text-white px-4 py-2.5 rounded-xl shadow-lg max-w-sm text-center border border-white/15">
                    <div className="flex items-center justify-center gap-2 text-sm font-medium">
                      <ScanLine className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span>{arInstructionText}</span>
                    </div>
                  </div>

                  {/* Real dimensions label inside AR mode */}
                  <div className="bg-white/90 backdrop-blur-md text-stone-900 px-3 py-1.5 rounded-lg shadow-sm border border-stone-200/70 inline-flex items-center gap-1.5 text-xs font-mono tabular-nums">
                    <Ruler className="w-3.5 h-3.5 text-emerald-900" />
                    <span>{dimensionsLabel}</span>
                  </div>
                </div>

                {/* Center Floor Detection Reticle Guide (before object placement) */}
                {arStage !== 'placed' && (
                  <div className="flex items-center justify-center my-auto">
                    <div
                      className={`reticle-ring w-32 h-32 rounded-full border-2 flex items-center justify-center transition-colors ${
                        arStage === 'floor-detected'
                          ? 'border-emerald-400 bg-emerald-400/15'
                          : 'border-white/75 border-dashed bg-black/10'
                      }`}
                    >
                      <div
                        className={`w-2.5 h-2.5 rounded-full ${
                          arStage === 'floor-detected' ? 'bg-emerald-400' : 'bg-white/80'
                        }`}
                      />
                    </div>
                  </div>
                )}

                {/* Bottom AR Action Bar */}
                <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-2.5 pb-4">
                  <button
                    type="button"
                    onClick={handleResetRealSize}
                    className="min-h-[44px] px-4 py-2.5 rounded-xl bg-white/95 backdrop-blur-md text-stone-900 text-xs font-semibold inline-flex items-center gap-1.5 shadow-lg border border-stone-200 active:scale-95 transition-transform"
                  >
                    <RotateCcw className="w-4 h-4 text-emerald-900" />
                    <span>{scaleResetFeedback ? 'Reset to 1:1 scale' : 'Reset to real size'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleTakeScreenshot}
                    className="min-h-[44px] px-4 py-2.5 rounded-xl bg-stone-900/90 backdrop-blur-md text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-lg border border-white/15 active:scale-95 transition-transform"
                  >
                    <Camera className="w-4 h-4" />
                    <span>Take screenshot</span>
                  </button>
                </div>
              </div>
            </model-viewer>

            {screenshotToast && (
              <div
                role="status"
                className="absolute bottom-3 left-1/2 -translate-x-1/2 z-30 bg-stone-900 text-white text-xs font-medium px-3.5 py-2 rounded-lg shadow-lg inline-flex items-center gap-1.5"
              >
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                <span>{screenshotToast}</span>
              </div>
            )}
          </div>

          {/* Mobile-only prominent AR CTA directly beneath 3D preview */}
          <div className="mt-4 lg:hidden">
            <ARButton
              modelViewerRef={modelViewerRef}
              canActivateAR={canActivateAR}
              isModelLoaded={isLoaded}
              capabilities={capabilities}
              onShowQR={() => setShowQRModal(true)}
              onARUnsupported={(msg) => setUnsupportedNotice(msg)}
            />
          </div>

          {/* 3-stage AR workflow quick reference strip */}
          <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="rounded-xl bg-white border border-stone-200/80 p-3">
              <p className="font-mono text-[11px] text-stone-400 tabular-nums">01. Scan floor</p>
              <p className="text-xs text-stone-700 mt-0.5 leading-relaxed">
                Point your camera at the floor and move your phone slowly
              </p>
            </div>
            <div className="rounded-xl bg-white border border-stone-200/80 p-3">
              <p className="font-mono text-[11px] text-stone-400 tabular-nums">02. Surface lock</p>
              <p className="text-xs text-stone-700 mt-0.5 leading-relaxed">
                Floor detected, tap to place at true meter scale
              </p>
            </div>
            <div className="rounded-xl bg-white border border-stone-200/80 p-3">
              <p className="font-mono text-[11px] text-stone-400 tabular-nums">03. Fine-tune</p>
              <p className="text-xs text-stone-700 mt-0.5 leading-relaxed">
                Drag to move, twist to rotate, or reset to real size
              </p>
            </div>
          </div>
        </div>

        {/* Right: Contiguous Product Specification & AR Action Module */}
        <div className="lg:col-span-5 space-y-6">
          <div className="bg-white rounded-2xl border border-stone-200/80 p-5 sm:p-6 shadow-xs space-y-5">
            <div>
              <div className="flex items-center gap-2 text-xs text-stone-500 mb-1.5">
                <span>{product.category}</span>
                <span aria-hidden="true">·</span>
                <span>{product.material}</span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-semibold text-stone-900 tracking-tight leading-tight text-balance">
                {product.name}
              </h1>
              <p className="text-xl font-semibold text-stone-900 font-mono tabular-nums mt-2">
                {formatPrice(product.price)}
              </p>
            </div>

            <p className="text-sm sm:text-[15px] text-stone-600 leading-relaxed">
              {product.description}
            </p>

            {/* Real-World Dimensions */}
            <div className="rounded-xl bg-[#F8F7F4] border border-stone-200/70 p-4">
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-semibold text-stone-900 inline-flex items-center gap-1.5">
                  <Ruler className="w-3.5 h-3.5 text-emerald-900" />
                  <span>Real-world dimensions (1:1 AR)</span>
                </span>
                <span className="text-[11px] text-stone-500 font-mono">Meters</span>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div className="bg-white rounded-lg border border-stone-200/70 p-2.5">
                  <span className="block text-[11px] text-stone-500">Width</span>
                  <span className="text-sm font-semibold font-mono tabular-nums text-stone-900">
                    {product.dimensions.width.toFixed(2)} m
                  </span>
                </div>
                <div className="bg-white rounded-lg border border-stone-200/70 p-2.5">
                  <span className="block text-[11px] text-stone-500">Depth</span>
                  <span className="text-sm font-semibold font-mono tabular-nums text-stone-900">
                    {product.dimensions.depth.toFixed(2)} m
                  </span>
                </div>
                <div className="bg-white rounded-lg border border-stone-200/70 p-2.5">
                  <span className="block text-[11px] text-stone-500">Height</span>
                  <span className="text-sm font-semibold font-mono tabular-nums text-stone-900">
                    {product.dimensions.height.toFixed(2)} m
                  </span>
                </div>
              </div>
            </div>

            {/* Color / Material Variant Selector (when supported by the glTF model) */}
            {variants.length > 0 && (
              <div className="space-y-2.5 pt-1">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-stone-900 inline-flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-emerald-900" />
                    <span>Place model in a different color</span>
                  </span>
                  {selectedVariant && (
                    <span className="text-xs text-stone-600">{selectedVariant}</span>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {variants.map((variant) => {
                    const active = selectedVariant === variant;
                    const swatch = getSwatchColor(variant, product.variantSwatchColors);
                    return (
                      <button
                        key={variant}
                        type="button"
                        onClick={() => handleVariantChange(variant)}
                        className={`min-h-[44px] px-3.5 py-2 rounded-xl border text-xs font-medium inline-flex items-center gap-2 transition-all focus-visible:outline-2 focus-visible:outline-emerald-900 ${
                          active
                            ? 'border-stone-900 bg-stone-900 text-white shadow-xs'
                            : 'border-stone-200 bg-white text-stone-800 hover:border-stone-400'
                        }`}
                      >
                        <span
                          className="w-3.5 h-3.5 rounded-full border border-black/15 shrink-0"
                          style={{ backgroundColor: swatch }}
                          aria-hidden="true"
                        />
                        <span>{variant}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* AR Scale Lock & Reset to Real Size controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-stone-100">
              <button
                type="button"
                onClick={handleToggleAutoScale}
                className="min-h-[44px] px-3 py-2 rounded-lg text-xs font-medium text-stone-700 hover:bg-stone-100 inline-flex items-center gap-1.5 transition-colors"
              >
                <Maximize2 className="w-3.5 h-3.5 text-stone-500" />
                <span>
                  AR pinch scale: {arScaleMode === 'auto' ? 'Allowed' : 'Locked 1:1'}
                </span>
              </button>

              <button
                type="button"
                onClick={handleResetRealSize}
                className="min-h-[44px] px-3 py-2 rounded-lg text-xs font-medium text-emerald-900 hover:bg-emerald-50 inline-flex items-center gap-1.5 transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{scaleResetFeedback ? 'Reset to 1:1 size' : 'Reset to real size'}</span>
              </button>
            </div>

            {/* Desktop Primary CTA: View in your room */}
            <div className="hidden lg:block">
              <ARButton
                modelViewerRef={modelViewerRef}
                canActivateAR={canActivateAR}
                isModelLoaded={isLoaded}
                capabilities={capabilities}
                onShowQR={() => setShowQRModal(true)}
                onARUnsupported={(msg) => setUnsupportedNotice(msg)}
              />
            </div>

            {/* Friendly unsupported device fallback message */}
            {unsupportedNotice && (
              <div
                role="status"
                className="rounded-xl bg-stone-100 border border-stone-200 p-4 text-sm text-stone-700 leading-relaxed"
              >
                <p className="font-semibold text-stone-900 mb-1">
                  AR camera mode unavailable here
                </p>
                <p>{unsupportedNotice}</p>
              </div>
            )}
          </div>

          {/* Desktop QR Code Fallback Card */}
          {capabilities.isDesktop && (
            <QRFallback url={shareUrl} productName={product.name} mode="inline" />
          )}
        </div>
      </div>

      {showQRModal && (
        <QRFallback
          url={shareUrl}
          productName={product.name}
          mode="modal"
          onClose={() => setShowQRModal(false)}
        />
      )}
    </div>
  );
}
