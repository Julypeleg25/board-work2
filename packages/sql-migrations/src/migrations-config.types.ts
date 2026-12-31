export type MigrationState = 'up' | 'down';

export interface MigrationConfig {
  readonly name: string;
  readonly state: MigrationState;
  readonly timesApplied: number;
}
