export type ClientDiagnosticCode =
  'malformed_count_event' | 'storage_read_failed' | 'storage_write_failed' | 'socket_disposal_failed';
export interface ClientDiagnostic {
  readonly code: ClientDiagnosticCode;
  readonly suppressed: number;
  readonly failedWrites: number;
}
export type ClientDiagnosticSink = (event: ClientDiagnostic) => void;
/** Logs one client failure, at most once per code every 10 seconds; repeats are counted as suppressed. */
export type ClientFailureLogger = (code: ClientDiagnosticCode) => void;
const DIAGNOSTIC_INTERVAL_MS = 10_000;
export const consoleDiagnosticSink: ClientDiagnosticSink = (event) =>
  console.warn('Herd Board diagnostic', event);

/** Fixed vocabulary bounds retained keys; no timers, payloads, error text or browser storage contents. */
export const createClientFailureLogger = (
  sink: ClientDiagnosticSink = consoleDiagnosticSink,
  now: () => number = Date.now,
): ClientFailureLogger => {
  const windows = new Map<
    ClientDiagnosticCode,
    { nextAt: number; suppressed: number; failedWrites: number }
  >();
  return (code) => {
    const state = windows.get(code) ?? { nextAt: Number.NEGATIVE_INFINITY, suppressed: 0, failedWrites: 0 };
    windows.set(code, state);
    const time = now();
    if (time < state.nextAt) {
      state.suppressed += 1;
      return;
    }
    state.nextAt = time + DIAGNOSTIC_INTERVAL_MS;
    try {
      sink({ code, suppressed: state.suppressed, failedWrites: state.failedWrites });
      state.suppressed = 0;
      state.failedWrites = 0;
    } catch {
      // Optional diagnostics must not replace count or persistence handling. Retain the delivery obligation.
      state.suppressed += 1;
      state.failedWrites += 1;
    }
  };
};
export const logClientFailureToConsole = createClientFailureLogger();
