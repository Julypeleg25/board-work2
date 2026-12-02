import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EagleView, EagleViewChange } from '@herd/contract';
import { EntitySubscriptionLimitError, EntityVersionSubscriptionRegistry } from '../src/eagles/entities/entity-version-subscriptions';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { VIEW_DEFINITIONS, VIEW_ONLY_CHANGE_VIEWS } from '../src/eagle-views/view-definitions';
import type { RequiredReadVisibility } from "../src/consistency/read-visibility.types";

const options = { minGapMs: 1000, maxPerConnection: { ROW: 3, CARD: 1, MAP: 10 } };
const flush = () => vi.advanceTimersByTimeAsync(0);

function setup(initial: Record<string, string> = {}) {
  const tokens = { ...initial };
  const lookup = vi.fn(async (_view: EagleView, ids: string[]) => {
    const found = new Map<string, string>();
    for (const id of ids) if (tokens[id] !== undefined) found.set(id, tokens[id]);
    return found;
  });
  const at = { lineage: 'L', lsn: 0n };
  const registry = new EntityVersionSubscriptionRegistry(
    options,
    {
      readEntityVersions: async (view, ids) => ({
        entityVersions: await lookup(view, ids),
        ...at,
        snapshotVisibilityUpperBound: { ...at, observedOnStandby: false, xmax: 0n },
      }),
      latestRequiredReadVisibility: () => undefined,
    },
    () => Date.now(),
  );
  return { registry, tokens, lookup };
}

function connect(registry: EntityVersionSubscriptionRegistry) {
  const socket = {};
  const received: EagleViewChange[][] = [];
  registry.connect(socket, (changes) => received.push(changes));
  return { socket, received };
}

describe('InterestRegistry', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('defers initial and reset sweeps until the feed has a baseline fence', async () => {
    let latest: RequiredReadVisibility | undefined;
    const tokens = vi.fn(async () => ({ tokens: new Map([['101', 'new']]), lineage: 'L', lsn: 10n,
      snapshotVisibilityUpperBound: { databaseSourceId: 'L', lsn: 10n, xmax: 0n, observedOnStandby: false } }));
    const registry = new EntityVersionSubscriptionRegistry(options, { requireReadVisibility: true, latestRequiredReadVisibility: () => latest, readEntityVersions: tokens });
    const { socket } = connect(registry);
    registry.updateSubscribedEntityIds(socket, [{ eagleId: '101', view: 'ROW', token: 'old' }], []);
    await vi.advanceTimersByTimeAsync(400);
    expect(tokens).not.toHaveBeenCalled();
    latest = { databaseSourceId: 'L', lsn: 10n, xmax: 0n, observedOnStandby: false };
    await vi.advanceTimersByTimeAsync(200);
    expect(tokens).toHaveBeenCalledWith('ROW', ['101'], latest);
    latest = undefined;
    registry.resetEntityVersionsAndTrackedChanges();
    await vi.advanceTimersByTimeAsync(1200);
    expect(tokens).toHaveBeenCalledTimes(1);
    registry.dispose();
  });

  it('reports only eagles whose token differs from the one the client holds', async () => {
    const { registry } = setup({ e1: 't1', e2: 't2' });
    const { socket, received } = connect(registry);

    registry.updateSubscribedEntityIds(
      socket,
      [
        { eagleId: 'e1', view: 'ROW', token: 't1' },
        { eagleId: 'e2', view: 'ROW', token: 'old' },
      ],
      [],
    );
    await flush();
    expect(received).toEqual([[{ eagleId: 'e2', view: 'ROW', token: 't2' }]]);
  });

  it('re-checks only the eagles named by VIEW change rows, in every view that watches them', async () => {
    const { registry, tokens, lookup } = setup({ e1: 't1', e2: 't2', e3: 't3' });
    const { socket, received } = connect(registry);
    registry.updateSubscribedEntityIds(
      socket,
      [
        { eagleId: 'e1', view: 'ROW', token: 't1' },
        { eagleId: 'e2', view: 'ROW', token: 't2' },
        { eagleId: 'e3', view: 'MAP', token: 't3' },
      ],
      [],
    );
    await flush();
    lookup.mockClear();
    tokens.e2 = 't2b';
    tokens.e3 = 't3b';
    registry.onEntityDataChanged(['e2', 'e3', 'unwatched']);
    await vi.advanceTimersByTimeAsync(1000);
    const checked = lookup.mock.calls.map(([view, ids]) => [view, [...ids].sort()]);
    expect(checked).toEqual(expect.arrayContaining([['ROW', ['e2']], ['MAP', ['e3']]]));
    expect(checked).toHaveLength(2);
    expect(received.flat()).toEqual(
      expect.arrayContaining([
        { eagleId: 'e2', view: 'ROW', token: 't2b' },
        { eagleId: 'e3', view: 'MAP', token: 't3b' },
      ]),
    );
  });

  it('checks changed eagles of several sockets in one lookup, and pushes only to interested sockets', async () => {
    const { registry, tokens, lookup } = setup({ e1: 't1', e2: 't2' });
    const a = connect(registry);
    const b = connect(registry);
    registry.updateSubscribedEntityIds(a.socket, [{ eagleId: 'e1', view: 'ROW', token: 't1' }], []);
    registry.updateSubscribedEntityIds(b.socket, [{ eagleId: 'e2', view: 'ROW', token: 't2' }], []);
    await flush();
    lookup.mockClear();

    tokens.e1 = 't1b';
    registry.onEntityDataChanged(['e1', 'e2']);
    await vi.advanceTimersByTimeAsync(1000);

    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lookup.mock.calls[0][1].sort()).toEqual(['e1', 'e2']);
    expect(a.received).toEqual([[{ eagleId: 'e1', view: 'ROW', token: 't1b' }]]);
    expect(b.received).toEqual([]);
  });

  it('re-checks a VIEW-only change only in the views it can alter (CARD), not ROW or MAP', async () => {
    const { registry, lookup } = setup({ e1: 't1' });
    const { socket } = connect(registry);
    registry.updateSubscribedEntityIds(
      socket,
      [
        { eagleId: 'e1', view: 'MAP', token: 't1' },
        { eagleId: 'e1', view: 'ROW', token: 't1' },
        { eagleId: 'e1', view: 'CARD', token: 't1' },
      ],
      [],
    );
    await flush();
    lookup.mockClear();

    registry.onEntityDataChanged(['e1'], undefined, VIEW_ONLY_CHANGE_VIEWS);
    await vi.advanceTimersByTimeAsync(5000);
    expect(lookup.mock.calls.map(([view]) => view)).toEqual(['CARD']);
  });

  it('reports a deleted eagle with a null token', async () => {
    const { registry, tokens } = setup({ e1: 't1' });
    const { socket, received } = connect(registry);
    registry.updateSubscribedEntityIds(socket, [{ eagleId: 'e1', view: 'CARD', token: 't1' }], []);
    await flush();

    delete tokens.e1;
    registry.onEntityDataChanged(['e1']);
    await vi.advanceTimersByTimeAsync(1000);
    expect(received).toEqual([[{ eagleId: 'e1', view: 'CARD', token: null }]]);
  });

  it('rejects a request that would exceed a per-view limit, without applying any of it', () => {
    const { registry } = setup();
    const { socket } = connect(registry);
    registry.updateSubscribedEntityIds(socket, [{ eagleId: 'e1', view: 'CARD' }], []);
    expect(() => registry.updateSubscribedEntityIds(socket, [{ eagleId: 'e2', view: 'CARD' }], [])).toThrow(
      EntitySubscriptionLimitError,
    );
    expect(registry.updateSubscribedEntityIds(socket, [], [])).toBe(1);
  });

  it('refuses interest from a socket that has not subscribed to changes', () => {
    const { registry } = setup();
    expect(() => registry.updateSubscribedEntityIds({}, [{ eagleId: 'e1', view: 'ROW' }], [])).toThrow(EntitySubscriptionLimitError);
  });

  it('forgets a socket on disconnect', async () => {
    const { registry, tokens, lookup } = setup({ e1: 't1' });
    const { socket, received } = connect(registry);
    registry.updateSubscribedEntityIds(socket, [{ eagleId: 'e1', view: 'ROW', token: 't1' }], []);
    await flush();
    registry.disconnect(socket);
    lookup.mockClear();

    tokens.e1 = 'changed';
    registry.onEntityDataChanged(['e1']);
    await vi.advanceTimersByTimeAsync(2000);
    expect(lookup).not.toHaveBeenCalled();
    expect(received).toEqual([]);
  });

  it('retries a failed sweep without losing the eagles to check', async () => {
    const { registry, lookup } = setup({ e1: 't1' });
    const { socket, received } = connect(registry);
    lookup.mockRejectedValueOnce(new Error('db down'));
    registry.updateSubscribedEntityIds(socket, [{ eagleId: 'e1', view: 'ROW' }], []);
    await flush();
    expect(received).toEqual([]);

    await vi.advanceTimersByTimeAsync(1000);
    expect(received).toEqual([[{ eagleId: 'e1', view: 'ROW', token: 't1' }]]);
  });
});

describe('VIEW-only change routing (audit A09/A14)', () => {
  // The flat column each ROW and MAP field is projected as. A new ROW/MAP field must be added here, and must be a
  // board.board_fields_text column: otherwise a change of it would be a VIEW-only row, which only CARD re-checks.
  const FLAT_COLUMN: Record<'ROW' | 'MAP', Record<string, string>> = {
    ROW: {
      trailStep: 'trail_step',
      trailStepNumber: 'trail_step_number',
      tetherStatus: 'tether_status',
      groveRank: 'grove_rank',
      huntStatus: 'hunt_status',
      linkStatus: 'link_status',
      chosenWolvesStatus: 'chosen_wolves_status',
      isTimeCritical: 'is_time_critical',
      latestEventAt: 'latest_event_at',
      mooseCode: 'moose_code',
      foxName: 'fox_name',
    },
    MAP: {
      longitude: 'moose_location',
      latitude: 'moose_location',
      huntStatus: 'hunt_status',
      tetherStatus: 'tether_status',
      isTimeCritical: 'is_time_critical',
    },
  };
  const schema = readFileSync(join(__dirname, '../../../../db/board/11-board-row-refresh.sql'), 'utf8');
  const boardKey = schema.slice(schema.indexOf('FUNCTION board.board_fields_text'), schema.indexOf('$;', schema.indexOf('FUNCTION board.board_fields_text')));

  it.each(['ROW', 'MAP'] as const)('every %s field is a board_fields_text column, so its changes are never VIEW-only', (view) => {
    expect(Object.keys(VIEW_DEFINITIONS[view].fields).sort()).toEqual(Object.keys(FLAT_COLUMN[view]).sort());
    const columns = new Set(boardKey.match(/\br\.[a-z_]+/g)?.map((token) => token.slice(2)));
    for (const column of Object.values(FLAT_COLUMN[view])) expect(columns.has(column), column).toBe(true);
  });

  it('sends VIEW-only changes to CARD alone', () => {
    expect(VIEW_ONLY_CHANGE_VIEWS).toEqual(['CARD']);
  });
});
