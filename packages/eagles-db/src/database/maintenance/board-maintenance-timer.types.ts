export interface BoardQueueState {
  readonly queuedRows: number;
  readonly failedRows: number;
  readonly oldestWaitingSeconds: number | null;
}

export interface MaintenanceJob {
  readonly statement: string;
  readonly batchRows: number;
  readonly parametersAfterBatchRows: readonly number[];
  readonly intervalMs: number;
  readonly isQueueStateReported: boolean;
}

export interface HandledRowsRow {
  handled_rows: string | number;
}

export interface QueueStateRow {
  queued_rows: number;
  failed_rows: number;
  oldest_waiting_seconds: number | null;
}

export type ReportError = (message: string, error: unknown) => void;

export type ReportQueueState = (queueState: BoardQueueState) => void;

export type StopBoardMaintenance = () => void;
