import { useState } from 'react';
import { toast } from '../components/ui';
import { useCloud } from './CloudSync';

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Runs a cloud action, reporting failures as a toast. */
function useAction() {
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>, done?: string) => {
    setBusy(true);
    try {
      await fn();
      if (done) toast(done);
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };
  return [busy, run] as const;
}

/** Shown to a signed-in account the GM hasn't let into the campaign yet. */
export function JoinPanel() {
  const cloud = useCloud();
  const [busy, run] = useAction();
  if (cloud.status !== 'not-member') return null;
  return (
    <div className="panel notice">
      {cloud.requested ? (
        <div className="row">
          <span>Request sent as <b>{cloud.email}</b>. Your forces sync once the GM accepts.</span>
          <span className="spacer" />
          <button disabled={busy} onClick={() => run(cloud.withdrawRequest)}>Cancel request</button>
        </div>
      ) : (
        <div className="row">
          <span><b>{cloud.email}</b> isn't in the campaign yet. Ask the GM to let you in.</span>
          <span className="spacer" />
          <button className="primary" disabled={busy} onClick={() => run(cloud.requestJoin, 'Request sent to the GM.')}>Request to join</button>
          <button className="ghost" onClick={cloud.signOut}>Sign out</button>
        </div>
      )}
    </div>
  );
}

/** GM only: accept or deny join requests, and add or remove players. */
export function PlayersPanel() {
  const cloud = useCloud();
  const [busy, run] = useAction();
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  /** Never the address: a screen is easily shared. */
  const called = (p: { name: string }) => (p.name && !p.name.includes('@') ? p.name : 'Someone with no name given');
  if (!cloud.isGm) return null;
  const add = () => run(async () => {
    await cloud.addPlayer(email, name.trim());
    setEmail('');
    setName('');
  }, `${name.trim() || 'That player'} can now join the campaign.`);

  return (
    <div className="panel">
      <div className="panel-title"><h2>Players</h2></div>
      {cloud.requests.length > 0 && (
        <>
          <h4>Asking to join</h4>
          {cloud.requests.map((r) => (
            <div key={r.email} className="person">
              <b>{called(r)}</b>
              <span className="spacer" />
              <button className="primary" disabled={busy} onClick={() => run(() => cloud.addPlayer(r.email, r.name), `${called(r)} joined the campaign.`)}>Accept</button>
              <button className="danger" disabled={busy} onClick={() => run(() => cloud.denyRequest(r.email), `Turned down ${called(r)}.`)}>Deny</button>
            </div>
          ))}
        </>
      )}
      <h4>In the campaign</h4>
      <div className="person"><b>{cloud.name ?? 'You'}</b><span className="spacer" /><span className="muted small">GM</span></div>
      {cloud.members.filter((m) => m.email !== cloud.email).map((m) => (
        <div key={m.email} className="person">
          <b>{m.name ? called(m) : cloud.nameOf(m.email)}</b>
          <span className="spacer" />
          <button
            className="ghost"
            disabled={busy}
            onClick={() => {
              if (window.confirm(`Remove ${m.name ? called(m) : cloud.nameOf(m.email)}? Their forces stay, but they can't sync until you re-add them.`))
                run(() => cloud.removePlayer(m.email), `Removed ${m.name ? called(m) : cloud.nameOf(m.email)}.`);
            }}
          >
            Remove
          </button>
        </div>
      ))}
      <div className="row" style={{ marginTop: '0.75rem' }}>
        <input placeholder="Add a player by Google email" value={email} onChange={(e) => setEmail(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && email.trim() && add()} style={{ flex: '2 1 14rem' }} />
        <input placeholder="Their name" value={name} onChange={(e) => setName(e.target.value)} style={{ flex: '1 1 8rem' }} />
        <button disabled={busy || !email.trim()} onClick={add}>Add</button>
      </div>
      <p className="muted small" style={{ marginTop: '0.5rem' }}>
        New players press <b>Sign in</b> at the top of the page, then <b>Request to join</b>. Requests show up here.
      </p>
    </div>
  );
}
