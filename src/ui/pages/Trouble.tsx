import { Component, useEffect, useRef, useState, type ReactNode } from 'react';
import { rescueStored, type StorageTrouble } from '../../data/db.ts';
import type { Services } from '../../services/index.ts';
import { Mark } from '../components/Sprite.tsx';
import { BackupPicker, RestoreDialog } from '../components/Restore.tsx';
import { saveFile } from '../files.ts';

export type Problem = StorageTrouble | 'waiting' | 'lost' | 'closed' | 'inconsistent' | 'unread' | 'crash';

const WORDS: Record<Problem, { title: string; text: string }> = {
  waiting: { title: 'Close your other Questkeep tabs', text: 'Questkeep has an update, and another tab is still using the old version. This page carries on by itself once that tab is closed.' },
  lost: { title: 'Questkeep was updated in another tab', text: 'Reload this one to keep going. Everything you saved is still here.' },
  closed: { title: 'This page lost its connection to your data', text: 'The browser closed it, which can happen when site data is cleared or the device runs low on space. Reload to open it again.' },
  unavailable: { title: 'Questkeep cannot store data here', text: 'This browser is blocking local storage, often because of a private window. Open Questkeep in a normal window, then try again.' },
  newer: { title: 'Your data is from a newer version', text: 'This page is running an older copy of Questkeep. Reload to get the current one. Your data has not been touched.' },
  full: { title: 'This device is out of storage', text: 'Questkeep needs room to update your data. Free up some space, then try again. Your data has not been touched.' },
  damaged: { title: 'Your data could not be updated', text: 'Something stored here is damaged, so the update was undone and your data is as it was. Save a copy before you do anything else.' },
  inconsistent: { title: 'Something is missing from your data', text: 'Your tasks are still stored on this device, but Questkeep cannot open them safely. Save a copy before you do anything else.' },
  unread: { title: 'Your data could not be read', text: 'Questkeep had trouble reading what is stored on this device. Trying again often helps.' },
  crash: { title: 'This screen stopped working', text: 'Your tasks are stored separately and are not affected. Reload to carry on. If it keeps happening, save a copy of your data first.' },
};

/**
 * Shown instead of the app when stored data cannot be opened. It never offers
 * a fresh start as if nothing were here, and always offers a copy first.
 */
export function Trouble({ problem, detail, retry = () => location.reload(), s, setAside }: { problem: Problem; detail?: string; retry?: () => void; s?: Services; setAside?: () => Promise<void> }) {
  const [note, setNote] = useState('');
  const [sure, setSure] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const waiting = problem === 'waiting';
  const reloads = problem === 'lost' || problem === 'closed' || problem === 'newer' || problem === 'crash';
  // This takes the place of whatever had focus, so start people, and screen readers, at the top of it.
  const top = useRef<HTMLHeadingElement>(null);
  useEffect(() => top.current?.focus(), [problem]);
  const copy = async () => {
    try {
      const saved = await rescueStored();
      if (!saved) return setNote('There is nothing stored here to save.');
      saveFile(saved, 'copy');
      setNote('Saved to your downloads.');
    } catch (e) { console.error(e); setNote('The copy could not be made. Close other Questkeep tabs and try again.'); }
  };
  return (
    <main className="cover trouble">
      <Mark scale={3} />
      <h1 ref={top} tabIndex={-1}>{WORDS[problem].title}</h1>
      <p>{WORDS[problem].text}</p>
      {detail && <p className="hint">{detail}</p>}
      <div className="actions">
        {!waiting && <button type="button" className="button primary" onClick={retry}>{reloads ? 'Reload' : 'Try again'}</button>}
        {!waiting && problem !== 'unavailable' && problem !== 'lost' && problem !== 'closed' && <button type="button" className="button" onClick={() => void copy()}>Save a copy of my data</button>}
        {s && <BackupPicker label="Restore from backup" onPick={setText} />}
      </div>
      {note && <p role="status">{note}</p>}
      {setAside && (sure
        ? <div className="actions"><p>What is stored now moves to a copy you can still download from Settings. Questkeep then opens empty.</p><button type="button" className="button" onClick={() => setSure(false)}>Cancel</button><button type="button" className="button danger" onClick={() => void setAside().then(() => { if (problem === 'crash') location.reload(); }).catch((e: unknown) => { console.error(e); setNote('That did not work. Nothing was changed.'); setSure(false); })}>Set it aside</button></div>
        : <button type="button" className="text-button" onClick={() => setSure(true)}>Set this data aside and start fresh</button>)}
      {s && text !== null && <RestoreDialog s={s} text={text} replacing="damaged" onClose={() => setText(null)} onDone={() => { setText(null); if (problem === 'crash') location.reload(); }} />}
    </main>
  );
}

/** Catches a crash while drawing the app and offers a way on. A new address or a reload clears it. */
export class Guard extends Component<{ children: ReactNode; place: string; s: Services }, { place: string | null }> {
  override state: { place: string | null } = { place: null };
  static getDerivedStateFromError() { return { place: '' }; }
  static getDerivedStateFromProps(p: { place: string }, s: { place: string | null }) {
    return s.place === '' ? { place: p.place } : s.place !== null && s.place !== p.place ? { place: null } : null;
  }
  override componentDidCatch(error: unknown) { console.error(error); }
  override render() { return this.state.place === null ? this.props.children : <Trouble problem="crash" s={this.props.s} setAside={this.props.s.session.setAside} />; }
}
