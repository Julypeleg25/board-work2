import { afterEach, describe, expect, it, vi } from 'vitest';
import { DatabaseReadAdmission, ReadAdmissionWaitError } from '../src/consistency/database-read-admission';
import { HealthController } from '../src/api/http/health.controller';
import { ChangeJournalReader } from '../src/change-journal/change-journal-reader';
import { requireAcceptedDatabaseSource } from '../src/consistency/database-source-guard';
import type { DatabaseSourceGuard } from '../src/consistency/database-source-guard.types';
import { BoardDataUpdater } from '../src/database/refresh-queue/board-data-updater';
import { ServiceConfig } from '../src/config/service-config';

afterEach(() => vi.useRealTimers());
describe('Part 9 lifecycle and queue invariants', () => {
  it('expires a waiter before starting it even if the deadline timer has not run', async () => {
    vi.useFakeTimers();
    const lane = new DatabaseReadAdmission(1, { maxQueued: 2, maxQueueWaitMs: 100 });
    let finish!: () => void;
    const held = lane.run(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    await Promise.resolve();
    const task = vi.fn(async () => 'should not run');
    const queued = lane.run(task).catch((error) => error);
    vi.setSystemTime(Date.now() + 101);
    finish();
    await held;
    expect(await queued).toBeInstanceOf(ReadAdmissionWaitError);
    expect(task).not.toHaveBeenCalled();
    expect(lane.running).toBe(0);
    expect(lane.queued).toBe(0);
  });

  it('gates initial readiness, then retains availability during a transient DB outage', () => {
    let ready = false,
      reconcile = false;
    const feed = {
      isJournalTrackingAvailable: () => ready,
      requiresReconciliation: () => reconcile,
    } as ChangeJournalReader;
    const guard: DatabaseSourceGuard = {
      acceptedDatabaseSourceId: 'S/1',
      isVerificationCurrent: () => true,
      onVerificationAvailabilityChange: () => () => undefined,
      checkDatabaseSource: () => 'accepted',
      start: async () => undefined,
      stop: () => undefined,
    };
    const health = new HealthController(feed, guard, {} as BoardDataUpdater, {} as ServiceConfig);
    expect(() => health.readiness()).toThrow('awaiting initial');
    ready = true;
    expect(health.readiness()).toEqual({ status: 'ok' });
    ready = false;
    expect(health.readiness()).toEqual({ status: 'ok' });
    reconcile = true;
    expect(() => health.readiness()).toThrow('reconciliation');
    reconcile = false;
    expect(health.liveness()).toEqual({ status: 'ok' });
  });

  it('rejects unknown/foreign batch lineage explicitly', () => {
    expect(() => requireAcceptedDatabaseSource({ databaseSourceId: 'a' }, undefined)).toThrow(
      'unaccepted_batch_lineage',
    );
    expect(() => requireAcceptedDatabaseSource({ databaseSourceId: 'a' }, 'b')).toThrow();
    expect(() => requireAcceptedDatabaseSource({ databaseSourceId: 'a' }, 'a')).not.toThrow();
  });
});
