import { describe, expect, it, vi } from 'vitest';
import { BoardQuery } from '@herd/contract';
import { loadServiceConfig } from '../src/config/service-config';
import { EntityVersionSubscriptionRegistry } from '../src/eagles/entities/entity-version-subscriptions';
import {
  BoardQueryInput,
  InvalidBoardQueryError,
  MAX_IDS_PER_QUERY,
  toBoardQuery,
} from '../src/graphql/board-query-input';
import {
  createWebSocketOperationLimitHooks,
  WebSocketOperationLimits,
} from '../src/graphql/websocket-operation-limits';

const fence = { lineage: 'S/1', lsn: 1n, observedOnStandby: false, xmax: 1n };

describe('InterestRegistry with two eagleChanges streams on one socket (SVC-05)', () => {
  it('keeps the interest when the older stream closes after a newer one took over', () => {
    const registry = new EntityVersionSubscriptionRegistry(
      { minGapMs: 1000, maxPerConnection: { ROW: 10, CARD: 10, MAP: 10 } },
      { readEntityVersions: vi.fn(), latestRequiredReadVisibility: () => undefined },
    );
    const socket = {};
    const first = () => undefined;
    const second = () => undefined;
    registry.connect(socket, first);
    registry.connect(socket, second);
    registry.disconnect(socket, first);
    expect(registry.isConnected(socket)).toBe(true);
    registry.disconnect(socket, second);
    expect(registry.isConnected(socket)).toBe(false);
    registry.dispose();
  });
});

describe('OperationBudget (SVC-09)', () => {
  it('refuses operations beyond the per-socket cap and frees a slot when one completes', () => {
    const hooks = createWebSocketOperationLimitHooks(new WebSocketOperationLimits(2));
    const ctx = { extra: { socket: {} } };
    expect(hooks.onSubscribe(ctx, '1')).toBeUndefined();
    expect(hooks.onSubscribe(ctx, '2')).toBeUndefined();
    const refused = hooks.onSubscribe(ctx, '3');
    expect(refused?.[0].extensions['code']).toBe('TOO_MANY_OPERATIONS');
    hooks.onComplete(ctx, '1');
    expect(hooks.onSubscribe(ctx, '3')).toBeUndefined();
    // graphql-ws 5 passes the message instead of the id
    hooks.onComplete(ctx, { id: '2' });
    expect(hooks.onSubscribe(ctx, '4')).toBeUndefined();
  });
});

describe('request validation (SVC-09, DATA-05)', () => {
  const input = (filters: BoardQueryInput['filters']): BoardQueryInput => ({
    herdEnvironment: 'LOCAL',
    selection: { foxIds: ['301'] },
    filters,
    groupBy: [],
    sort: null,
    limit: 500,
  });

  it.each<[string, BoardQueryInput['filters']]>([
    ['a time that is not ISO with an offset', { latestEventAt: ['yesterday', '2026-01-01T00:00:00Z'] }],
    ['a single time', { latestEventAt: ['2026-01-01T00:00:00Z'] }],
    ['a time without an offset', { latestEventAt: ['2026-01-01T00:00:00', '2026-01-02T00:00:00'] }],
    ['an over-long text', { clan: 'x'.repeat(201) }],
    ['an over-long search text', { mooseCode: ['x'.repeat(201)] }],
  ])('rejects %s', (_name, filters) => {
    expect(() => toBoardQuery(input(filters))).toThrow(InvalidBoardQueryError);
  });

  it.each<[string, BoardQueryInput['filters']]>([
    ['present', { latestEventAt: ['true'] }],
    ['absent', { latestEventAt: ['false'] }],
    ['a range with offsets', { latestEventAt: ['2026-01-01T00:00:00Z', '2026-01-02T00:00:00+02:00'] }],
  ])('accepts latestEventAt %s', (_name, filters) => {
    expect(toBoardQuery(input(filters)).query.filters).toEqual(filters);
  });

  it('caps the ids of one request across selection and filters', () => {
    const many = Array.from({ length: MAX_IDS_PER_QUERY / 2 + 1 }, (_, i) => String(i));
    const query: BoardQueryInput = { ...input({ wolfFilter: many }), selection: { foxIds: many } };
    expect(() => toBoardQuery(query)).toThrow(`at most ${MAX_IDS_PER_QUERY} ids`);
  });

  it('keeps the parsed query unchanged otherwise', () => {
    const parsed: BoardQuery = toBoardQuery(input({ fang: ['a'] })).query;
    expect(parsed.filters).toEqual({ fang: ['a'] });
  });
});

describe('configuration cross-checks (SVC-15)', () => {
  it.each<[string, Record<string, string>, RegExp]>([
    ['backoff that would spin', { HERD_FENCE_BACKOFF_BASE_MS: '0' }, /HERD_FENCE_BACKOFF_BASE_MS/],
    ['retry max below base', { HERD_RETRY_BASE_MS: '5000', HERD_RETRY_MAX_MS: '1000' }, /HERD_RETRY_MAX_MS/],
    ['more evaluations than connections', { HERD_PG_POOL_MAX: '2', HERD_READ_CONCURRENCY: '4' }, /POOL_MAX/],
    ['statement timeout off', { HERD_PG_STATEMENT_TIMEOUT_MS: '0' }, /STATEMENT_TIMEOUT/],
  ])('rejects %s', (_name, env, message) => {
    expect(() => loadServiceConfig(env)).toThrow(message);
  });
});

describe('DatabaseReadAdmission queue exits (SVC-08)', () => {
  it('lets a queued task leave at its deadline or on abort, and never starts it', async () => {
    const { DatabaseReadAdmission, ReadAdmissionWaitError } =
      await import('../src/consistency/database-read-admission');
    const limiter = new DatabaseReadAdmission(1);
    let release: () => void = () => undefined;
    const busy = limiter.run(() => new Promise<void>((resolve) => (release = resolve)));
    const started: string[] = [];
    const late = limiter.run(async () => started.push('late'), { deadline: Date.now() + 20 });
    const controller = new AbortController();
    const aborted = limiter.run(async () => started.push('aborted'), { signal: controller.signal });
    controller.abort();
    await expect(aborted).rejects.toMatchObject({ exitReason: 'aborted' });
    await expect(late).rejects.toBeInstanceOf(ReadAdmissionWaitError);
    expect(limiter.queued).toBe(0);
    release();
    await busy;
    expect(started).toEqual([]);
    expect(limiter.running).toBe(0);
  });
});
