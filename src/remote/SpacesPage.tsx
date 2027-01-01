import { useContext, useEffect, useRef, useState } from 'react';
import { formatWithYear, localParts } from '../domain/dates.ts';
import type { Role, SpaceKind } from '../domain/types.ts';
import { Icon } from '../ui/components/Icon.tsx';
import { Choice, Dialog, Field, Menu, Toggle } from '../ui/components/kit.tsx';
import { PageHead } from '../ui/components/Shell.tsx';
import { go, useRoute } from '../ui/router.ts';
import { useApp } from '../ui/state.tsx';
import { ServerContext } from './AccountPages.tsx';

const ROLE: Record<Role, string> = { owner: 'Owner', admin: 'Admin', member: 'Member' };
const KINDS: { id: Exclude<SpaceKind, 'personal'>; name: string }[] = [{ id: 'household', name: 'Household' }, { id: 'team', name: 'Team or workplace' }, { id: 'group', name: 'Other group' }];
/** Something nobody should do by a slip: what it means, and the button that does it. */
interface Sure { title: string; text: string; button: string; danger: boolean; run: () => Promise<unknown> }

export function SpacesPage() {
  const { space, spaces, setSpace, s, me, attempt, toast, user } = useApp();
  const { sharing } = useContext(ServerContext)!.server;
  const [adding, setAdding] = useState(false), [inviting, setInviting] = useState(false), [sure, setSure] = useState<Sure | null>(null);
  const [name, setName] = useState(''), [kind, setKind] = useState<Exclude<SpaceKind, 'personal'>>('household'), [username, setUsername] = useState('');
  const x = space.space, role = space.me.role, shared = x.kind !== 'personal', manages = role !== 'member';
  const { received, sent } = sharing.asked(), own = spaces.find((y) => y.kind === 'personal')!;
  const day = (ms: number) => formatWithYear(localParts(ms, user.timezone).date);
  const open = space.tasks.filter((t) => !t.deletedAt && !t.archivedAt).length;
  const leave = (): Sure => ({
    title: `Leave ${x.name}?`, button: 'Leave', danger: true, text: 'You will not see its tasks any more, and open tasks assigned to you go back to everyone. Your coins stay yours. You need a new invitation to come back.',
    run: async () => { await s.people.removeMember(me, x.id, me); setSpace(own.id); toast(`You left ${x.name}.`); },
  });
  return (
    <>
      <PageHead title="Spaces" sub="Keep personal, home, and work tasks apart" />
      <ul className="list-links">
        {spaces.map((y) => <li key={y.id}><button type="button" className="list-link" aria-current={y.id === x.id ? 'true' : undefined} onClick={() => setSpace(y.id)}><span className={`space-dot space-${y.kind}`} /><span>{y.name}</span><small>{y.kind === 'personal' ? 'Only you' : ROLE[y.role]}</small></button></li>)}
      </ul>
      <button type="button" className="button" onClick={() => { setName(''); setAdding(true); }}><Icon name="plus" size={18} />New shared space</button>

      <div className="settings">
        {shared && (
          <section aria-labelledby="members">
            <h2 id="members">People in {x.name}</h2>
            <ul className="members">
              {space.members.map((m) => (
                <li key={m.userId}><span className={`person ${m.userId === me ? 'person-me' : ''}`} aria-hidden="true">{m.name.slice(0, 2)}</span><span>{m.name}{m.userId === me && ' (you)'}</span><small>{ROLE[m.role]}{m.off && ', account off'}</small>
                  {m.role !== 'owner' && (manages || m.userId === me) && (
                    <Menu label={`Manage ${m.name}`} items={[
                      ...(role === 'owner' ? [{ label: m.role === 'admin' ? 'Make a member' : 'Make an admin', onSelect: () => void attempt(() => s.people.setRole(me, x.id, m.userId, m.role === 'admin' ? 'member' : 'admin')) }] : []),
                      ...(role === 'owner' && !m.off ? [{ label: 'Make the owner', onSelect: () => setSure({
                        title: `Make ${m.name} the owner?`, button: 'Make the owner', danger: false, text: `Only the owner can change roles and delete the space. You stay in ${x.name} as an admin, and only ${m.name} can change that back.`,
                        run: async () => { await sharing.handOver(x.id, m.userId); toast(`${m.name} owns ${x.name} now.`); },
                      }) }] : []),
                      m.userId === me ? { label: 'Leave this space', danger: true, onSelect: () => setSure(leave()) } : { label: `Remove ${m.name}`, danger: true, onSelect: () => setSure({
                        title: `Remove ${m.name} from ${x.name}?`, button: 'Remove', danger: true, text: `${m.name} stops seeing this space at once. Open tasks assigned to ${m.name} go back to everyone. What ${m.name} finished stays in the history.`,
                        run: async () => { await s.people.removeMember(me, x.id, m.userId); toast(`Removed ${m.name}.`); },
                      }) },
                    ]}><Icon name="more" /></Menu>
                  )}
                </li>
              ))}
            </ul>
            {manages && <button type="button" className="button" onClick={() => { setUsername(''); setInviting(true); }}><Icon name="plus" size={18} />Invite someone</button>}
            {sent.length > 0 && (
              <>
                <h3>Waiting for an answer</h3>
                <ul className="copies">{sent.map((i) => (
                  <li key={i.id}><span>{i.username}<small className="hint">Until {day(i.expiresAt)}</small></span>
                    <button type="button" className="button small" aria-label={`Cancel the invitation for ${i.username}`} onClick={() => void attempt(async () => { await sharing.cancel(x.id, i); toast('Invitation cancelled.'); })}>Cancel</button></li>
                ))}</ul>
              </>
            )}
          </section>
        )}
        <section>
          <h2>{shared ? 'This space' : x.name}</h2>
          {!shared && <p className="hint">Only you can see this space. Tasks here never appear to people in your shared spaces.</p>}
          {manages ? <Rename key={`${x.id} ${x.name}`} /> : x.plain && <p className="hint">This space shows tasks only.</p>}
          {shared && manages && <Toggle label="Tasks only" hint="Hides characters, coins, and the scene here for everyone. A good fit for work." checked={x.plain} onChange={(plain) => void attempt(() => s.people.updateSpace(me, x.id, { plain }))} />}
          {shared && role === 'owner' && (
            <div className="actions"><button type="button" className="button danger" onClick={() => setSure({
              title: `Delete ${x.name}?`, button: 'Delete the space', danger: true,
              text: `${space.members.length > 1 ? `All ${space.members.length} people lose` : 'You lose'} it at once, with ${open === 1 ? 'its one task' : `its ${open} tasks`} and its history. Coins stay with whoever earned them. Only the person who runs this server can bring it back.`,
              run: async () => { await sharing.remove(x.id); setSpace(own.id); toast(`Deleted ${x.name}.`); },
            })}>Delete this space</button></div>
          )}
        </section>
        {/* Last, so one that arrives while the page is open moves nothing that someone may be pressing. */}
        <section aria-labelledby="asked">
          <h2 id="asked">Invitations for you</h2>
          {!received.length && <p className="hint">None are waiting. To be invited, give someone the username you sign in with.</p>}
          <ul className="copies">{received.map((i) => (
            <li key={i.id}><span>{i.space}<small className="hint">From {i.from}. Until {day(i.expiresAt)}</small></span>
              <span className="actions">
                <button type="button" className="button small" aria-label={`Turn down ${i.space}`} onClick={() => void attempt(async () => { await sharing.answer(i, false); toast('Invitation turned down.'); })}>Turn down</button>
                <button type="button" className="button small primary" aria-label={`Join ${i.space}`} onClick={() => void attempt(async () => { await sharing.answer(i, true); setSpace(i.spaceId); toast(`You are in ${i.space} now.`); })}>Join</button>
              </span></li>
          ))}</ul>
        </section>
      </div>

      {adding && (
        <Dialog title="New shared space" onClose={() => setAdding(false)}>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void attempt(() => s.people.createSpace(me, { name, kind, plain: kind === 'team' })).then((n) => { if (n) { setSpace(n.id); setAdding(false); toast(`Created ${n.name}.`); } }); }}>
            <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required autoFocus /></Field>
            <Choice label="Used for" value={kind} options={KINDS} onChange={setKind} wrap />
            {kind === 'team' && <p className="hint">Team spaces start with tasks only. You can change that later.</p>}
            <div className="actions"><button type="button" className="button" onClick={() => setAdding(false)}>Cancel</button><button type="submit" className="button primary">Create space</button></div>
          </form>
        </Dialog>
      )}
      {inviting && (
        <Dialog title={`Invite someone to ${x.name}`} onClose={() => setInviting(false)}>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void attempt(async () => { await sharing.invite(x.id, username); setInviting(false); toast('If that username has an account here, the invitation is waiting for them.'); }); }}>
            <p>They see every task in this space once they join. They need an account on this server first.</p>
            <Field label="Username" hint="The name they sign in with. Ask them for it, because the app does not say whether it exists."><input value={username} onChange={(e) => setUsername(e.target.value)} maxLength={40} autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="off" required autoFocus /></Field>
            <div className="actions"><button type="button" className="button" onClick={() => setInviting(false)}>Cancel</button><button type="submit" className="button primary">Invite</button></div>
          </form>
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

function Rename() {
  const { space: { space }, s, me, attempt, toast } = useApp();
  const [name, setName] = useState(space.name);
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void attempt(async () => { await s.people.updateSpace(me, space.id, { name }); toast('Name saved.'); }); }}>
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
    for (const i of received) if (!told.current.has(i.id)) {
      told.current.add(i.id);
      // That page shows it already.
      if (page !== 'spaces') toast(`${i.from} invites you to ${i.space}.`, { stay: true, action: { label: 'Look', run: () => go('spaces') } });
    }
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
