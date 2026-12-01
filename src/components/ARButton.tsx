import { useState } from 'react';
import { AlertCircle, Camera, QrCode, RefreshCw, View } from 'lucide-react';
import type { ModelViewerElement } from '../types/model-viewer';
import { ensureCameraPermission, type DeviceCapabilities } from '../utils/device';

interface ARButtonProps {
  modelViewerRef: React.RefObject<ModelViewerElement | null>;
  canActivateAR: boolean;
  isModelLoaded: boolean;
  capabilities: DeviceCapabilities;
  onShowQR: () => void;
  onARUnsupported: (reason: string) => void;
}

export function ARButton({
  modelViewerRef,
  canActivateAR,
  isModelLoaded,
  capabilities,
  onShowQR,
  onARUnsupported,
}: ARButtonProps) {
  const [checking, setChecking] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const launchAR = async () => {
    setCameraError(null);

    if (!capabilities.isSecureContext) {
      onARUnsupported(
        'Camera and AR floor tracking require an HTTPS connection. Switch to HTTPS or continue using the 3D viewer below.'
      );
      return;
    }

    if (capabilities.isDesktop) {
      onShowQR();
      return;
    }

    const viewer = modelViewerRef.current;
    if (!viewer) return;

    // On mobile browsers where neither WebXR, Scene Viewer, nor Quick Look is available:
    if (!canActivateAR && !capabilities.isIOS && !capabilities.isAndroid) {
      onARUnsupported(
        'AR placement is not supported in this browser. You can still rotate and inspect the piece in 3D.'
      );
      return;
    }

    setChecking(true);
    try {
      // Request camera access explicitly on Android/WebXR browsers so denied states
      // present a clear explanation and a one-tap retry button.
      if (!capabilities.isIOS) {
        const perm = await ensureCameraPermission();
        if (perm.status === 'denied') {
          setCameraError(perm.message);
          return;
        }
        if (perm.status === 'unavailable') {
          onARUnsupported(perm.message);
          return;
        }
      }

      if (viewer.canActivateAR) {
        await viewer.activateAR();
      } else {
        onARUnsupported(
          'Your browser does not support AR floor tracking. Open this page in Safari on iPhone or Chrome on Android, or inspect the 3D preview.'
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/permission|notallowed|denied/i.test(msg)) {
        setCameraError(
          'Camera permission was denied. Enable camera access in your browser settings and tap Retry.'
        );
      } else {
        onARUnsupported(
          'Unable to start AR mode on this device. You can continue rotating the 3D model.'
        );
      }
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="space-y-3">
      <button
        type="button"
        onClick={launchAR}
        disabled={checking || (!isModelLoaded && !capabilities.isDesktop)}
        className="w-full min-h-[54px] px-6 py-3.5 rounded-xl bg-emerald-950 text-white font-medium text-base inline-flex items-center justify-center gap-2.5 shadow-sm hover:bg-emerald-900 active:scale-[0.99] disabled:opacity-55 disabled:cursor-not-allowed transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-900"
      >
        {capabilities.isDesktop ? (
          <>
            <QrCode className="w-5 h-5 shrink-0" />
            <span>View in your room (Scan QR)</span>
          </>
        ) : (
          <>
            <View className="w-5 h-5 shrink-0" />
            <span>
              {checking
                ? 'Opening camera...'
                : isModelLoaded
                ? 'View in your room'
                : 'Preparing 3D model...'}
            </span>
          </>
        )}
      </button>

      {cameraError && (
        <div
          role="alert"
          className="rounded-xl bg-amber-50 border border-amber-200 p-4 text-sm text-amber-950 space-y-3"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Camera permission needed</p>
              <p className="text-amber-900/90 mt-0.5 leading-relaxed">{cameraError}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={launchAR}
            className="min-h-[44px] px-4 py-2 rounded-lg bg-amber-900 text-white text-xs font-medium inline-flex items-center gap-2 hover:bg-amber-800 transition-colors focus-visible:outline-2 focus-visible:outline-amber-900"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Retry camera access</span>
          </button>
        </div>
      )}

      {!capabilities.isDesktop && !cameraError && (
        <p className="text-xs text-stone-500 flex items-center gap-1.5">
          <Camera className="w-3.5 h-3.5 shrink-0 text-stone-400" />
          <span>Requires floor scan before placement at 1:1 scale.</span>
        </p>
      )}
    </div>
  );
}
