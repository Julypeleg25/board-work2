import { describe, expect, it } from 'vitest';
import { BoardQuery } from '@herd/contract';
import { polygonWkt } from '../src/board-query/flat-sql';
import { DatabaseReadAdmission } from '../src/consistency/database-read-admission';
import { ClientUpdateQueue } from '../src/graphql/client-update-queue';
import { BoardQueryInput, InvalidBoardQueryError, toBoardQuery } from '../src/graphql/board-query-input';

const query = (overrides: Partial<BoardQuery>): BoardQuery => ({
  herdEnvironment: 'LOCAL',
  selection: {},
  filters: {},
  groupBy: [],
  sort: { field: 'GROVE_RANK', direction: 'ASC' },
  limit: 5000,
  ...overrides,
});

describe('polygonWkt', () => {
  it('orders corners by serial number and always repeats the first corner, as the source', () => {
    const corners = [
      { x: 2, y: 0, serialNumber: 2 },
      { x: 0, y: 0, serialNumber: 1 },
      { x: 1, y: 1, serialNumber: 3 },
    ];
    expect(polygonWkt(corners)).toBe('POLYGON((0 0, 2 0, 1 1, 0 0))');
    // An already closed ring is closed again (the source compares corners by reference).
    expect(
      polygonWkt([
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 0, y: 1 },
        { x: 0, y: 0 },
      ]),
    ).toBe('POLYGON((0 0, 1 0, 0 1, 0 0, 0 0))');
  });
});

describe('toBoardQuery', () => {
  const input: BoardQueryInput = {
    herdEnvironment: 'LOCAL',
    selection: { foxIds: ['301'], wolfIds: null as unknown as string[] },
    filters: { clan: null as unknown as string },
    groupBy: ['FOX_NAME'],
    sort: { field: 'GROVE_RANK', direction: 'DESC' },
    limit: null,
  };

  it('drops GraphQL nulls and applies the default limit; the selection is returned apart for interning', () => {
    expect(toBoardQuery(input)).toEqual({
      query: {
        herdEnvironment: 'LOCAL',
        selection: {},
        filters: {},
        groupBy: ['FOX_NAME'],
        sort: { field: 'GROVE_RANK', direction: 'DESC' },
        limit: 10000,
      },
      selection: { foxIds: ['301'] },
    });
  });

  it('leaves the selection undefined when the input refers to a handle', () => {
    expect(toBoardQuery({ ...input, selection: null, selectionHandle: 'h' }).selection).toBeUndefined();
  });

  it('defaults to the source order (eagle id ascending) when no sort is given', () => {
    expect(toBoardQuery({ ...input, sort: null }).query.sort).toEqual({
      field: 'EAGLE_ID',
      direction: 'ASC',
    });
  });

  it.each([
    ['a limit above the maximum', { limit: 10001 }],
    [
      'a polygon with fewer than 3 corners',
      {
        filters: {
          polygons: [
            [
              { x: 0, y: 0 },
              { x: 1, y: 1 },
            ],
          ],
        },
      },
    ],
  ])('rejects %s', (_name, overrides) => {
    expect(() => toBoardQuery({ ...input, ...(overrides as Partial<BoardQueryInput>) })).toThrow(
      InvalidBoardQueryError,
    );
  });
});

describe('DatabaseReadAdmission', () => {
  it('never runs more than the limit at once', async () => {
    const limiter = new DatabaseReadAdmission(2);
    let running = 0;
    let peak = 0;
    const task = () =>
      limiter.run(async () => {
        running += 1;
        peak = Math.max(peak, running);
        await new Promise((resolve) => setTimeout(resolve, 5));
        running -= 1;
      });
    await Promise.all([task(), task(), task(), task(), task()]);
    expect(peak).toBe(2);
  });
});

describe('ClientUpdateQueue', () => {
  it('keeps only the newest value per kind and delivers it after anything queued before it (SVC-04)', async () => {
    let closed = false;
    const stream = new ClientUpdateQueue<{ kind: string; n: number }>(
      (v) => v.kind,
      () => (closed = true),
    );
    stream.queueLatestEvent({ kind: 'snapshot', n: 1 });
    stream.queueLatestEvent({ kind: 'status', n: 2 });
    stream.queueLatestEvent({ kind: 'snapshot', n: 3 });

    // r1 is replaced by r3, which moves behind the status: a fresh snapshot is never followed by an older STALE.
    expect((await stream.next()).value).toEqual({ kind: 'status', n: 2 });
    expect((await stream.next()).value).toEqual({ kind: 'snapshot', n: 3 });
    await stream.return();
    expect(closed).toBe(true);
    expect((await stream.next()).done).toBe(true);
  });

  it('delivers directly to a waiting consumer', async () => {
    const stream = new ClientUpdateQueue<{ kind: string }>(
      (v) => v.kind,
      () => undefined,
    );
    const pending = stream.next();
    stream.queueLatestEvent({ kind: 'snapshot' });
    expect((await pending).value).toEqual({ kind: 'snapshot' });
  });
});
