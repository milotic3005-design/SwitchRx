'use client';

import { useEffect, useRef, useState } from 'react';
import { ExternalLink } from 'lucide-react';

// The Vancomycin OPAT AUC Workbench is a self-contained page (its own React build, styles and math),
// served as-is from public/tools. It is shown here in a frame so its calculations stay exactly as
// supplied. The page runs entirely in the browser and stores nothing.
const WORKBENCH_SRC = '/tools/vancomycin-opat-workbench.html';

export function VancomycinWorkbench() {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(1400);

  // The page is served from this site, so the frame can be sized to its content and grow as
  // sections open, without an inner scroll bar.
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    let observer: ResizeObserver | null = null;

    const fit = () => {
      const doc = frame.contentDocument;
      if (!doc?.documentElement) return;
      setHeight(Math.max(600, doc.documentElement.scrollHeight));
    };
    const attach = () => {
      observer?.disconnect();
      const doc = frame.contentDocument;
      if (!doc?.body) return;
      observer = new ResizeObserver(fit);
      observer.observe(doc.body);
      fit();
    };

    frame.addEventListener('load', attach);
    if (frame.contentDocument?.readyState === 'complete') attach();
    return () => {
      frame.removeEventListener('load', attach);
      observer?.disconnect();
    };
  }, []);

  return (
    <div className="space-y-3 animate-in fade-in duration-300">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] text-slate-400">
          AUC₂₄/MIC 400–600 per ASHP/IDSA 2020: empiric, two-level and continuous-infusion modes. Two-level draw
          times are entered as <span className="text-slate-200 font-medium">hours from the start</span> of the infusion.
        </p>
        <a
          href={WORKBENCH_SRC}
          target="_blank"
          rel="noopener"
          className="inline-flex items-center gap-1.5 rounded-full border border-white/15 px-3 py-1.5 text-[12px] font-medium text-slate-300 hover:bg-white/10 hover:text-white transition-colors"
        >
          Open full page <ExternalLink className="w-3.5 h-3.5" />
        </a>
      </div>
      <iframe
        ref={frameRef}
        src={WORKBENCH_SRC}
        title="Vancomycin OPAT AUC Workbench"
        className="w-full rounded-xl border border-white/10 bg-white"
        style={{ height }}
      />
    </div>
  );
}
