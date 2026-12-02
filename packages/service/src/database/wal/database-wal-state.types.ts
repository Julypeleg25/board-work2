export interface PrimaryWalPositionRow {
  system_id: string;
  /** Null when the endpoint is a standby. */
  lsn: string | null;
  timeline: number | null;
}

/** Read-replica WAL replay progress and receiver state, sampled in one statement. */
export interface ReplicaReplayStateRow {
  system_id: string;
  is_in_recovery: boolean;
  can_read_wal_receiver: boolean;
  checkpoint_lsn: string;
  checkpoint_timeline: number;
  current_lsn: string | null;
  receiver_status: string | null;
  receiver_timeline: number | null;
  received_lsn: string | null;
}

export interface QueryWalPositionRow {
  is_in_recovery: boolean;
  current_lsn: string | null;
}
