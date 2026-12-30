export interface BoardJob {
  readonly name: string;
  readonly statement: string;
  readonly rowsPerRun: number;
  readonly intervalMs: number;
  readonly isQueueStateReported: boolean;
}

export interface JobRunRow {
  handled_rows: string | number;
}

export interface QueueStateRow {
  queued_rows: number;
  failed_rows: number;
  oldest_waiting_seconds: number | null;
}
