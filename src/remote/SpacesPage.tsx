import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { formatWithYear, localParts } from '../domain/dates.ts';
import { DomainError } from '../domain/errors.ts';
import type { Role, SpaceKind } from '../domain/types.ts';
import { Icon } from '../ui/components/Icon.tsx';
import { Choice, Dialog, Field, Menu, Toggle } from '../ui/components/kit.tsx';
import { PageHead } from '../ui/components/Shell.tsx';
import { go, useRoute } from '../ui/router.ts';
import { decided, useApp } from '../ui/state.tsx';
import { ServerContext } from './AccountPages.tsx';

const ROLE: Record<Role, string> = { owner: 'Owner', admin: 'Admin', member: 'Member' };
const KINDS: { id: Exclude<SpaceKind, 'personal'>; name: string }[] = [{ id: 'household', name: 'Household' }, { id: 'team', name: 'Team or workplace' }, { id: 'group', name: 'Other group' }];
/** Something nobody should do by a slip: what it means, and the button that does it. */
interface Sure { title: string; text: string; button: string; danger: boolean; run: () => Promise<unknown> }

export function SpacesPage() {
  const { space, spaces, setSpace, s, me, attempt, toast, user } = useApp();
  const { sharing } = useContext(ServerContext)!.server;
  const [adding, setAdding] = useState(false), /* The space it was opened for, so it cannot ask someone into another one that comes up meanwhile. */ [inviting, setInviting] = useState<{ id: string; name: string } | null>(null), [sure, setSure] = useState<Sure | null>(null);
  const [name, setName] = useState(''), [kind, setKind] = useState<Exclude<SpaceKind, 'personal'>>('household'), [username, setUsername] = useState('');
  const x = space.space, role = space.me.role, shared = x.kind !== 'personal', manages = role !== 'member';
  const { received, sent } = sharing.asked(), own = spaces.find((y) => y.kind === 'personal')!;
  const day = (ms: number) => formatWithYear(localParts(ms, user.timezone).date);
  const lookAt = useLookAt();
  const open = space.tasks.filter((t) => !t.deletedAt && !t.archivedAt).length;
  const leave = (): Sure => ({
    title: `Leave ${x.name}?`, button: 'Leave', danger: true, text: `You will not see its tasks any more, and open tasks assigned to you go back to everyone.${manages ? ' Invitations you sent end.' : ''} Your coins stay yours. You need a new invitation to come back.`,
    run: async () => { await s.people.removeMember(me, x.id, me); setSpace(own.id); lookAt('here'); toast(`You left ${x.name}.`); },
  });
  return (
    <>
      <PageHead title="Spaces" sub="Keep personal, home, and work tasks apart" />
      <ul className="list-links">
        {spaces.map((y) => <li key={y.id}><button type="button" className="list-link" aria-current={y.id === x.id ? 'true' : undefined} onClick={() => setSpace(y.id)}><span className={`space-dot space-${y.kind}`} /><span>{y.name}</span><small>{y.kind === 'personal' ? 'Only you' : ROLE[y.role]}</small></button></li>)}
      </ul>
      <div className="actions"><button type="button" className="button" onClick={() => { setName(''); setAdding(true); }}><Icon name="plus" size={18} />New shared space</button></div>

      <div className="settings">
        {shared && (
          <section aria-labelledby="members">
            <h2 id="members" tabIndex={-1}>People in {x.name}</h2>
            <ul className="members">
              {space.members.map((m) => (
                <li key={m.userId}><span className={`person ${m.userId === me ? 'person-me' : ''}`} aria-hidden="true">{m.name.slice(0, 2)}</span><span>{m.name}{m.userId === me && ' (you)'}</span><small>{ROLE[m.role]}{m.off && ', account off'}</small>
                  {m.role !== 'owner' && (manages || m.userId === me) && (
                    <Menu label={`Manage ${m.name}`} items={[
                      ...(role === 'owner' ? [{ label: m.role === 'admin' ? 'Make a member' : 'Make an admin', onSelect: () => void attempt(() => s.people.setRole(me, x.id, m.userId, m.role === 'admin' ? 'member' : 'admin')) }] : []),
                      ...(role === 'owner' && !m.off ? [{ label: 'Make the owner', onSelect: () => setSure({
                        title: `Make ${m.name} the owner?`, button: 'Make the owner', danger: false, text: `Only the owner can change roles and delete the space. You stay in ${x.name} as an admin, and only ${m.name} can change that back.`,
                        run: async () => { await sharing.handOver(x.id, m.userId); lookAt('members'); toast(`${m.name} owns ${x.name} now.`); },
                      }) }] : []),
                      m.userId === me ? { label: 'Leave this space', danger: true, onSelect: () => setSure(leave()) } : { label: `Remove ${m.name}`, danger: true, onSelect: () => setSure({
                        title: `Remove ${m.name} from ${x.name}?`, button: 'Remove', danger: true, text: `${m.name} stops seeing this space at once. Open tasks assigned to ${m.name} go back to everyone.${m.role === 'admin' ? ` Invitations that ${m.name} sent end too.` : ''} What ${m.name} finished stays in the history.`,
                        run: async () => { await s.people.removeMember(me, x.id, m.userId); lookAt('members'); toast(`Removed ${m.name}.`); },
                      }) },
                    ]}><Icon name="more" /></Menu>
                  )}
                </li>
              ))}
            </ul>
            {manages && <button type="button" className="button" onClick={() => { setUsername(''); setInviting({ id: x.id, name: x.name }); }}><Icon name="plus" size={18} />Invite someone</button>}
            {sent.length > 0 && (
              <>
                <h3>Waiting for an answer</h3>
                <ul className="copies">{sent.map((i) => (
                  <li key={i.id}><span>{i.username}<small className="hint">Until {day(i.expiresAt)}</small></span>
                    <button type="button" className="button small" aria-label={`Cancel the invitation for ${i.username}`} onClick={() => void attempt(async () => { await sharing.cancel(x.id, i); lookAt('members'); toast('Invitation cancelled.'); })}>Cancel</button></li>
                ))}</ul>
              </>
            )}
          </section>
        )}
        <section>
          <h2 id="here" tabIndex={-1}>{shared ? 'This space' : x.name}</h2>
          {!shared && <p className="hint">Only you can see this space. Tasks here never appear to people in your shared spaces.</p>}
          {manages ? <Rename key={x.id} onSaved={() => lookAt('here')} /> : x.plain && <p className="hint">This space shows tasks only.</p>}
          {shared && manages && <Toggle label="Tasks only" hint="Hides characters, coins, and the scene here for everyone. A good fit for work." checked={x.plain} onChange={(plain) => void attempt(() => s.people.updateSpace(me, x.id, { plain }))} />}
          {shared && role === 'owner' && (
            <div className="actions"><button type="button" className="button danger" onClick={() => setSure({
              title: `Delete ${x.name}?`, button: 'Delete the space', danger: true,
              text: `${space.members.length > 1 ? `All ${space.members.length} people lose` : 'You lose'} it at once, with ${open === 1 ? 'its one task' : `its ${open} tasks`} and its history. Coins stay with whoever earned them. Only the person who runs this server can bring it back.`,
              run: async () => { await sharing.remove(x.id); setSpace(own.id); lookAt('here'); toast(`Deleted ${x.name}.`); },
            })}>Delete this space</button></div>
          )}
        </section>
        {/* Last, so one that arrives while the page is open moves nothing that someone may be pressing. */}
        <section aria-labelledby="asked">
          <h2 id="asked" tabIndex={-1}>Invitations for you</h2>
          {!received.length && <p className="hint">None are waiting. To be invited, give someone the username you sign in with.</p>}
          <ul className="copies">{received.map((i) => (
            <li key={i.id}><span>{i.space}<small className="hint">From {i.from}. Until {day(i.expiresAt)}</small></span>
              <span className="actions">
                <button type="button" className="button small" aria-label={`Turn down ${i.space}`} onClick={() => void attempt(async () => { await sharing.answer(i, false); lookAt('asked'); toast('Invitation turned down.'); })}>Turn down</button>
                <button type="button" className="button small primary" aria-label={`Join ${i.space}`} onClick={() => void attempt(async () => { await sharing.answer(i, true); setSpace(i.spaceId); lookAt('asked'); toast(`You are in ${i.space} now.`); })}>Join</button>
              </span></li>
          ))}</ul>
        </section>
      </div>

      {adding && (
        <Dialog title="New shared space" onClose={() => setAdding(false)}>
          <SendForm button="Create space" onClose={() => setAdding(false)} send={async () => { const n = await s.people.createSpace(me, { name, kind, plain: kind === 'team' }); setSpace(n.id); toast(`Created ${n.name}.`); }}>
            <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required autoFocus /></Field>
            <Choice label="Used for" value={kind} options={KINDS} onChange={setKind} wrap />
            {kind === 'team' && <p className="hint">Team spaces start with tasks only. You can change that later.</p>}
          </SendForm>
        </Dialog>
      )}
      {inviting && (
        <Dialog title={`Invite someone to ${inviting.name}`} onClose={() => setInviting(null)}>
          <SendForm button="Invite" onClose={() => setInviting(null)} send={async () => { await sharing.invite(inviting.id, username); toast('If that username has an account here, the invitation is waiting for them.'); }}>
            <p>They see every task in this space once they join. They need an account on this server first.</p>
            <Field label="Username" hint="The name they sign in with. Ask them for it, because the app does not say whether it exists."><input value={username} onChange={(e) => setUsername(e.target.value)} maxLength={40} autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="off" required autoFocus /></Field>
          </SendForm>
        </Dialog>
      )}
      {sure && (
        <Dialog title={sure.title} onClose={() => setSure(null)}>
          <div className="stack">
            <p>{sure.text}</p>
            <div className="actions"><button type="button" className="button" onClick={() => setSure(null)}>Cancel</button><button type="button" className={`button ${sure.danger ? 'danger' : 'primary'}`} onClick={() => { void attempt(sure.run); setSure(null); }}>{sure.button}</button></div>
          </div>
        </Dialog>
      )}
    </>
  );
}

/** A form in a dialog. It sends once, and says inside the dialog how that went, because nothing behind one can be read or pressed. */
function SendForm({ button, send, onClose, children }: { button: string; send: () => Promise<void>; onClose: () => void; children: ReactNode }) {
  const { status: { waiting } } = useContext(ServerContext)!;
  const [sending, setSending] = useState(false), [problem, setProblem] = useState('');
  const busy = useRef(false), here = useRef(false);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const { toast } = useApp();
  const submit = async () => {
    // A second press can come before the button is drawn as off.
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setProblem('');
    try {
      await send();
      if (here.current) onClose();
    } catch (e) {
      if (decided(e)) { if (here.current) onClose(); return; }
      if (!(e instanceof DomainError)) console.error(e);
      const words = e instanceof DomainError ? e.message : 'That did not save. Try again.';
      if (here.current) setProblem(words); else toast(words, { tone: 'error' });
    }
    busy.current = false;
    setSending(false);
  };
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      {children}
      {problem && <p className="problem" role="alert">{problem}</p>}
      <p role="status" className="hint">{sending && (waiting.length ? 'No answer yet. You can close this. The top of the page says how it went.' : 'Saving')}</p>
      <div className="actions"><button type="button" className="button" onClick={onClose}>Cancel</button><button type="submit" className="button primary" disabled={sending}>{button}</button></div>
    </form>
  );
}

/**
 * Moves the keyboard to a heading once the button that had it is gone, which can take until the next data arrives.
 * Someone who went on to something else meanwhile stays there.
 */
function useLookAt() {
  const next = useRef<{ id: string; from: Element | null } | null>(null);
  const [, again] = useState(0);
  useEffect(() => {
    if (!next.current) return;
    const at = document.activeElement, lost = !at || at === document.body || (at as HTMLButtonElement).disabled;
    if (!lost && at === next.current.from) return;
    if (lost) document.getElementById(next.current.id)?.focus({ preventScroll: true });
    next.current = null;
  });
  return (id: string) => { next.current = { id, from: document.activeElement }; again((n) => n + 1); };
}

function Rename({ onSaved }: { onSaved: () => void }) {
  const { space: { space }, s, me, attempt, toast } = useApp();
  // Nothing typed means the name as it is now, also when someone else just changed it.
  const [typed, setName] = useState<string | null>(null), name = typed ?? space.name;
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void attempt(async () => { await s.people.updateSpace(me, space.id, { name }); setName(null); onSaved(); toast('Name saved.'); }); }}>
      <Field label="Name of this space"><input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required /></Field>
      <div className="actions"><button type="submit" className="button" disabled={!name.trim() || name.trim() === space.name}>Save name</button></div>
    </form>
  );
}

/** News about spaces, wherever someone is: a new invitation, and a space they are suddenly no longer in. */
export function useSpaceNews() {
  const { space: { space }, spaces, toast, setSpace } = useApp();
  const { sharing } = useContext(ServerContext)!.server;
  const { page } = useRoute();
  const told = useRef(new Set<string>()), was = useRef(space);
  const { received } = sharing.asked();
  useEffect(() => {
    const fresh = received.some((i) => !told.current.has(i.id));
    told.current = new Set(received.map((i) => i.id));
    // That page shows them already. And one message for all, which goes when none are left, so nobody can fill a screen with these.
    if (page === 'spaces' || !received.length) { toast(null, { about: 'invitations' }); return; }
    const [i] = received;
    // One that somebody closed stays closed until another invitation comes.
    toast(received.length > 1 ? 'You are invited to more than one space.' : `${i!.from} invites you to ${i!.space}.`, { about: 'invitations', onlyInPlace: !fresh, stay: true, action: { label: 'Look', run: () => go('spaces') } });
  }, [received, page, toast]);
  useEffect(() => {
    const before = was.current;
    was.current = space;
    if (before.id === space.id || spaces.some((x) => x.id === before.id)) return;
    // The device would otherwise go on asking for a space that is not there.
    setSpace(space.id);
    if (!sharing.leftHere(before.id)) toast(`You are no longer in ${before.name}. This is ${space.name}.`, { stay: true });
  }, [space, spaces, sharing, setSpace, toast]);
}
