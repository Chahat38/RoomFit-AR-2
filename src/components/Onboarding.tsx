import { Move, ScanLine, Sofa, X } from 'lucide-react';

interface OnboardingProps {
  open: boolean;
  onClose: () => void;
}

const STEPS = [
  {
    number: '01',
    title: 'Choose a piece',
    description: 'Browse our collection and rotate any item in 3D at true meter scale.',
    icon: Sofa,
  },
  {
    number: '02',
    title: 'Scan your floor',
    description: 'Point your phone camera at the floor and move slowly until a surface is found.',
    icon: ScanLine,
  },
  {
    number: '03',
    title: 'Place & adjust',
    description: 'Tap to drop it at 1:1 real size, drag to move, and twist with two fingers.',
    icon: Move,
  },
];

export function Onboarding({ open, onClose }: OnboardingProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-stone-950/45 backdrop-blur-sm p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-title"
    >
      <div className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl shadow-xl border border-stone-200/80 p-6 sm:p-7">
        <div className="w-10 h-1.5 bg-stone-200 rounded-full mx-auto mb-5 sm:hidden" aria-hidden="true" />

        <div className="flex items-start justify-between gap-4 mb-5">
          <div>
            <p className="text-xs font-medium text-emerald-900 mb-1">How it works</p>
            <h2 id="onboarding-title" className="text-xl font-semibold text-stone-900 tracking-tight">
              Preview furniture at true scale
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close guide"
            className="min-h-[44px] min-w-[44px] -mr-2 -mt-2 flex items-center justify-center rounded-xl text-stone-500 hover:text-stone-900 hover:bg-stone-100 transition-colors focus-visible:outline-2 focus-visible:outline-emerald-900"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <ol className="space-y-4 mb-6">
          {STEPS.map((step) => {
            const Icon = step.icon;
            return (
              <li
                key={step.number}
                className="flex items-start gap-4 p-3.5 rounded-xl bg-[#F8F7F4] border border-stone-200/60"
              >
                <div className="w-10 h-10 rounded-lg bg-white border border-stone-200 flex items-center justify-center shrink-0 text-emerald-900">
                  <Icon className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-baseline gap-2">
                    <span className="font-mono text-xs text-stone-400 tabular-nums">{step.number}.</span>
                    <h3 className="text-sm font-semibold text-stone-900">{step.title}</h3>
                  </div>
                  <p className="text-sm text-stone-600 mt-0.5 leading-relaxed">{step.description}</p>
                </div>
              </li>
            );
          })}
        </ol>

        <button
          type="button"
          onClick={onClose}
          className="w-full min-h-[48px] px-6 py-3 rounded-xl bg-stone-900 text-white text-sm font-medium hover:bg-stone-800 active:scale-[0.99] transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-900"
        >
          Start exploring
        </button>
      </div>
    </div>
  );
}
