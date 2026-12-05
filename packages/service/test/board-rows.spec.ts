import { describe, expect, it } from 'vitest';
import { SortDirection, SortOption, type BoardCountQuery, type BoardRowsEvent, type Sort } from '@herd/contract';
import { BoardRowsStream } from '../src/api/graphql/board-rows-stream';
import type { BoardQueryFetcher } from '../src/board/query/board-query-fetcher';
import { BoardRowSync } from '../src/board/row-sync/board-row-sync';
import { CHANGE_KIND } from '../src/database/change-log/change-event.constants';
import type { ChangeEvent } from '../src/database/change-log/change-event.types';
import type { WalPosition } from '../src/database/wal/wal-position.types';

const SORT: Sort = { field: SortOption.EAGLE_ID, direction: SortDirection.ASC };
const QUERY = { herdEnvironment: 'LOCAL', selection: { foxIds: ['f1'] }, filters: {} } as BoardCountQuery;
const at = (lsn: number): WalPosition => ({ walHistoryId: 'h', lsn: BigInt(lsn) });
const eagleChange = (entityId: string): ChangeEvent => ({ kind: CHANGE_KIND.EAGLE, entityId }) as ChangeEvent;
const presetChange = (): ChangeEvent => ({ kind: CHANGE_KIND.FINDER_SELECTION }) as ChangeEvent;
const labelChange = (): ChangeEvent => ({ kind: CHANGE_KIND.SOURCE_ROW, sourceTable: 'wolf' }) as ChangeEvent;
const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/**
 * A read database of board members by id whose replay position advances with every write. Reads answer when the
 * test releases them, so a snapshot can be held while changes are read.
 */
class FakeDatabase {
  readonly members = new Map<string, string>();
  position = 100;
  wolfName = 'old name';
  snapshotReads = 0;
  private heldReads: (() => void)[] = [];
  isHoldingSnapshots = false;

  write(eagleId: string, value: string | undefined): void {
    if (value === undefined) this.members.delete(eagleId);
    else this.members.set(eagleId, value);
    this.position += 10;
  }

  releaseSnapshots(): void {
    this.isHoldingSnapshots = false;
    for (const release of this.heldReads.splice(0)) release();
  }

  readonly fetcher = {
    fetchChangedBoardRows: async (_query: BoardCountQuery, eagleIds: readonly string[], includeLabels: boolean) => ({
      queryResult: {
        rows: eagleIds
          .filter((eagleId) => this.members.has(eagleId))
          .map((eagleId) => ({ id: eagleId, row: JSON.stringify([eagleId, this.members.get(eagleId)]) })),
        labels: includeLabels ? { wolves: [['w1', this.wolfName]] } : undefined,
      },
      readWalPosition: at(this.position),
      queryWalPosition: at(this.position),
    }),
    fetchBoardRowSnapshot: async () => {
      this.snapshotReads += 1;
      // The snapshot is taken when the read starts, as a repeatable-read transaction's is.
      const rows = [...this.members].sort().map(([eagleId, value]) => JSON.stringify([eagleId, value]));
      const position = at(this.position);

      if (this.isHoldingSnapshots) await new Promise<void>((resolve) => this.heldReads.push(resolve));

      return {
        queryResult: { total: rows.length, chunks: [`[${rows.join(',')}]`], labels: { wolves: [['w1', this.wolfName]] } },
        readWalPosition: position,
        queryWalPosition: position,
      };
    },
  } as unknown as BoardQueryFetcher;
}

/** What a client holds after applying every message of the stream so far. */
class Client {
  readonly rows = new Map<string, string>();
  readonly asOf = new Map<string, string>();
  wolfName?: string;
  messages = 0;
  resets = 0;

  constructor(private readonly stream: BoardRowsStream) {}

  private pendingRead?: Promise<IteratorResult<BoardRowsEvent, undefined>>;

  /** Reads until the stream has nothing more to send right now; a read left waiting is continued by the next call. */
  async drain(): Promise<void> {
    for (;;) {
      await settle();
      this.pendingRead ??= this.stream.next();
      const next = await Promise.race([this.pendingRead, settle().then(() => undefined)]);

      if (!next) return;
      this.pendingRead = undefined;
      if (next.done) return;
      this.apply(next.value);
    }
  }

  private apply(event: BoardRowsEvent): void {
    this.messages += 1;
    if (event.kind === 'snapshot' && event.reset) {
      this.rows.clear();
      this.resets += 1;
    }
    if (event.labels) this.wolfName = event.labels.wolves?.[0][1];
    for (const [index, [eagleId, value]] of (JSON.parse(event.rows) as [string, string][]).entries()) {
      this.rows.set(eagleId, value);
      this.asOf.set(eagleId, event.kind === 'snapshot' ? event.asOf : event.rowAsOf[index]);
    }
    if (event.kind === 'changes') for (const eagleId of event.removedIds) this.rows.delete(eagleId);
  }
}

const open = (database: FakeDatabase) => {
  const rowSync = new BoardRowSync(QUERY, database.fetcher, () => at(database.position), new AbortController().signal);
  const streams: BoardRowsStream[] = [];
  const subscribe = (): Client => {
    const stream = new BoardRowsStream('b1', SORT, () => undefined);
    streams.push(stream);
    stream.start(rowSync);

    return new Client(stream);
  };
  /** One shared read of the changed eagles, delivered to every subscriber, as the shared query does. */
  const readChanges = async (changes: readonly ChangeEvent[] | undefined): Promise<void> => {
    rowSync.noteInvalidation(changes);
    const { queryResult } = await rowSync.fetchChanges(undefined, new AbortController().signal);


    for (const stream of streams) stream.onChanges(queryResult);
  };

  return { rowSync, subscribe, readChanges };
};

describe('board rows stream', () => {
  it('sends a snapshot, then changed rows and the ids to remove', async () => {
    const database = new FakeDatabase();
    database.write('e1', 'a');
    database.write('e2', 'a');
    const { subscribe, readChanges } = open(database);
    const client = subscribe();
    await client.drain();
    expect(Object.fromEntries(client.rows)).toEqual({ e1: 'a', e2: 'a' });

    database.write('e1', 'b');
    database.write('e2', undefined);
    database.write('e3', 'a');
    await readChanges([eagleChange('e1'), eagleChange('e2'), eagleChange('e3'), eagleChange('never-a-member')]);
    await client.drain();

    expect(Object.fromEntries(client.rows)).toEqual({ e1: 'b', e3: 'a' });
    expect(client.resets).toBe(1);
  });

  it('merges the changes a slow reader has not read yet into one message per eagle', async () => {
    const database = new FakeDatabase();
    database.write('e1', 'a');
    const { subscribe, readChanges } = open(database);
    const client = subscribe();
    await client.drain();
    const messagesAfterSnapshot = client.messages;

    for (const value of ['b', 'c', undefined, 'd']) {
      database.write('e1', value);
      await readChanges([eagleChange('e1')]);
    }
    await client.drain();

    expect(Object.fromEntries(client.rows)).toEqual({ e1: 'd' });
    // The reader was waiting, so the first change left at once; the three read meanwhile are one message.
    expect(client.messages).toBe(messagesAfterSnapshot + 2);
  });

  it('applies changes read while the snapshot was being read only when the snapshot lacks them', async () => {
    const database = new FakeDatabase();
    database.write('e1', 'a');
    const { subscribe, readChanges } = open(database);
    database.isHoldingSnapshots = true;
    const client = subscribe();
    await settle();

    // Read after the snapshot was taken: the snapshot lacks it.
    database.write('e1', 'b');
    database.write('e2', 'a');
    await readChanges([eagleChange('e1'), eagleChange('e2')]);
    database.releaseSnapshots();
    await client.drain();

    expect(Object.fromEntries(client.rows)).toEqual({ e1: 'b', e2: 'a' });
  });

  it('shares one snapshot between subscribers that ask while it is being read', async () => {
    const database = new FakeDatabase();
    database.write('e1', 'a');
    const { subscribe, readChanges } = open(database);
    database.isHoldingSnapshots = true;
    const first = subscribe();
    await settle();
    database.write('e1', 'b');
    await readChanges([eagleChange('e1')]);
    // Joins the snapshot taken before the change, and is given the change with it.
    const second = subscribe();
    await settle();
    database.releaseSnapshots();
    await first.drain();
    await second.drain();

    expect(database.snapshotReads).toBe(1);
    expect(Object.fromEntries(first.rows)).toEqual({ e1: 'b' });
    expect(Object.fromEntries(second.rows)).toEqual({ e1: 'b' });
  });

  it('reads the rows again when a change does not name eagles', async () => {
    const database = new FakeDatabase();
    database.write('e1', 'a');
    database.write('e2', 'a');
    const { subscribe, readChanges } = open(database);
    const client = subscribe();
    await client.drain();

    database.write('e2', undefined);
    database.write('e3', 'a');
    await readChanges([presetChange()]);
    await client.drain();

    expect(client.resets).toBe(2);
    expect(Object.fromEntries(client.rows)).toEqual({ e1: 'a', e3: 'a' });

    // Missed changes: nothing names what changed.
    database.write('e1', undefined);
    await readChanges(undefined);
    await client.drain();

    expect(client.resets).toBe(3);
    expect(Object.fromEntries(client.rows)).toEqual({ e3: 'a' });
  });

  it('sends the selected labels again, without a new snapshot, when one is renamed', async () => {
    const database = new FakeDatabase();
    database.write('e1', 'a');
    const { subscribe, readChanges } = open(database);
    const client = subscribe();
    await client.drain();
    expect(client.wolfName).toBe('old name');

    database.wolfName = 'new name';
    database.write('e1', 'b');
    await readChanges([labelChange(), eagleChange('e1')]);
    await client.drain();

    expect(client.resets).toBe(1);
    expect(client.wolfName).toBe('new name');
    expect(Object.fromEntries(client.rows)).toEqual({ e1: 'b' });
  });

  it('says how recent each row is, per row for changes merged from several reads', async () => {
    const database = new FakeDatabase();
    database.write('e1', 'a');
    const { subscribe, readChanges } = open(database);
    const client = subscribe();
    await client.drain();
    expect(client.asOf.get('e1')).toBe('110');

    // The first read leaves at once; the next two wait for the reader and are sent as one message.
    database.write('e1', 'b');
    await readChanges([eagleChange('e1')]);
    database.write('e2', 'a');
    await readChanges([eagleChange('e2')]);
    database.write('e3', 'a');
    await readChanges([eagleChange('e3')]);
    await client.drain();

    expect(Object.fromEntries(client.asOf)).toEqual({ e1: '120', e2: '130', e3: '140' });
  });

  it('keeps changes noted during a read pending for the next one', async () => {
    const database = new FakeDatabase();
    const { rowSync } = open(database);

    rowSync.noteInvalidation([eagleChange('e1')]);
    const read = rowSync.fetchChanges(undefined, new AbortController().signal);
    rowSync.noteInvalidation([eagleChange('e2')]);
    await read;

    expect(rowSync.hasPendingWork).toBe(true);
    await rowSync.fetchChanges(undefined, new AbortController().signal);
    expect(rowSync.hasPendingWork).toBe(false);
  });
});
