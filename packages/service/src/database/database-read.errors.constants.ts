export const DATABASE_READ_FAILURE_REASON = {
  READ_DATABASE_LAGGING: 'read_database_lagging',
  DATABASE_SOURCE_CHANGED: 'database_source_changed',
  CHANGE_TRACKING_UNAVAILABLE: 'change_tracking_unavailable',
  READ_DATABASE_PERMISSION_MISSING: 'read_database_permission_missing',
  READ_CANCELLED: 'read_cancelled',
} as const;
