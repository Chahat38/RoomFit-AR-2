import { useState } from 'react';
import { Check, Copy, Smartphone, X } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';

interface QRFallbackProps {
  url: string;
  productName?: string;
  mode?: 'modal' | 'inline';
  onClose?: () => void;
}

export function QRFallback({
  url,
  productName,
  mode = 'inline',
  onClose,
}: QRFallbackProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      setCopied(false);
    }
  };

  const content = (
    <div className="flex flex-col sm:flex-row items-center gap-5">
      <div className="p-3 bg-white rounded-xl border border-stone-200 shadow-xs shrink-0">
        <QRCodeSVG
          value={url}
          size={136}
          bgColor="#FFFFFF"
          fgColor="#18181B"
          level="M"
          includeMargin={false}
        />
      </div>

      <div className="flex-1 min-w-0 text-center sm:text-left">
        <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-900 mb-1">
          <Smartphone className="w-3.5 h-3.5" />
          <span>Open on your phone</span>
        </div>
        <h3 className="text-base font-semibold text-stone-900 leading-snug">
          {productName ? `Try ${productName} in AR` : 'Launch RoomFit AR on mobile'}
        </h3>
        <p className="text-sm text-stone-600 mt-1.5 leading-relaxed">
          Floor-tracking AR requires a smartphone camera. Scan this QR code with your iPhone (Safari) or Android phone (Chrome) to place it in your room at real scale.
        </p>

        <div className="mt-4 flex flex-wrap items-center justify-center sm:justify-start gap-2.5">
          <button
            type="button"
            onClick={handleCopy}
            className="min-h-[44px] px-4 py-2 rounded-xl border border-stone-300 bg-white text-stone-900 text-xs font-medium inline-flex items-center gap-2 hover:bg-stone-50 transition-colors focus-visible:outline-2 focus-visible:outline-emerald-900 whitespace-nowrap shrink-0"
          >
            {copied ? (
              <>
                <Check className="w-4 h-4 text-emerald-700" />
                <span>Link copied</span>
              </>
            ) : (
              <>
                <Copy className="w-4 h-4 text-stone-500" />
                <span>Copy mobile link</span>
              </>
            )}
          </button>
          <span className="text-xs text-stone-500">
            Works over HTTPS on iOS 12+ &amp; ARCore Android
          </span>
        </div>
      </div>
    </div>
  );

  if (mode === 'modal') {
    return (
      <div
        className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-stone-950/45 backdrop-blur-sm p-0 sm:p-4"
        role="dialog"
        aria-modal="true"
        aria-label="Open on phone QR code"
      >
        <div className="w-full sm:max-w-xl bg-white rounded-t-3xl sm:rounded-2xl shadow-xl border border-stone-200 p-6 relative">
          <div className="w-10 h-1.5 bg-stone-200 rounded-full mx-auto mb-5 sm:hidden" aria-hidden="true" />
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close QR modal"
              className="min-h-[44px] min-w-[44px] absolute top-3 right-3 flex items-center justify-center rounded-xl text-stone-500 hover:text-stone-900 hover:bg-stone-100 transition-colors focus-visible:outline-2 focus-visible:outline-emerald-900"
            >
              <X className="w-5 h-5" />
            </button>
          )}
          {content}
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl bg-[#F3F1EC] border border-stone-200/80 p-5">
      {content}
    </div>
  );
}
