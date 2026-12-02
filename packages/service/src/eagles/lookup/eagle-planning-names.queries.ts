/**
 * Distinct, sorted planning names of one eagle: wolves whose "preyIds" contain the eagle's feather code and that list
 * at least one existing hawk, those hawks, and their existing campaigns. An aggregate without GROUP BY always returns
 * exactly one row, with empty arrays when the eagle is absent or nothing qualifies. wolf.name is NOT NULL; hawk and
 * campaign names are nullable (and campaign is left-joined), so only those two are filtered.
 */
export const FETCH_EAGLE_PLANNING_NAMES_SQL = `SELECT
       coalesce(array_agg(DISTINCT wolf_row.name ORDER BY wolf_row.name), '{}') AS "wolfNames",
       coalesce(array_agg(DISTINCT hawk_row.name ORDER BY hawk_row.name)
         FILTER (WHERE hawk_row.name IS NOT NULL), '{}') AS "hawkNames",
       coalesce(array_agg(DISTINCT campaign_row.name ORDER BY campaign_row.name)
         FILTER (WHERE campaign_row.name IS NOT NULL), '{}') AS "campaignNames"
  FROM herd.eagle eagle_row
  JOIN herd.wolf wolf_row ON wolf_row."preyIds" @> ARRAY[eagle_row."featherCode"]::varchar[]
  JOIN herd.hawk hawk_row ON hawk_row.id = ANY(wolf_row."hawkIds")
  LEFT JOIN herd.campaign campaign_row ON campaign_row.id = hawk_row."campaignId"
 WHERE eagle_row.id = ?`;
