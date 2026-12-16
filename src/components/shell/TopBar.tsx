'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Check, ChevronsUpDown, Compass, Moon, Settings, Sun } from 'lucide-react';
import { Button, ICON, IconButton, Logo, Segmented, cx } from '@/components/ui';
import { LOCALES } from '@/lib/i18n';
import { useStudio } from '@/lib/store';
import { SettingsModal } from './SettingsModal';
import { STEPS } from './steps';

function ProjectSwitcher() {
  const { t, tx, projects, project, setProject } = useStudio();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !ref.current?.contains(event.target)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const groups = [
    { label: t.shell.builtin, items: projects.filter((item) => item.builtin) },
    { label: t.shell.workspace, items: projects.filter((item) => !item.builtin) },
  ];

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${t.shell.project}: ${project.name}`}
        onClick={() => setOpen((value) => !value)}
        className="flex h-9 max-w-[15rem] items-center gap-2 rounded-md border border-line bg-canvas pl-3 pr-2 text-sm transition-colors hover:bg-subtle"
      >
        <span className="truncate font-medium">{project.name}</span>
        <ChevronsUpDown {...ICON} className="shrink-0 text-ink-3" />
      </button>
      {open && (
        <div role="menu" aria-label={t.shell.project} className="absolute left-0 top-full z-40 mt-1 w-80 max-w-[calc(100vw-2rem)] rounded-md border border-line bg-canvas p-1 shadow-pop">
          {groups.map((group) => (
            <div key={group.label}>
              <p className="px-2 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wide text-ink-3">{group.label}</p>
              {group.items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={item.id === project.id}
                  onClick={() => {
                    setProject(item.id);
                    setOpen(false);
                  }}
                  className="flex w-full items-start gap-2 rounded px-2 py-2 text-left transition-colors hover:bg-subtle"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-ink">{item.name}</span>
                    <span className="block truncate text-xs text-ink-3">{item.builtin ? item.stack : tx(item.description)}</span>
                  </span>
                  {item.id === project.id && <Check {...ICON} className="mt-0.5 shrink-0 text-ink" />}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Stepper() {
  const { t } = useStudio();
  const pathname = usePathname();
  return (
    <nav aria-label={t.shell.steps}>
      <ol className="flex items-center gap-1">
        {STEPS.map((step, index) => {
          const active = pathname.startsWith(step.href);
          return (
            <li key={step.id} className="flex items-center gap-1">
              {index > 0 && <span aria-hidden="true" className="h-px w-3 bg-line-strong sm:w-5" />}
              <Link
                href={step.href}
                aria-current={active ? 'step' : undefined}
                className={cx(
                  'flex h-8 items-center gap-2 whitespace-nowrap rounded-md px-2 text-[13px] transition-colors',
                  active ? 'font-medium text-ink' : 'text-ink-2 hover:bg-subtle hover:text-ink',
                )}
              >
                <span
                  className={cx(
                    'flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums',
                    active ? 'bg-primary text-primary-fg' : 'border border-line-strong text-ink-2',
                  )}
                >
                  {index + 1}
                </span>
                {t.steps[step.id]}
              </Link>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export function TopBar() {
  const { ready, t, locale, setLocale, theme, toggleTheme, setTourStep } = useStudio();
  const router = useRouter();
  const [settingsOpen, setSettingsOpen] = useState(false);

  return (
    <header className="no-print flex min-h-14 flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-canvas px-4 py-2.5 lg:px-6">
      <Link href="/" className="flex items-center gap-2.5 rounded-md" aria-label={`${t.brand} home`}>
        <Logo />
        <span className="text-[15px] font-semibold tracking-tight">{t.brand}</span>
      </Link>
      {ready && (
        <>
          <ProjectSwitcher />
          <div className="order-last w-full overflow-x-auto xl:order-none xl:flex xl:w-auto xl:flex-1 xl:justify-center xl:overflow-visible">
            <Stepper />
          </div>
          <div className="ml-auto flex items-center gap-1 xl:ml-0">
            <Segmented label={t.shell.language} value={locale} onChange={setLocale} options={LOCALES.map((code) => ({ value: code, label: code.toUpperCase() }))} className="mr-1" />
            <IconButton label={theme === 'dark' ? t.shell.toLight : t.shell.toDark} onClick={toggleTheme}>
              {theme === 'dark' ? <Sun {...ICON} /> : <Moon {...ICON} />}
            </IconButton>
            <Button
              variant="ghost"
              size="sm"
              aria-label={t.shell.tour}
              onClick={() => {
                setTourStep(0);
                router.push(STEPS[0].href);
              }}
            >
              <Compass {...ICON} />
              <span className="hidden lg:inline">{t.shell.tour}</span>
            </Button>
            <IconButton label={t.shell.settings} onClick={() => setSettingsOpen(true)}>
              <Settings {...ICON} />
            </IconButton>
          </div>
          <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
        </>
      )}
    </header>
  );
}
