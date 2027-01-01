import { useEffect, useRef, useState } from 'react';
import { DomainError } from '../../domain/errors.ts';
import type { BackupPreview } from '../../services/backupFile.ts';
import type { DeviceServices } from '../../services/api.ts';
import { Dialog } from './kit.tsx';

const LARGEST_FILE = 200_000_000;
const say = (e: unknown) => {
  if (e instanceof DomainError) return e.message;
  console.error(e);
  return 'That did not work. Nothing was changed.';
};

/** A button that picks a backup file and hands over its text. */
export function BackupPicker({ label, className = 'button', onPick }: { label: string; className?: string; onPick: (text: string) => void }) {
  const file = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState('');
  return (
    <>
      <button type="button" className={className} onClick={() => file.current?.click()}>{label}</button>
      <input ref={file} type="file" accept="application/json,.json" hidden aria-label="Backup file" onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        setProblem('');
        if (!f) return;
        if (f.size > LARGEST_FILE) return setProblem('That file is too large to be a Questkeep backup.');
        f.text().then(onPick, () => setProblem('That file could not be read.'));
      }} />
      {problem && <p className="problem" role="alert">{problem}</p>}
    </>
  );
}

/** Shows what a backup holds and what it will replace. Nothing changes until the person agrees. */
export function RestoreDialog({ s, text, replacing, onClose, onDone }: { s: Pick<DeviceServices, 'backup'>; text: string; replacing: 'own' | 'demo' | 'nothing' | 'damaged'; onClose: () => void; onDone: () => void }) {
  const [found, setFound] = useState<BackupPreview | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { try { setFound(s.backup.inspect(text)); } catch (e) { setProblem(say(e)); } }, [s, text]);
  const restore = async () => {
    setBusy(true);
    try { await s.backup.importAll(text, { copy: replacing === 'damaged' ? 'any' : 'own' }); onDone(); } catch (e) { setProblem(say(e)); setBusy(false); }
  };
  const n = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;
  return (
    <Dialog title="Restore from backup" onClose={onClose}>
      <div className="stack">
        {found && (
          <>
            <dl className="facts">
              <div><dt>Saved</dt><dd>{found.savedAt ? new Date(found.savedAt).toLocaleString('en-US', { dateStyle: 'long', timeStyle: 'short' }) : 'Date unknown'}</dd></div>
              <div><dt>Belongs to</dt><dd>{found.mode === 'demo' ? 'The demo' : found.people.join(', ')}</dd></div>
              <div><dt>Holds</dt><dd>{n(found.openTasks, 'open task')}, {n(found.finished, 'finished task')}, {n(found.spaces, 'space')}, {n(found.items, 'item')}</dd></div>
              {found.older && <div><dt>Version</dt><dd>From an earlier version. It will be brought up to date.</dd></div>}
            </dl>
            {found.warnings.map((w) => <p key={w} className="hint">{w}</p>)}
            {!problem && <p>{replacing === 'own' ? 'This replaces everything in Questkeep on this device. A copy of what is here now is set aside under Your data.'
              : replacing === 'demo' ? 'This replaces the demo.' : replacing === 'damaged' ? 'This replaces what is stored now. A copy of it is set aside under Your data in Settings.' : 'Questkeep will open with this data.'}</p>}
          </>
        )}
        {problem && <p className="problem" role="alert">{problem}</p>}
        <div className="actions">
          <button type="button" className="button" onClick={onClose}>{problem ? 'Close' : 'Cancel'}</button>
          {found && !problem && <button type="button" className={`button ${replacing === 'own' ? 'danger' : 'primary'}`} disabled={busy} onClick={() => void restore()}>{replacing === 'own' ? 'Replace my data' : 'Restore'}</button>}
        </div>
      </div>
    </Dialog>
  );
}
