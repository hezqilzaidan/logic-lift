'use client';

import { useId, useState } from 'react';
import { CircleCheck } from 'lucide-react';
import { Button, ICON, Modal } from '@/components/ui';
import { useStudio } from '@/lib/store';

function SettingsForm() {
  const { t, aiKey, setAiKey, resetCustom } = useStudio();
  const [draft, setDraft] = useState(aiKey);
  const [notice, setNotice] = useState('');
  const keyId = useId();

  return (
    <div>
      <section>
        <h3 className="text-sm font-medium">{t.settings.engine}</h3>
        <p className="mt-2 flex items-center gap-2 rounded-md border border-line bg-panel px-3 py-2.5 text-sm">
          <CircleCheck {...ICON} className="shrink-0 text-safe" />
          {t.settings.engineReady}
        </p>
      </section>

      <section className="mt-6">
        <label htmlFor={keyId} className="text-sm font-medium">
          {t.settings.keyLabel}
        </label>
        <div className="mt-2 flex gap-2">
          <input
            id={keyId}
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            className="h-9 min-w-0 flex-1 rounded-md border border-line bg-canvas px-3 font-mono text-[13px]"
          />
          <Button
            onClick={() => {
              setAiKey(draft.trim());
              setNotice(t.settings.saved);
            }}
          >
            {t.settings.save}
          </Button>
          <Button
            variant="ghost"
            disabled={!aiKey && !draft}
            onClick={() => {
              setDraft('');
              setAiKey('');
              setNotice('');
            }}
          >
            {t.settings.clear}
          </Button>
        </div>
        <p className="mt-2 text-[13px] leading-5 text-ink-2">{t.settings.keyHelp}</p>
      </section>

      <section className="mt-6 border-t border-line pt-6">
        <h3 className="text-sm font-medium">{t.settings.workspace}</h3>
        <p className="mt-1 text-[13px] leading-5 text-ink-2">{t.settings.workspaceHelp}</p>
        <Button
          className="mt-3"
          onClick={() => {
            resetCustom();
            setNotice(t.settings.resetDone);
          }}
        >
          {t.settings.reset}
        </Button>
      </section>

      <p role="status" className="mt-4 min-h-5 text-[13px] text-safe-ink">
        {notice}
      </p>
    </div>
  );
}

export function SettingsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useStudio();
  return (
    <Modal open={open} onClose={onClose} title={t.settings.title} closeLabel={t.shell.close}>
      <SettingsForm />
    </Modal>
  );
}
