export interface MaintenanceJob {
  readonly name: string;
  readonly statement: string;
  readonly rowLimit: number;
  readonly parametersAfterRowLimit: readonly number[];
  readonly intervalMs: number;
}

export interface HandledRowsRow {
  readonly handled_rows: string;
}

export type RunJobOnce = () => Promise<number>;
