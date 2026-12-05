export interface WalPosition {
  /** Identifies the PostgreSQL system and timeline that produced this WAL. */
  readonly walSourceId: string;
  readonly lsn: bigint;
}
