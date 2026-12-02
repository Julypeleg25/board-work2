import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import { BehaviorSubject } from 'rxjs';
import { Action } from '@ngrx/store';
import { BoardResult, DEFAULT_INTEREST_LIMITS } from '@herd/contract';
import { ConnectionState } from '../src/transport/herd-socket';
import { connectionActions } from '../src/effects/herd-streams';
import { ConnectionActions, connectionFeature } from '../src/connection/connection.state';
import { selectMapCandidates, selectMapViewport } from '../src/map/map-visibility.state';

const settle = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

describe('negotiated map coverage', () => {
  it('keeps ten complete 10k board contributions and independent saved IDs under each admission policy', () => {
    const results: BoardResult[] = Array.from({ length: 10 }, (_, board) => ({
      total: 10_000,
      limit: 10_000,
      truncated: false,
      groups: {},
      rootGroupIds: [],
      eagleIds: Array.from({ length: 10_000 }, (_, id) => String(board * 10_000 + id)),
    }));
    const candidates = selectMapCandidates.projector(results, ['saved', '1']);
    expect(candidates).toHaveLength(100_001);
    const defaults = selectMapViewport.projector(candidates, DEFAULT_INTEREST_LIMITS, false);
    expect(defaults).toMatchObject({ total: 100_001, capped: true, capacity: 'available' });
    expect(defaults.eagleIds).toHaveLength(60_000);
    const configured = selectMapViewport.projector(
      candidates,
      { ...DEFAULT_INTEREST_LIMITS, MAP: 110_000 },
      false,
    );
    expect(configured.eagleIds).toEqual(candidates);
    expect(configured.capped).toBe(false);
    expect(selectMapCandidates.projector(results.slice(1), ['saved', '1'])).toHaveLength(90_002);
    expect(
      selectMapViewport.projector(candidates, { ...DEFAULT_INTEREST_LIMITS, MAP: 17 }, false).eagleIds,
    ).toHaveLength(17);
  });

  it('requests no MAP IDs until the owning pod confirms capacity, and reports discovery failures', () => {
    expect(selectMapViewport.projector(['1'], null, false)).toMatchObject({
      eagleIds: [],
      total: 1,
      capacity: 'pending',
    });
    expect(selectMapViewport.projector(['1'], null, true)).toMatchObject({
      eagleIds: [],
      total: 1,
      capacity: 'unavailable',
    });
  });

  it('discards an old pod response and aborts pending discovery on teardown', async () => {
    const states = new BehaviorSubject<ConnectionState>('connected');
    const pending: { signal?: AbortSignal; resolve(value: typeof DEFAULT_INTEREST_LIMITS): void }[] = [];
    const actions: Action[] = [];
    const subscription = connectionActions({
      state$: states,
      interestLimits: (signal) => new Promise((resolve) => pending.push({ signal, resolve })),
    }).subscribe((action) => actions.push(action));
    states.next('reconnecting');
    states.next('connected');
    expect(pending[0].signal?.aborted).toBe(true);
    pending[0].resolve({ ...DEFAULT_INTEREST_LIMITS, MAP: 100_000 });
    pending[1].resolve({ ...DEFAULT_INTEREST_LIMITS, MAP: 500 });
    await settle();
    const received = actions.filter(
      (action) => action.type === ConnectionActions.interestLimitsReceived.type,
    );
    expect(received).toEqual([
      ConnectionActions.interestLimitsReceived({ limits: { ...DEFAULT_INTEREST_LIMITS, MAP: 500 } }),
    ]);
    const state = actions.reduce(
      (current, action) => connectionFeature.reducer(current, action),
      connectionFeature.reducer(undefined, { type: 'init' }),
    );
    expect(state.interestLimits?.MAP).toBe(500);
    subscription.unsubscribe();
    expect(pending[1].signal?.aborted).toBe(true);
  });

  it('records a failed discovery without admitting IDs using an assumed ceiling', async () => {
    const actions: Action[] = [];
    const subscription = connectionActions({
      state$: new BehaviorSubject<ConnectionState>('connected'),
      interestLimits: async () => {
        throw new Error('unavailable');
      },
    }).subscribe((action) => actions.push(action));
    await settle();
    expect(actions).toContainEqual(ConnectionActions.interestLimitsFailed({ failed: true }));
    subscription.unsubscribe();
  });
});
