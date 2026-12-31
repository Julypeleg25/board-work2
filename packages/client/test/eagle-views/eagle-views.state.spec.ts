import '@angular/compiler';
import type { Action } from '@ngrx/store';
import { describe, expect, it } from 'vitest';
import { connectionFeature, ConnectionActions } from '../../src/connection/connection.state';
import { cachedEagleViewEntries, getCachedEagleView } from '../../src/eagle-views/eagle-view-cache';
import { toEagleViewData } from '../../src/eagle-views/eagle-view-data.utils';
import { EagleView } from '../../src/eagle-views/eagle-views.constants';
import {
  eagleViewportsFeature,
  selectRequiredEagleViews,
  type EagleViewportsState,
} from '../../src/eagle-views/eagle-viewports.state';
import {
  eagleViewsFeature,
  EagleViewsActions,
  initialEagleViewsState,
  type EagleViewsState,
} from '../../src/eagle-views/eagle-views.state';
import {
  missingEagleViewsFeature,
  selectIsEagleMissing,
  type MissingEagleViewsState,
} from '../../src/eagle-views/missing-eagle-views.state';
import { BoardsActions } from '../../src/state/boards.actions';
import { SavedBoardsActions } from '../../src/state/saved-boards.state';
import { createEagleEntity } from '../helpers/test-data';

const rowView = (eagleId: string, version = 'v1') => ({
  eagleId,
  view: EagleView.ROW,
  version,
  data: { version },
});
const received = (...eagleIds: string[]) =>
  EagleViewsActions.viewsReceived({ views: eagleIds.map((eagleId) => rowView(eagleId)) });
const changed = (eagleId: string, version: string | null, view: EagleView = EagleView.ROW) =>
  EagleViewsActions.changesReceived({ changes: [{ eagleId, view, version }] });

describe('toEagleViewData', () => {
  const entity = createEagleEntity('101', 'v7');

  it('keeps the id and version of the entity for every view', () => {
    for (const view of Object.values(EagleView)) {
      expect(toEagleViewData(view, entity)).toMatchObject({ eagleId: '101', view, version: 'v7' });
    }
  });

  it('gives a row the priority fields and the fox name', () => {
    expect(toEagleViewData(EagleView.ROW, entity).data).toEqual({
      ...entity.priorityFields,
      foxName: 'Fox One',
    });
  });

  it('gives a card the pelt, the moose and the names and numbers of its owners', () => {
    expect(toEagleViewData(EagleView.CARD, entity).data).toEqual({
      pelt: entity.pelt,
      trailStepNumber: '4',
      moosePelt: entity.moose,
      mooseHasPartner: true,
      mooseIsRestricted: false,
      mooseEssence: 'calm',
      otterName: 'River',
      foxName: 'Fox One',
      foxNumber: '1',
      owlName: 'Owl One',
      owlNumber: '2',
      boarName: 'Boar One',
      boarNumber: '3',
      badgers: ['b1'],
    });
  });

  it('gives the map the location and the statuses that decide the marker', () => {
    expect(toEagleViewData(EagleView.MAP, entity).data).toEqual({
      longitude: 34.8,
      latitude: 32.1,
      huntStatus: 'hunting',
      tetherStatus: 'tethered',
      isTimeCritical: true,
    });
  });
});

describe('eagle views reducer', () => {
  const reduce = (
    actions: readonly Action[],
    state: EagleViewsState = initialEagleViewsState,
  ): EagleViewsState => actions.reduce(eagleViewsFeature.reducer, state);
  const cachedRow = (state: EagleViewsState, eagleId: string) => getCachedEagleView(state.ROW, eagleId);

  it('stores received views as fresh, each under its own view', () => {
    const state = reduce([
      EagleViewsActions.viewsReceived({
        views: [rowView('101'), { ...rowView('101', 'v2'), view: EagleView.CARD }],
      }),
    ]);

    expect(cachedRow(state, '101')).toEqual({ version: 'v1', data: { version: 'v1' }, stale: false });
    expect(getCachedEagleView(state.CARD, '101')?.version).toBe('v2');
    expect(getCachedEagleView(state.MAP, '101')).toBeUndefined();
  });

  it('marks a cached view stale when its version changed, and keeps showing its data', () => {
    const state = reduce([received('101'), changed('101', 'v2')]);

    expect(cachedRow(state, '101')).toEqual({ version: 'v1', data: { version: 'v1' }, stale: true });
  });

  it('changes nothing when the reported version is the cached one or the view is not cached', () => {
    const state = reduce([received('101')]);

    expect(reduce([changed('101', 'v1')], state)).toBe(state);
    expect(reduce([changed('102', 'v2')], state)).toBe(state);
    expect(reduce([changed('101', 'v2', EagleView.CARD)], state)).toBe(state);
  });

  it('removes a cached view when the eagle was deleted', () => {
    expect(cachedRow(reduce([received('101'), changed('101', null)]), '101')).toBeUndefined();
  });

  it('replaces a stale view with the newly received one', () => {
    const state = reduce([
      received('101'),
      changed('101', 'v2'),
      EagleViewsActions.viewsReceived({ views: [rowView('101', 'v2')] }),
    ]);

    expect(cachedRow(state, '101')).toMatchObject({ version: 'v2', stale: false });
  });

  it('removes released and missing views, of the given view only', () => {
    const state = reduce([
      received('101', '102', '103'),
      EagleViewsActions.viewsReleased({ view: EagleView.ROW, eagleIds: ['101'] }),
      EagleViewsActions.viewsMissing({ view: EagleView.ROW, eagleIds: ['102'] }),
      EagleViewsActions.viewsReleased({ view: EagleView.CARD, eagleIds: ['103'] }),
    ]);

    expect([...cachedEagleViewEntries(state.ROW)].map(([id]) => id)).toEqual(['103']);
  });

  it('marks a cached view as failed and stale when its refetch failed', () => {
    const state = reduce([
      received('101'),
      EagleViewsActions.viewsFailed({ view: EagleView.ROW, eagleIds: ['101', '404'] }),
    ]);

    expect(cachedRow(state, '101')).toMatchObject({ stale: true, failed: true });
    expect(cachedRow(state, '404')).toBeUndefined();
  });

  it('marks every cached view stale when the connection was lost', () => {
    const state = reduce([
      received('101', '102'),
      EagleViewsActions.viewsReceived({ views: [{ ...rowView('103'), view: EagleView.MAP }] }),
      EagleViewsActions.allMarkedStale(),
    ]);

    expect([...cachedEagleViewEntries(state.ROW)].every(([, view]) => view.stale)).toBe(true);
    expect(getCachedEagleView(state.MAP, '103')?.stale).toBe(true);
    expect(reduce([EagleViewsActions.allMarkedStale()], state)).toBe(state);
  });
});

describe('eagle viewports reducer', () => {
  const reduce = (actions: readonly Action[], state: EagleViewportsState = {}): EagleViewportsState =>
    actions.reduce(eagleViewportsFeature.reducer, state);
  const viewport = (
    consumerId: string,
    eagleIds: string[],
    view: EagleView = EagleView.ROW,
    boardId?: string,
  ) => EagleViewsActions.viewportChanged({ consumerId, view, eagleIds, boardId });

  it('stores what each consumer shows', () => {
    expect(reduce([viewport('list', ['101']), viewport('map', ['102'], EagleView.MAP, 'b1')])).toEqual({
      list: { view: EagleView.ROW, eagleIds: ['101'] },
      map: { view: EagleView.MAP, eagleIds: ['102'], boardId: 'b1' },
    });
  });

  it('changes nothing when a consumer reports the same eagles again', () => {
    const state = reduce([viewport('list', ['101', '102'])]);

    expect(reduce([viewport('list', ['101', '102'])], state)).toBe(state);
    expect(reduce([viewport('list', ['102', '101'])], state)).not.toBe(state);
  });

  it('forgets a closed viewport', () => {
    const state = reduce([viewport('list', ['101'])]);

    expect(reduce([EagleViewsActions.viewportClosed({ consumerId: 'list' })], state)).toEqual({});
    expect(reduce([EagleViewsActions.viewportClosed({ consumerId: 'nope' })], state)).toBe(state);
  });

  it('forgets the viewports of a board that was closed or deleted, and keeps the others', () => {
    const state = reduce([
      viewport('b1-list', ['101'], EagleView.ROW, 'b1'),
      viewport('b1-map', ['101'], EagleView.MAP, 'b1'),
      viewport('b2-list', ['102'], EagleView.ROW, 'b2'),
      viewport('bank', ['103']),
    ]);

    expect(Object.keys(reduce([BoardsActions.boardClosed({ boardId: 'b1' })], state))).toEqual([
      'b2-list',
      'bank',
    ]);
    expect(Object.keys(reduce([SavedBoardsActions.boardDeleted({ boardId: 'b2' })], state))).toEqual([
      'b1-list',
      'b1-map',
      'bank',
    ]);
    expect(reduce([BoardsActions.boardClosed({ boardId: 'nope' })], state)).toBe(state);
  });

  it('combines the eagles of all viewports per view, each eagle once', () => {
    const eagleViewports = reduce([
      viewport('list-1', ['101', '102']),
      viewport('list-2', ['102', '103']),
      viewport('map', ['101'], EagleView.MAP),
    ]);

    const requiredEagleViews = selectRequiredEagleViews({ eagleViewports });

    expect([...requiredEagleViews.get(EagleView.ROW)!]).toEqual(['101', '102', '103']);
    expect([...requiredEagleViews.get(EagleView.MAP)!]).toEqual(['101']);
    expect(requiredEagleViews.has(EagleView.CARD)).toBe(false);
  });
});

describe('missing eagle views reducer', () => {
  const reduce = (actions: readonly Action[], state: MissingEagleViewsState = {}): MissingEagleViewsState =>
    actions.reduce(missingEagleViewsFeature.reducer, state);
  const missing = (...eagleIds: string[]) =>
    EagleViewsActions.viewsMissing({ view: EagleView.ROW, eagleIds });
  const isMissing = (
    missingEagleViews: MissingEagleViewsState,
    eagleId: string,
    view: EagleView = EagleView.ROW,
  ) => selectIsEagleMissing(view, eagleId)({ missingEagleViews });

  it('remembers an eagle that does not exist, per view', () => {
    const state = reduce([missing('101')]);

    expect(isMissing(state, '101')).toBe(true);
    expect(isMissing(state, '101', EagleView.CARD)).toBe(false);
    expect(isMissing(state, '102')).toBe(false);
  });

  it('forgets it when the eagle is received, released or reported with a version', () => {
    const state = reduce([missing('101', '102', '103')]);

    expect(isMissing(reduce([received('101')], state), '101')).toBe(false);
    expect(
      isMissing(
        reduce([EagleViewsActions.viewsReleased({ view: EagleView.ROW, eagleIds: ['102'] })], state),
        '102',
      ),
    ).toBe(false);
    expect(isMissing(reduce([changed('103', 'v1')], state), '103')).toBe(false);
  });

  it('remembers an eagle that was reported as deleted', () => {
    expect(isMissing(reduce([changed('101', null)]), '101')).toBe(true);
  });

  it('forgets everything when the connection was lost, because it must be checked again', () => {
    expect(reduce([missing('101'), EagleViewsActions.allMarkedStale()])).toEqual({});
  });

  it('keeps the same state when nothing changed', () => {
    const state = reduce([missing('101')]);

    expect(reduce([missing('101')], state)).toBe(state);
    expect(reduce([received('102')], state)).toBe(state);
    expect(reduce([changed('101', null), changed('102', 'v1')], state)).toBe(state);
  });
});

describe('connection reducer', () => {
  const initialState = connectionFeature.reducer(undefined, { type: 'init' });

  it('starts as connecting, without an error', () => {
    expect(initialState).toEqual({ state: 'connecting', lastError: null });
  });

  it('follows the connection state and keeps the same state object when it did not change', () => {
    const connected = connectionFeature.reducer(
      initialState,
      ConnectionActions.stateChanged({ state: 'connected' }),
    );

    expect(connected.state).toBe('connected');
    expect(connectionFeature.reducer(connected, ConnectionActions.stateChanged({ state: 'connected' }))).toBe(
      connected,
    );
  });

  it('remembers the latest synchronization failure', () => {
    const failed = connectionFeature.reducer(
      initialState,
      EagleViewsActions.syncFailed({ message: 'no answer', at: 1234 }),
    );

    expect(failed.lastError).toEqual({ message: 'no answer', at: 1234 });
  });
});
