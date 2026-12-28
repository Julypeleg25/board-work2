import type { EaglePlanningNames } from '@herd/models';
import type { Knex } from 'knex';
import { fetchRows } from '../../database/sql.utils';

export const FETCH_EAGLE_PLANNING_NAMES_SQL = `SELECT
       coalesce(array_agg(DISTINCT wolf_row.name ORDER BY wolf_row.name), '{}') AS "wolfNames",
       coalesce(array_agg(DISTINCT hawk_row.name ORDER BY hawk_row.name)
         FILTER (WHERE hawk_row.name IS NOT NULL), '{}') AS "hawkNames",
       coalesce(array_agg(DISTINCT campaign_row.name ORDER BY campaign_row.name)
         FILTER (WHERE campaign_row.name IS NOT NULL), '{}') AS "campaignNames"
  FROM herd.eagle eagle_row
  JOIN herd.wolf wolf_row ON wolf_row."preyIds" @> ARRAY[eagle_row."featherCode"]::varchar[]
  LEFT JOIN herd.hawk hawk_row ON hawk_row.id = ANY(wolf_row."hawkIds")
  LEFT JOIN herd.campaign campaign_row ON campaign_row.id = hawk_row."campaignId"
 WHERE eagle_row.id = ?`;

export const fetchEaglePlanningNames = async (
  eagleId: string,
  transaction: Knex.Transaction,
): Promise<EaglePlanningNames> => {
  const [planningNames] = await fetchRows<EaglePlanningNames>(transaction, {
    sql: FETCH_EAGLE_PLANNING_NAMES_SQL,
    bindings: [eagleId],
  });

  return planningNames;
};
