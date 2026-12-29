import { DatabaseSync } from 'node:sqlite';
import type {
  GraphIdentity,
  GraphCheckpoint,
  GraphPorts,
} from '../../server/providers/crm/office-b7-graph.js';

export function journal(path: string) {
  const db = new DatabaseSync(path);
  db.exec(
    'CREATE TABLE IF NOT EXISTS checkpoints (id TEXT PRIMARY KEY, seq INTEGER NOT NULL, payload TEXT NOT NULL)',
  );
  const key = (i: GraphIdentity) =>
    JSON.stringify([i.ownerId, i.profileId, i.flowId, i.eventId]);
  const ports: Pick<GraphPorts, 'load' | 'save'> = {
    async load(i) {
      const row = db
        .prepare('SELECT payload FROM checkpoints WHERE id=?')
        .get(key(i));
      return row
        ? (JSON.parse(String(row.payload)) as GraphCheckpoint)
        : undefined;
    },
    async save(i, seq, next) {
      const args = [next.sequence, JSON.stringify(next), key(i)] as const;
      const result =
        seq === null
          ? db
              .prepare(
                'INSERT INTO checkpoints(seq,payload,id) VALUES(?,?,?) ON CONFLICT(id) DO NOTHING',
              )
              .run(...args)
          : db
              .prepare(
                'UPDATE checkpoints SET seq=?,payload=? WHERE id=? AND seq=?',
              )
              .run(...args, seq);
      return result.changes === 1;
    },
  };
  return { ...ports, close: () => db.close() };
}
