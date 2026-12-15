import React, { useState } from 'react';
import { usePWAInstall } from '../../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { canInstall, isInstalled, isIOS, promptInstall } = usePWAInstall();
  const [showIOSInstructions, setShowIOSInstructions] = useState(false);

  if (isInstalled || (!canInstall && !isIOS)) return null;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={canInstall ? promptInstall : () => setShowIOSInstructions(prev => !prev)}
        className="flex items-center gap-1.5 px-2.5 py-0.5 rounded border border-sky-500/60 bg-sky-900/50 hover:bg-sky-800 text-sky-100 text-xs font-medium cursor-pointer transition-colors"
      >
        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
        </svg>
        Install App
      </button>

      {showIOSInstructions && (
        <div className="absolute right-0 top-8 w-64 p-3 rounded-lg bg-slate-900 border border-slate-700 text-slate-100 text-xs shadow-xl z-[110]">
          <p className="font-semibold mb-1">Install Mealos Analytica on iOS</p>
          <p className="text-slate-300">
            Tap the Safari <strong>Share</strong> icon, then choose <strong>Add to Home Screen</strong> for full offline field use.
          </p>
          <button
            type="button"
            onClick={() => setShowIOSInstructions(false)}
            className="mt-2 text-sky-300 font-semibold cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
};
