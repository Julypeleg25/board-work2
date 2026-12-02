import { describe, expect, it, vi } from 'vitest';
import { outcomeOf } from '../src/common/metrics';
import { ReadVisibilityTimeoutError } from '../src/consistency/consistent-database-reader.errors';
import { BoardRuntime } from '../src/board-runtime';
import type { ChangeJournalReader } from '../src/change-journal/change-journal-reader';
import type { SharedQueryRegistry } from '../src/registry/shared-query-registry';
import type { EntityVersionSubscriptionRegistry } from '../src/eagles/entities/entity-version-subscriptions';
import type { BoardDataUpdater } from '../src/database/refresh-queue/board-data-updater';
import type { DatabaseSourceGuard } from '../src/consistency/database-source-guard.types';
import { SelectedItemsStore } from '../src/registry/selected-items-store';
import { DatabaseReadAdmission } from '../src/consistency/database-read-admission';
import { createErrorReporter, failureDetails } from '../src/diagnostics/error-reporting';

vi.mock('../src/metrics/board-metrics', () => ({ registerBoardMetrics: vi.fn() }));

describe('bounded diagnostics and shutdown', () => {
  it('bounds log volume during a 10000-query failure burst and reports suppressed failures', () => {
    let now = 0;
    const write = vi.fn();
    const report = createErrorReporter('query_refresh_failed', write, () => now);
    for (let index = 0; index < 10000; index++)
      report(new Error('private SQL payload\n    at private SQL payload'), 'board');
    expect(write).toHaveBeenCalledOnce();
    now = 10000;
    report(Object.assign(new Error('private SQL payload'), { code: '53300' }), 'count', 'count:hash');
    expect(write).toHaveBeenLastCalledWith(
      expect.objectContaining({
        suppressed: 9999,
        scope: 'count',
        operationId: 'count:hash',
        error: expect.objectContaining({ name: 'Error', code: '53300' }),
      }),
    );
    expect(JSON.stringify(write.mock.calls)).not.toContain('private SQL payload');
  });
  it('preserves bounded cause and aggregate details without expanding a cyclic failure', () => {
    const cause = Object.assign(new Error('hidden'), { code: 'ECONNRESET' });
    cause.cause = cause;
    const report = failureDetails(new AggregateError(Array(10000).fill(cause), 'hidden'));
    expect(report.errors).toHaveLength(3);
    expect(report.omittedErrors).toBe(9997);
    expect(report.errors?.[0].code).toBe('ECONNRESET');
    expect(JSON.stringify(report).length).toBeLessThan(5000);
    expect(JSON.stringify(report)).not.toContain('hidden');
  });
  it('propagates sink failures to the owner without starting the successful-write cooldown', () => {
    const now = 0;
    const sinkError = new Error('log sink failed');
    const write = vi.fn().mockImplementationOnce(() => {
      throw sinkError;
    });
    const report = createErrorReporter('feed_failed', write, () => now);
    expect(() => report(new Error('source failure'))).toThrow(sinkError);
    report(new Error('source failure'));
    expect(write).toHaveBeenCalledTimes(2);
    expect(write).toHaveBeenLastCalledWith(expect.objectContaining({ suppressed: 0 }));
  });
  it('keeps arbitrary request-specific reasons out of metric labels', () => {
    const outcomes = new Set(
      Array.from({ length: 10_000 }, (_, index) => outcomeOf({ reason: `request-${index}` })),
    );
    expect([...outcomes]).toEqual(['error']);
    expect(outcomeOf(new ReadVisibilityTimeoutError('lag'))).toBe('replica_lag');
    expect(
      outcomeOf({
        get reason() {
          throw new Error('getter failed');
        },
      }),
    ).toBe('error');
  });
  it('attempts all runtime cleanup after an owner fails and preserves the failures', async () => {
    const workerFailure = new Error('repair close failed');
    const unsubscribeFailure = new Error('transition unsubscribe failed');
    const detached: string[] = [];
    const unsubscribeBatch = vi.fn(() => {
      detached.push('batch');
    });
    const unsubscribeTransition = vi.fn(() => {
      detached.push('transition');
      throw unsubscribeFailure;
    });
    const unsubscribePendingUpdates = vi.fn(() => {
      detached.push('pending updates');
    });
    const unsubscribeVerification = vi.fn(() => {
      detached.push('verification');
    });
    const journal = {
      onBatch: vi.fn(() => unsubscribeBatch),
      onTransition: vi.fn(() => unsubscribeTransition),
      onPendingBoardUpdatesChange: vi.fn(() => unsubscribePendingUpdates),
      start: vi.fn(),
      stop: vi.fn(async () => undefined),
    };
    const guard: DatabaseSourceGuard = {
      acceptedDatabaseSourceId: 'cluster/1',
      isVerificationCurrent: vi.fn(() => true),
      onVerificationAvailabilityChange: vi.fn(() => unsubscribeVerification),
      checkDatabaseSource: vi.fn(() => 'accepted'),
      start: vi.fn(async () => undefined),
      stop: vi.fn(),
    };
    const worker = {
      start: vi.fn(),
      close: vi.fn(async () => {
        throw workerFailure;
      }),
    };
    const registry = { stop: vi.fn() };
    const subscriptions = { dispose: vi.fn() };
    const admission = new DatabaseReadAdmission(1);
    const closeAdmission = vi.spyOn(admission, 'close');
    const runtime = new BoardRuntime(
      journal as unknown as ChangeJournalReader,
      registry as unknown as SharedQueryRegistry,
      new SelectedItemsStore(100000),
      subscriptions as unknown as EntityVersionSubscriptionRegistry,
      guard,
      admission,
      worker as unknown as BoardDataUpdater,
    );
    await runtime.onApplicationBootstrap();
    const stopping = runtime.onApplicationShutdown();
    expect(runtime.onApplicationShutdown()).toBe(stopping);
    await expect(stopping).rejects.toMatchObject({
      errors: [workerFailure, unsubscribeFailure],
    });
    await expect(runtime.onApplicationShutdown()).rejects.toMatchObject({
      errors: [workerFailure, unsubscribeFailure],
    });
    expect(closeAdmission).toHaveBeenCalledOnce();
    expect(worker.close).toHaveBeenCalledOnce();
    expect(journal.stop).toHaveBeenCalledOnce();
    expect(guard.stop).toHaveBeenCalledOnce();
    expect(detached).toEqual(['pending updates', 'verification', 'transition', 'batch']);
    expect(unsubscribeBatch).toHaveBeenCalledOnce();
    expect(unsubscribeTransition).toHaveBeenCalledOnce();
    expect(unsubscribePendingUpdates).toHaveBeenCalledOnce();
    expect(unsubscribeVerification).toHaveBeenCalledOnce();
    expect(registry.stop).toHaveBeenCalledOnce();
    expect(subscriptions.dispose).toHaveBeenCalledOnce();
  });
});
