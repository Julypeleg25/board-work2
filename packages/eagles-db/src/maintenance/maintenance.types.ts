export interface MaintenanceJob {
  readonly name: string;
  readonly statement: string;
  readonly batchRows: number;
  readonly intervalMs: number;
}

export interface HandledRows {
  readonly handled_rows: string;
}

export type RunBatch = () => Promise<number>;
