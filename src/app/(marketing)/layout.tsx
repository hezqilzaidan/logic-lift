import type { ReactNode } from 'react';

/** Public marketing shell: no studio top bar, stepper, or tour. */
export default function MarketingLayout({ children }: { children: ReactNode }) {
  return <div className="min-h-dvh bg-canvas text-ink">{children}</div>;
}
