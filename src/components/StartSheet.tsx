import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { startSession } from '../lib/sessionOps';
import { navigate } from '../router';
import { createGym } from './GymPicker';
import { GymBadge, Sheet, useGyms } from './ui';

/** Asks which gym you're at, then starts the workout. Most recently used gym first. */
export function StartSheet({ target, onClose }: { target: { templateId: string | null; name: string } | null; onClose: () => void }) {
  const { gyms, color } = useGyms();
  const [name, setName] = useState('');
  const lastUsed = useLiveQuery(async () => {
    const out = new Map<string, string>();
    await db.sessions.orderBy('startedAt').each((s) => void out.set(s.gymId, s.startedAt));
    return out;
  }, []);
  const list = [...gyms].sort((a, b) => (lastUsed?.get(b.id) ?? '').localeCompare(lastUsed?.get(a.id) ?? ''));

  const start = async (gymId: string) => {
    const id = await startSession({ templateId: target?.templateId ?? null, gymId });
    navigate(`/session/${id}`);
  };

  return (
    <Sheet open={!!target} onClose={onClose} title={target ? `Start ${target.name} at` : ''}>
      <div className="stack">
        {lastUsed &&
          list.map((g) => (
            <button key={g.id} className="btn block" style={{ minHeight: 54 }} onClick={() => start(g.id)}>
              <GymBadge gym={g} color={color.get(g.id)} />
            </button>
          ))}
        <form
          className="row"
          onSubmit={async (e) => {
            e.preventDefault();
            if (name.trim()) await start(await createGym(name));
          }}
        >
          <input className="grow" aria-label="New gym name" placeholder="New gym" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn" disabled={!name.trim()}>
            Add and start
          </button>
        </form>
      </div>
    </Sheet>
  );
}
