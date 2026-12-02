export const CHANGE_LOG_READ_RESULT = {
  READ: 'read',
  /** The cleanup job may have deleted rows not read yet, so results may miss changes. */
  MISSED_CHANGES: 'missed-changes',
} as const;
