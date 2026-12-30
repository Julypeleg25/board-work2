export interface JobParameters {
  readonly maxRows: number;
  readonly [name: string]: number;
}

export interface BoardJob {
  readonly name: string;
  readonly statement: string;
  readonly parameters: JobParameters;
  readonly intervalMs: number;
  readonly isSyncQueueStateRecorded: boolean;
}

export interface JobRunResult {
  handledRows: number;
}

export interface SyncQueueState {
  queuedRows: number;
  failedRows: number;
  oldestWaitingSeconds: number | null;
}
