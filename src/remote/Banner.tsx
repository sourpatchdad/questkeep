import { useContext, useEffect, useState } from 'react';
import { DomainError } from '../domain/errors.ts';
import { clip, useApp } from '../ui/state.tsx';
import { ServerContext } from './AccountPages.tsx';
import type { Look } from './kinds.ts';
import { NOT_CONNECTED, type Listed } from './saver.ts';
import { useSpaceNews } from './SpacesPage.tsx';

/** What a person has to know wherever they are: no connection, a restored server, and changes nobody can vouch for. */
export function Banner({ restored, seen }: { restored: boolean; seen: () => void }) {
  const { status: { connected, heard, waiting } } = useContext(ServerContext)!;
  const { user } = useApp();
  useSpaceNews();
  // Coming back is news too, for someone who cannot see the line go away.
  const [was, setWas] = useState(false);
  useEffect(() => { if (!connected) setWas(true); }, [connected]);
  const asking = waiting.filter((w) => w.step === 'asking'), choose = waiting.filter((w) => w.step === 'choose');
  return (
    <>
      <div role="status" className="connection">{!connected ? <p className="offline">{NOT_CONNECTED} <span>This is how things were at {new Date(heard).toLocaleTimeString('en-US', { timeStyle: 'short', timeZone: user.timezone })}.</span></p> : was && <p className="sr">Connected again.</p>}</div>
      {(restored || waiting.length > 0) && (
        <section className="notices" aria-label="Changes to look at">
          {restored && (
            <div className="notice">
              <h2>This server was restored from a backup</h2>
              <p>Anything saved after that backup was made is gone. Look over your tasks before you go on.</p>
              <div className="actions"><button type="button" className="button small" onClick={seen}>I have looked</button></div>
            </div>
          )}
          {choose.map((w) => <Choose key={w.key} w={w} />)}
          <div role="status">{asking.map((w) => <Asking key={w.key} w={w} />)}</div>
        </section>
      )}
    </>
  );
}

const useSaver = () => useContext(ServerContext)!.server.saver;

function Asking({ w }: { w: Listed }) {
  const saver = useSaver(), { attempt } = useApp();
  return (
    <div className="notice notice-quiet">
      <p>Checking whether this was saved: <b>{w.words}</b></p>
      {w.long && <div className="actions"><button type="button" className="button small" disabled={w.busy} onClick={() => void attempt(() => saver.compare(w.key))}>Compare with what is there now</button></div>}
    </div>
  );
}

const WHY: Record<NonNullable<Listed['why']>, string> = {
  restored: 'The server was restored from a backup before this got an answer, so it was not sent again.',
  'too-old': 'This waited for more than a day, so it was not sent again.',
  refused: 'This was not saved.',
  unclear: 'Questkeep could not find out whether this was saved.',
  stopped: 'This was not saved, and it will not be unless you make it again.',
};

/** A change that is the person's to decide about: what it says, what is there now, and two ways on. */
function Choose({ w }: { w: Listed }) {
  const saver = useSaver(), { link, attempt, toast, space } = useApp();
  const [look, setLook] = useState<Look<unknown, unknown> | null>(null);
  const [problem, setProblem] = useState(false), [moved, setMoved] = useState(false);
  const connected = link!.connected;
  // Looking may find that the change is there after all, and then it leaves the list by itself.
  useEffect(() => {
    if (!connected) return;
    let gone = false;
    saver.compare(w.key).then((l) => { if (!gone) { setLook(l); setProblem(false); } }, (e: unknown) => { if (!(e instanceof DomainError)) console.error(e); if (!gone) setProblem(true); });
    return () => { gone = true; };
  }, [saver, w.key, w.said, connected, space]);
  const again = () => void attempt(async () => {
    // Something else may be there since this was drawn, and nobody saves over what they have not seen.
    const other = await saver.again(w.key, look!);
    if (other === 'saved') toast('Saved.'); else if (other) { setLook(other); setMoved(true); }
  });
  // The list can move under a finger, and this may be the only copy. So the message names the change and stays.
  // Long notes would push its buttons off the screen. Undo brings back all of it.
  const undo = () => toast(`Dropped, and not made again: ${clip(w.words, 120)}`, { stay: true, action: { label: 'Undo', run: () => void attempt(async () => {
    try { if (!saver.undrop(w.key)) toast('That change was not put back, because it was settled or you signed out.'); } catch (e) { undo(); throw e; }
  }) } });
  return (
    <div className="notice">
      <h2>{w.words}</h2>
      <p>{WHY[w.why ?? 'unclear']}{w.said && ` ${w.said}`}</p>
      {look && (!look.rows?.length || !look.again) && <p>{look.now}</p>}
      {!!look?.rows?.length && (
        <table>
          <thead><tr><th scope="col"><span className="sr">Detail</span></th><th scope="col">Your change</th><th scope="col">There now</th></tr></thead>
          <tbody>{look.rows.map((r) => <tr key={r.name}><th scope="row">{r.name}</th><td>{r.yours}</td><td>{r.now}</td></tr>)}</tbody>
        </table>
      )}
      {moved && <p role="alert">What is there now changed in the meantime. Look at it before you make this change again.</p>}
      {problem && <p role="alert">What is there now could not be read. This tries again when the connection is back.</p>}
      <div className="actions">
        {look?.again !== null && <button type="button" className="button small primary" disabled={!look || w.busy || !connected} onClick={again}>Make this change again</button>}
        <button type="button" className="button small" disabled={w.busy} onClick={() => { if (saver.drop(w.key)) undo(); }}>Drop it</button>
      </div>
    </div>
  );
}
