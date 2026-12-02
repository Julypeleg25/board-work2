export interface WalPosition {
  /** PostgreSQL system identifier and timeline ID, joined with '/'. */
  readonly walHistoryId: string;
  readonly lsn: bigint;
}
