export const SOURCE_TABLES_REPORT_NAME = 'source tables report';

export const SOURCE_TABLES_REPORT_INTERVAL_MS = 60_000;

export const MISSING_SOURCE_OBJECTS_STATEMENT = `
  SELECT (SELECT count(*)::int FROM board.missing_source_triggers()) AS "missingTriggers",
         (SELECT count(*)::int FROM board.missing_source_indexes()) AS "missingIndexes",
         (SELECT coalesce(array_agg(DISTINCT source_schema || '.' || source_table), '{}')
            FROM board.missing_source_triggers()) AS "tablesWithoutTriggers"`;
