export interface JobParameters {
  readonly maxRows: number;
  readonly [name: string]: number;
}

export interface BoardJob {
  readonly name: string;
  readonly statement: string;
  readonly parameters: JobParameters;
  readonly intervalMs: number;
  readonly isQueueStateRecorded: boolean;
}

export interface JobRunResult {
  handledRows: number;
}

export interface QueueState {
  queuedRows: number;
  failedRows: number;
  oldestWaitingSeconds: number | null;
}
