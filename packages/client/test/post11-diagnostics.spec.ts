import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import { createClientDiagnosticReporter, ClientDiagnostic } from '../src/diagnostics/client-diagnostics';
import { localSavedBoardsStorage } from '../src/effects/herd-streams';
import { HerdApi, toBoardCountEvent } from '../src/transport/herd-api';
import type { HerdSocket } from '../src/transport/herd-socket';
import { NEVER, of } from 'rxjs';

describe('bounded client failure diagnostics', () => {
  it('reports failed selection releases without exposing payloads or interrupting other operations', async () => {
    const events: ClientDiagnostic[] = [];
    let releases = 0;
    const socket: HerdSocket = {
      reconnected$: NEVER,
      state$: of('connected'),
      subscribe: () => NEVER,
      dispose: async () => undefined,
      execute: async <Value>(_document: string, _variables, field: string): Promise<Value> => {
        if (field === 'releaseSelection') {
          releases += 1;
          throw new Error('private release payload');
        }
        return { handle: 'opaque-selection', ids: 1 } as Value;
      },
    };
    const client = new HerdApi(socket, (event) => events.push(event));
    for (let requestIndex = 0; requestIndex < 10; requestIndex++) {
      const subscription = client
        .boardCount('board', {
          herdEnvironment: 'LOCAL',
          selection: { foxIds: ['1'] },
          filters: {},
        })
        .subscribe();
      await new Promise((resolve) => setTimeout(resolve, 0));
      subscription.unsubscribe();
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(releases).toBe(10);
    expect(events).toEqual([{ code: 'selection_release_failed', suppressed: 0, failedWrites: 0 }]);
    expect(JSON.stringify(events)).not.toContain('private');
    client.dispose();
  });
  it('bounds malformed count bursts without passing wire payloads to the sink', () => {
    const events: ClientDiagnostic[] = [];
    let time = 0;
    const report = createClientDiagnosticReporter(
      (event) => events.push(event),
      () => time,
    );
    for (let i = 0; i < 10_000; i++)
      expect(toBoardCountEvent({ total: null, private: 'payload' }, report)).toBeUndefined();
    expect(events).toEqual([{ code: 'malformed_count_event', suppressed: 0, failedWrites: 0 }]);
    time = 10_000;
    toBoardCountEvent(null, report);
    expect(events[1]).toEqual({ code: 'malformed_count_event', suppressed: 9999, failedWrites: 0 });
    expect(JSON.stringify(events)).not.toContain('payload');
  });

  it('keeps a working session when storage reads or writes fail and reports each bounded category', () => {
    const events: ClientDiagnostic[] = [];
    const report = createClientDiagnosticReporter(
      (event) => events.push(event),
      () => 0,
    );
    const storage = localSavedBoardsStorage(
      {
        getItem: () => {
          throw new Error('blocked');
        },
        setItem: () => {
          throw new Error('quota');
        },
      },
      report,
    );
    expect(storage.load()).toEqual([]);
    for (let i = 0; i < 10_000; i++) storage.save([]);
    expect(events.map((event) => event.code)).toEqual(['storage_read_failed', 'storage_write_failed']);
    const corrupted = localSavedBoardsStorage({ getItem: () => '{bad', setItem: () => undefined }, report);
    expect(corrupted.load()).toEqual([]);
    expect(events).toHaveLength(2);
  });

  it('catches an exception from accessing the browser storage property itself', () => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const events: ClientDiagnostic[] = [];
    try {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        get() {
          throw new Error('storage access denied');
        },
      });
      const storage = localSavedBoardsStorage(
        undefined,
        createClientDiagnosticReporter((event) => events.push(event)),
      );
      expect(storage.load()).toEqual([]);
      storage.save([]);
      expect(events.map((event) => event.code)).toEqual(['storage_read_failed', 'storage_write_failed']);
    } finally {
      if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
      else Reflect.deleteProperty(globalThis, 'localStorage');
    }
  });

  it('preserves diagnostic sink failures without replacing business handling', () => {
    const events: ClientDiagnostic[] = [];
    let fail = true,
      time = 0;
    const report = createClientDiagnosticReporter(
      (event) => {
        if (fail) throw new Error('sink');
        events.push(event);
      },
      () => time,
    );
    expect(() => report('storage_write_failed')).not.toThrow();
    fail = false;
    time = 10_000;
    report('storage_write_failed');
    expect(events).toEqual([{ code: 'storage_write_failed', suppressed: 1, failedWrites: 1 }]);
  });
});
