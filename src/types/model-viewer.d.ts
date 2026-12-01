import type { DetailedHTMLProps, HTMLAttributes, RefObject } from 'react';

export type ARStatus =
  | 'not-presenting'
  | 'session-started'
  | 'object-placed'
  | 'failed';

export type ARTrackingStatus = 'tracking' | 'not-tracking';

export interface ModelViewerProgressEvent extends CustomEvent<{ totalProgress: number }> {}
export interface ModelViewerARStatusEvent extends CustomEvent<{ status: ARStatus }> {}
export interface ModelViewerARTrackingEvent extends CustomEvent<{ status: ARTrackingStatus }> {}

export interface ModelViewerElement extends HTMLElement {
  src?: string;
  iosSrc?: string;
  alt?: string;
  poster?: string;
  ar?: boolean;
  arModes?: string;
  arPlacement?: 'floor' | 'wall';
  arScale?: 'auto' | 'fixed';
  cameraControls?: boolean;
  shadowIntensity?: string | number;
  shadowSoftness?: string | number;
  environmentImage?: string;
  exposure?: string | number;
  toneMapping?: string;
  variantName: string | null;
  readonly availableVariants: string[];
  readonly canActivateAR: boolean;
  readonly loaded: boolean;
  scale: string;
  activateAR: () => Promise<void>;
  updateFraming: () => void;
  resetTurntableRotation?: () => void;
  getDimensions: () => { x: number; y: number; z: number };
  toBlob: (options?: { mimeType?: string; qualityArgument?: number; idealAspect?: boolean }) => Promise<Blob>;
  toDataURL: (type?: string, encoderOptions?: number) => string;
}

export interface ModelViewerAttributes
  extends DetailedHTMLProps<HTMLAttributes<ModelViewerElement>, ModelViewerElement> {
  ref?: RefObject<ModelViewerElement | null>;
  src?: string;
  'ios-src'?: string;
  alt?: string;
  poster?: string;
  ar?: boolean | string;
  'ar-modes'?: string;
  'ar-placement'?: 'floor' | 'wall';
  'ar-scale'?: 'auto' | 'fixed';
  'camera-controls'?: boolean | string;
  'shadow-intensity'?: string | number;
  'shadow-softness'?: string | number;
  'environment-image'?: string;
  'tone-mapping'?: string;
  'touch-action'?: string;
  'camera-orbit'?: string;
  'variant-name'?: string;
  'interaction-prompt'?: 'auto' | 'none';
  'disable-tap'?: boolean | string;
  scale?: string;
  loading?: 'auto' | 'lazy' | 'eager';
  reveal?: 'auto' | 'manual';
}

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'model-viewer': ModelViewerAttributes;
    }
  }
}
