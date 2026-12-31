import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { APP_NAME } from '../ui/components/Shell.tsx';
import { Field } from '../ui/components/kit.tsx';
import { Mark } from '../ui/components/Sprite.tsx';
import { deviceZone } from '../ui/pages/SharedPages.tsx';
import type { Answer, Ask } from './http.ts';
import type * as wire from './wire.ts';

/** Shown once on joining, and kept on the account page. */
export const WHO_CAN_SEE = 'Other people here cannot open your private lists. Questkeep runs on a computer that someone you know looks after. Like the owner of any computer, they could reach what is stored on it, including backups.';

/** A name for this device in the list of places someone is signed in. */
export function deviceName(agent = navigator.userAgent): string {
  const pick = (of: [RegExp, string][]) => of.find(([r]) => r.test(agent))?.[1];
  const browser = pick([[/Edg/, 'Edge'], [/OPR/, 'Opera'], [/Firefox|FxiOS/, 'Firefox'], [/Chrome|CriOS/, 'Chrome'], [/Safari/, 'Safari']]) ?? 'A browser';
  const on = pick([[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/Mac OS/, 'Mac'], [/Linux/, 'Linux']]);
  return on ? `${browser} on ${on}` : browser;
}

export function Password({ label, value, onChange, fresh = false, hint }: { label: string; value: string; onChange: (v: string) => void; /** A new one, which a password manager can offer to make. */ fresh?: boolean; hint?: string }) {
  const [plain, setPlain] = useState(false);
  return (
    <div className="stack-tight">
      <Field label={label} hint={hint}><input type={plain ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} autoComplete={fresh ? 'new-password' : 'current-password'} required /></Field>
      <label className="check-label"><input type="checkbox" checked={plain} onChange={(e) => setPlain(e.target.checked)} /> Show password</label>
    </div>
  );
}
export const PASSWORD_HINT = 'At least 10 characters. A few words in a row work well.';

type Session = wire.SessionAnswer & { me: wire.Me };
interface Props { ask: Ask; link: 'join' | 'recover' | null; said?: string; /** Who is signed in here already, when a link was opened. */ someone: string | null; onIn: (s: Session, first: boolean) => void; leave: () => void }

/** Everything before someone is signed in. */
export function Door(props: Props) {
  // Only the app ever sees the part after `#`. The server gets it when the form is sent.
  const [token, setToken] = useState(() => location.hash.slice(1));
  // Another link pasted here changes only that part, so the page does not load again.
  useEffect(() => {
    const turn = () => setToken(location.hash.slice(1));
    addEventListener('hashchange', turn);
    return () => removeEventListener('hashchange', turn);
  }, []);
  return props.link === 'join' ? <Join {...props} token={token} /> : props.link === 'recover' ? <Recover {...props} token={token} /> : <SignIn {...props} />;
}

/** Sends a form once and says plainly how it ended, including when nobody knows. */
function useForm(onIn: (s: Session) => void) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const send = async (work: () => Promise<Answer<wire.SessionAnswer>>, nothing: string) => {
    setBusy(true);
    setProblem('');
    const r = await work();
    setBusy(false);
    if (r.got === 'answer' && r.value.me) return onIn(r.value as Session);
    setProblem(r.got === 'refusal' ? r.message : nothing);
  };
  return { busy, problem, send };
}

const Sheet = ({ title, children, onSubmit }: { title: string; children: ReactNode; onSubmit: () => void }) => (
  <main className="door">
    <div className="brand"><Mark scale={2} /><span>{APP_NAME}</span></div>
    <h1>{title}</h1>
    <form className="stack" onSubmit={(e: FormEvent) => { e.preventDefault(); onSubmit(); }}>{children}</form>
  </main>
);
const Problem = ({ text }: { text: string }) => (text ? <p className="problem" role="alert">{text}</p> : null);

function SignIn({ ask, said, onIn }: Props) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const { busy, problem, send } = useForm((s) => onIn(s, false));
  return (
    <Sheet title="Sign in" onSubmit={() => void send(() => ask('POST', '/session', { body: { username, password, device: deviceName() } }), 'The server did not answer. Check your connection, then try again.')}>
      {said && <p role="status">{said} What you had typed or changed here is kept until you do.</p>}
      <Field label="Username"><input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} required autoFocus /></Field>
      <Password label="Password" value={password} onChange={setPassword} />
      <Problem text={problem} />
      <button type="submit" className="button primary" disabled={busy}>Sign in</button>
      <p className="hint">New here, or forgot your password? Ask whoever looks after this server for a link.</p>
    </Sheet>
  );
}

const Already = ({ name, leave }: { name: string; leave: () => void }) => <p className="hint">{name} is signed in on this device. Using this link signs them out here. <button type="button" className="text-button" onClick={leave}>Go back to {APP_NAME}</button></p>;

function Join({ ask, token, someone, onIn, leave }: Props & { token: string }) {
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const { busy, problem, send } = useForm((s) => onIn(s, true));
  return (
    <Sheet title="Join Questkeep" onSubmit={() => void send(() => ask('POST', '/join', { body: { token, name, username, password, timezone: deviceZone(), device: deviceName() } }),
      'The server did not answer, so your account may or may not exist. Try again. If the link no longer works, your account was made: open Questkeep and sign in with this username and password.')}>
      {someone && <Already name={someone} leave={leave} />}
      <Field label="Your name" hint="What other people here see."><input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoComplete="name" required /></Field>
      <Field label="Username" hint="Letters and numbers. You sign in with it."><input value={username} onChange={(e) => setUsername(e.target.value)} maxLength={40} autoComplete="username" autoCapitalize="none" spellCheck={false} required /></Field>
      <Password label="Password" value={password} onChange={setPassword} fresh hint={PASSWORD_HINT} />
      <p className="aside">{WHO_CAN_SEE} If they reset your password, you will see the date on your account page.</p>
      <Problem text={problem} />
      <button type="submit" className="button primary" disabled={busy}>Create my account</button>
    </Sheet>
  );
}

function Recover({ ask, token, someone, onIn, leave }: Props & { token: string }) {
  const [password, setPassword] = useState('');
  const { busy, problem, send } = useForm((s) => onIn(s, false));
  return (
    <Sheet title="Choose a new password" onSubmit={() => void send(() => ask('POST', '/recover', { body: { token, password, device: deviceName() } }),
      'The server did not answer, so your password may or may not have changed. Try again. If the link no longer works, it did: open Questkeep and sign in with the new password.')}>
      {someone && <Already name={someone} leave={leave} />}
      <p>This signs you out everywhere else.</p>
      <Password label="New password" value={password} onChange={setPassword} fresh hint={PASSWORD_HINT} />
      <Problem text={problem} />
      <button type="submit" className="button primary" disabled={busy}>Save and sign in</button>
    </Sheet>
  );
}
