import type { Pool } from 'pg';
import { flatReadSql } from './flat-writer';
import { ALL_PARTS, PARTS } from './parts';

/**
 * The whole flat row computed in one statement, independent of the per-part statements: the join used by the
 * trigger variant's board.sync_eagle_rows(). Used only to check a flat table, whichever variant maintains it.
 */
const ORACLE_SQL = `
  WITH source_rows AS (
    SELECT * FROM herd.eagle source_row WHERE source_row.id = ANY($1::text[])
  ),
  wolf_data AS (
    SELECT source_row.id::text AS eagle_id,
           array_agg(DISTINCT wolf_row.id::text ORDER BY wolf_row.id::text) AS wolf_ids,
           array_agg(DISTINCT wolf_row.name::text ORDER BY wolf_row.name::text) AS wolf_names,
           coalesce(array_agg(DISTINCT hawk_membership.id::text ORDER BY hawk_membership.id::text) FILTER (WHERE hawk_membership.id IS NOT NULL), '{}') AS hawk_ids,
           coalesce(array_agg(DISTINCT hawk_row.name::text ORDER BY hawk_row.name::text) FILTER (WHERE hawk_row.name IS NOT NULL), '{}') AS hawk_names
      FROM source_rows source_row
      JOIN herd.wolf wolf_row ON wolf_row."preyIds" @> ARRAY[source_row."featherCode"]::varchar[]
      LEFT JOIN LATERAL unnest(wolf_row."hawkIds") AS hawk_membership(id) ON true
      LEFT JOIN herd.hawk hawk_row ON hawk_row.id = hawk_membership.id
     GROUP BY source_row.id
  ),
  elephant_selection_data AS (
    SELECT source_row.id::text AS eagle_id,
           array_agg(DISTINCT elephant_row.id::text ORDER BY elephant_row.id::text) AS elephant_ids
      FROM source_rows source_row
      JOIN herd.elephant elephant_row ON elephant_row."eagleIds" @> ARRAY[source_row.id]::varchar[]
     GROUP BY source_row.id
  ),
  elephant_label_data AS (
    SELECT source_row.id::text AS eagle_id,
           array_agg(DISTINCT elephant_row."callSign"::text ORDER BY elephant_row."callSign"::text) FILTER (WHERE elephant_row."callSign" IS NOT NULL) AS call_signs
      FROM source_rows source_row
      JOIN LATERAL jsonb_array_elements_text(source_row."elephantIds") AS elephant_membership(id) ON true
      JOIN herd.elephant elephant_row ON elephant_row.id = elephant_membership.id
     GROUP BY source_row.id
  ),
  hornet_data AS (
    SELECT source_row.id::text AS eagle_id,
           array_agg(hornet_membership.id ORDER BY hornet_membership.id) AS hornet_ids,
           array_agg(hornet_row.trumpet::text ORDER BY hornet_membership.id) FILTER (WHERE hornet_row.trumpet IS NOT NULL) AS trumpets
      FROM source_rows source_row
      JOIN LATERAL (SELECT DISTINCT listed.id FROM jsonb_array_elements_text(source_row."hornetIds") AS listed(id)) AS hornet_membership ON true
      LEFT JOIN zoo.hornet_main hornet_row ON hornet_row.id = hornet_membership.id
     GROUP BY source_row.id
  )
  SELECT source_row.id::text AS eagle_id, to_jsonb(x) AS v
    FROM source_rows source_row
    LEFT JOIN herd.fox   fox_row   ON fox_row."denId" = source_row."foxId"
    LEFT JOIN herd.boar  boar_row  ON boar_row.id = fox_row."boarId"
    LEFT JOIN herd.moose moose_row ON moose_row.id = source_row."mooseId"
    LEFT JOIN herd.otter otter_row ON otter_row.id = source_row."otterId"
    LEFT JOIN wolf_data ON wolf_data.eagle_id = source_row.id::text
    LEFT JOIN elephant_selection_data ON elephant_selection_data.eagle_id = source_row.id::text
    LEFT JOIN elephant_label_data ON elephant_label_data.eagle_id = source_row.id::text
    LEFT JOIN hornet_data ON hornet_data.eagle_id = source_row.id::text
   CROSS JOIN LATERAL (SELECT
      source_row."mooseId"::text AS moose_id, source_row."otterId"::text AS otter_id,
      source_row."isGrazing" AS is_grazing, source_row."isAlternative" AS is_alternative,
      source_row."isTimeCritical" AS is_time_critical, source_row."trailStepNumber"::text AS trail_step_number,
      source_row."groveRank" AS grove_rank, source_row."reserveRank" AS reserve_rank,
      source_row."latestEventAt" AS latest_event_at, source_row."trailStep"::text AS trail_step,
      source_row."roleAndStep"::text AS role_and_step, source_row."tetherStatus"::text AS tether_status,
      source_row."tangleReason"::text AS tangle_reason, source_row.clan::text AS clan,
      source_row."chosenWolvesStatus"::text AS chosen_wolves_status, source_row.fang::text AS fang,
      source_row.tangle::text AS tangle, source_row."huntStatus"::text AS hunt_status,
      source_row."approvalA"::text AS approval_a, source_row."approvalB"::text AS approval_b,
      source_row."approvalC"::text AS approval_c, source_row.method::text AS method,
      source_row."coordinationStatus"::text AS coordination_status, source_row.remark AS remark,
      fox_row.id::text AS fox_id, fox_row."owlId"::text AS fox_owl_id, fox_row."boarId"::text AS fox_boar_id,
      fox_row.name::text AS fox_name, fox_row."owlCall"::text AS owl_call, boar_row.name::text AS boar_name,
      moose_row.id IS NOT NULL AS moose_exists, moose_row."hasPartner" AS moose_has_partner,
      moose_row."isBlocked"::text AS moose_is_blocked, moose_row.code::text AS moose_code,
      moose_row.meadow::text AS moose_meadow, moose_row."biteCause"::text AS moose_bite_cause,
      encode(public.ST_AsEWKB(moose_row.location), 'hex') AS moose_location,
      otter_row.name::text AS otter_name,
      coalesce(wolf_data.wolf_ids, '{}') AS wolf_ids, coalesce(wolf_data.wolf_names, '{}') AS wolf_names,
      coalesce(wolf_data.hawk_ids, '{}') AS hawk_ids, coalesce(wolf_data.hawk_names, '{}') AS hawk_names,
      coalesce(elephant_selection_data.elephant_ids, '{}') AS elephant_ids,
      coalesce(elephant_label_data.call_signs, '{}') AS elephant_call_signs,
      coalesce(hornet_data.hornet_ids, '{}') AS hornet_ids, coalesce(hornet_data.trumpets, '{}') AS hornet_trumpets,
      EXISTS (SELECT 1 FROM herd."eaglePolicy" policy_row WHERE policy_row."eagleId" = source_row.id) AS has_policy,
      coalesce((SELECT array_agg(DISTINCT score_row."campaignId" ORDER BY score_row."campaignId")
                  FROM herd."eagleScore" score_row WHERE score_row."eagleId" = source_row.id), '{}') AS campaign_ids) x`;

export interface VerifyResult {
  eagles: number;
  missing: number;
  extra: number;
  different: number;
  /** Mismatching columns by name, with how many rows differ in each. */
  columns: Record<string, number>;
  examples: { eagleId: string; column: string; expected: unknown; actual: unknown }[];
}

/** Compares board.eagle_row with a full recompute from the source tables. Run it while the source is quiet. */
export async function verify(pool: Pool, chunkSize = 1000): Promise<VerifyResult> {
  const columns = ALL_PARTS.flatMap((name) => PARTS[name].columns.map((column) => column.name));
  const { rows } = await pool.query<{ id: string }>(
    `SELECT id::text AS id FROM herd.eagle UNION SELECT eagle_id FROM board.eagle_row ORDER BY 1`,
  );
  const ids = rows.map((row) => row.id);
  const result: VerifyResult = { eagles: ids.length, missing: 0, extra: 0, different: 0, columns: {}, examples: [] };
  const flatSql = flatReadSql(false);
  for (let offset = 0; offset < ids.length; offset += chunkSize) {
    const chunk = ids.slice(offset, offset + chunkSize);
    // One snapshot for both sides, so a concurrent write cannot look like a difference.
    const client = await pool.connect();
    let expected: Map<string, Record<string, unknown>>;
    let actual: Map<string, Record<string, unknown>>;
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      expected = new Map((await client.query(ORACLE_SQL, [chunk])).rows.map((row) => [row.eagle_id, row.v]));
      actual = new Map((await client.query(flatSql, [chunk])).rows.map((row) => [row.eagle_id, row.v]));
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
    }
    for (const id of chunk) {
      const want = expected.get(id);
      const have = actual.get(id);
      if (want && !have) result.missing++;
      else if (!want && have) result.extra++;
      else if (want && have) {
        let differs = false;
        for (const column of columns) {
          if (JSON.stringify(want[column] ?? null) === JSON.stringify(have[column] ?? null)) continue;
          differs = true;
          result.columns[column] = (result.columns[column] ?? 0) + 1;
          if (result.examples.length < 10)
            result.examples.push({ eagleId: id, column, expected: want[column], actual: have[column] });
        }
        if (differs) result.different++;
      }
    }
  }
  return result;
}
