'use client';

import { useRouter } from 'next/navigation';
import { X } from 'lucide-react';
import { Button, ICON, IconButton, cx } from '@/components/ui';
import { useStudio } from '@/lib/store';
import { STEPS } from './steps';

/** A small card in the corner that walks the four steps. It never blocks the page behind it. */
export function Tour() {
  const { t, tourStep, setTourStep } = useStudio();
  const router = useRouter();
  const item = tourStep === null ? undefined : t.tour.items[tourStep];
  if (tourStep === null || !item) return null;

  const last = tourStep === STEPS.length - 1;
  const go = (step: number) => {
    setTourStep(step);
    router.push(STEPS[step].href);
  };

  return (
    <aside
      role="dialog"
      aria-label={t.shell.tour}
      aria-live="polite"
      className="no-print fixed bottom-4 right-4 z-50 w-[min(22rem,calc(100vw-2rem))] rounded-lg border border-line bg-canvas p-4 shadow-pop"
    >
      <div className="flex items-start justify-between gap-2">
        <p className="pt-1 text-xs font-medium text-ink-3">{t.tour.step(tourStep + 1, STEPS.length)}</p>
        <IconButton label={t.tour.skip} onClick={() => setTourStep(null)} className="-mr-1.5 -mt-1.5">
          <X {...ICON} />
        </IconButton>
      </div>
      <h2 className="text-sm font-semibold">{item.title}</h2>
      <p className="mt-1.5 text-[13px] leading-5 text-ink-2">{item.body}</p>
      <div className="mt-4 flex items-center justify-between">
        <div className="flex gap-1" aria-hidden="true">
          {STEPS.map((step, index) => (
            <span key={step.id} className={cx('h-1 w-4 rounded-full', index <= tourStep ? 'bg-primary' : 'bg-line')} />
          ))}
        </div>
        <div className="flex gap-2">
          {tourStep > 0 && (
            <Button size="sm" variant="ghost" onClick={() => go(tourStep - 1)}>
              {t.tour.back}
            </Button>
          )}
          <Button size="sm" onClick={() => (last ? setTourStep(null) : go(tourStep + 1))}>
            {last ? t.tour.done : t.tour.next}
          </Button>
        </div>
      </div>
    </aside>
  );
}
