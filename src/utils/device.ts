export interface DeviceCapabilities {
  isIOS: boolean;
  isAndroid: boolean;
  isMobile: boolean;
  isDesktop: boolean;
  isSecureContext: boolean;
  hasWebXRSupport: boolean;
}

export async function detectDeviceCapabilities(): Promise<DeviceCapabilities> {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const platform = typeof navigator !== 'undefined' ? navigator.platform : '';
  const maxTouchPoints = typeof navigator !== 'undefined' ? navigator.maxTouchPoints || 0 : 0;

  const isIPadOS = platform === 'MacIntel' && maxTouchPoints > 1;
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || isIPadOS;
  const isAndroid = /Android/i.test(ua);
  const isMobile = isIOS || isAndroid || /Mobi|Mobile/i.test(ua);
  const isDesktop = !isMobile;

  const isSecureContext =
    typeof window !== 'undefined'
      ? window.isSecureContext || window.location.protocol === 'https:'
      : true;

  let hasWebXRSupport = false;
  const xr = typeof navigator !== 'undefined'
    ? (navigator as Navigator & { xr?: { isSessionSupported?: (mode: string) => Promise<boolean> } }).xr
    : undefined;
  if (xr?.isSessionSupported) {
    try {
      hasWebXRSupport = await xr.isSessionSupported('immersive-ar');
    } catch {
      hasWebXRSupport = false;
    }
  }

  return {
    isIOS,
    isAndroid,
    isMobile,
    isDesktop,
    isSecureContext,
    hasWebXRSupport,
  };
}

export type CameraPermissionResult =
  | { status: 'granted' }
  | { status: 'denied'; message: string }
  | { status: 'unavailable'; message: string };

/**
 * Checks/requests camera permission prior to WebXR AR launch so denied states
 * surface an explicit, helpful message and a one-tap retry action.
 */
export async function ensureCameraPermission(): Promise<CameraPermissionResult> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return { status: 'granted' }; // Let native Scene Viewer / Quick Look handle camera on iOS/older Android
  }

  try {
    if (navigator.permissions?.query) {
      const perm = await navigator.permissions.query({ name: 'camera' as PermissionName });
      if (perm.state === 'denied') {
        return {
          status: 'denied',
          message:
            'Camera access is currently blocked in your browser settings. Enable camera permission for this site to detect your floor in AR.',
        };
      }
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
      audio: false,
    });
    stream.getTracks().forEach((track) => track.stop());
    return { status: 'granted' };
  } catch (err) {
    const errorName = err instanceof DOMException ? err.name : '';
    if (errorName === 'NotAllowedError' || errorName === 'PermissionDeniedError') {
      return {
        status: 'denied',
        message:
          'Camera permission was denied. Allow camera access when prompted or update site permissions, then tap Retry.',
      };
    }
    if (errorName === 'NotFoundError' || errorName === 'DevicesNotFoundError') {
      return {
        status: 'unavailable',
        message: 'No rear camera was detected on this device. You can continue inspecting the piece in 3D.',
      };
    }
    return { status: 'granted' };
  }
}
