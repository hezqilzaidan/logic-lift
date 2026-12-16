'use client';

import type { ReactNode } from 'react';
import { TriangleAlert } from 'lucide-react';
import { TopBar } from '@/components/shell/TopBar';
import { Tour } from '@/components/shell/Tour';
import { ICON } from '@/components/ui';
import { useStudio } from '@/lib/store';

export default function StudioLayout({ children }: { children: ReactNode }) {
  const { ready, t, engineError } = useStudio();
  return (
    <div className="print-flow flex h-dvh flex-col">
      <TopBar />
      {ready && engineError && (
        <p role="alert" className="no-print flex items-start gap-2 border-b border-line bg-critical-soft px-6 py-2.5 text-[13px] leading-5 text-critical-ink">
          <TriangleAlert {...ICON} className="mt-0.5 shrink-0" />
          {t.shell.engineError(engineError)}
        </p>
      )}
      <main className="print-flow min-h-0 flex-1">{ready ? children : <p className="sr-only">{t.shell.loading}</p>}</main>
      <Tour />
    </div>
  );
}
