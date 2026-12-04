import { createHash } from 'node:crypto';

/**
 * A part is the slice of a flat row that comes from one source entity type. Each part has its own
 * `<part>_seq` / `<part>_hash` pair in board.eagle_row, and one SQL statement that computes it for a set of eagles.
 */
export type PartName =
  | 'eagle'
  | 'fox'
  | 'boar'
  | 'moose'
  | 'otter'
  | 'wolf'
  | 'hawk'
  | 'elephant'
  | 'hornet'
  | 'policy'
  | 'score';

export interface PartColumn {
  name: string;
  /** PostgreSQL type used when the value is sent back for writing. */
  type: string;
  /** Expression that reads the column from flat row alias `r` in a comparable form. Default: the column itself. */
  read?: string;
  /** Expression that converts recordset column `v.<name>` for writing. Default: the value itself. */
  write?: string;
}

export interface Part {
  name: PartName;
  columns: PartColumn[];
  /** Returns `eagle_id` plus every column of the part for the eagles in `$1::text[]` that exist in the source. */
  sql: string;
}

const text = (name: string): PartColumn => ({ name, type: 'text' });
const textArray = (name: string): PartColumn => ({ name, type: 'text[]' });

const FROM_EAGLES = `FROM herd.eagle e WHERE e.id = ANY($1::text[])`;

export const PARTS: Record<PartName, Part> = {
  eagle: {
    name: 'eagle',
    columns: [
      text('moose_id'),
      text('otter_id'),
      { name: 'is_grazing', type: 'boolean' },
      { name: 'is_alternative', type: 'boolean' },
      { name: 'is_time_critical', type: 'boolean' },
      text('trail_step_number'),
      { name: 'grove_rank', type: 'int' },
      { name: 'reserve_rank', type: 'int' },
      { name: 'latest_event_at', type: 'timestamptz' },
      text('trail_step'),
      text('role_and_step'),
      text('tether_status'),
      text('tangle_reason'),
      text('clan'),
      text('chosen_wolves_status'),
      text('fang'),
      text('tangle'),
      text('hunt_status'),
      text('approval_a'),
      text('approval_b'),
      text('approval_c'),
      text('method'),
      text('coordination_status'),
      text('remark'),
    ],
    // `eagle_ref` is not a flat column: it holds the fields other parts are joined through. When its hash changes
    // (or the row is new) every other part of the row is recomputed.
    sql: `SELECT e.id::text AS eagle_id, e."mooseId"::text AS moose_id, e."otterId"::text AS otter_id,
                 e."isGrazing" AS is_grazing, e."isAlternative" AS is_alternative, e."isTimeCritical" AS is_time_critical,
                 e."trailStepNumber"::text AS trail_step_number, e."groveRank" AS grove_rank, e."reserveRank" AS reserve_rank,
                 e."latestEventAt" AS latest_event_at, e."trailStep"::text AS trail_step, e."roleAndStep"::text AS role_and_step,
                 e."tetherStatus"::text AS tether_status, e."tangleReason"::text AS tangle_reason, e.clan::text AS clan,
                 e."chosenWolvesStatus"::text AS chosen_wolves_status, e.fang::text AS fang, e.tangle::text AS tangle,
                 e."huntStatus"::text AS hunt_status, e."approvalA"::text AS approval_a, e."approvalB"::text AS approval_b,
                 e."approvalC"::text AS approval_c, e.method::text AS method,
                 e."coordinationStatus"::text AS coordination_status, e.remark AS remark,
                 jsonb_build_array(e."featherCode", e."mooseId", e."foxId", e."otterId", e."elephantIds", e."hornetIds") AS eagle_ref
            ${FROM_EAGLES}`,
  },
  fox: {
    name: 'fox',
    columns: [text('fox_id'), text('fox_owl_id'), text('fox_boar_id'), text('fox_name'), text('owl_call')],
    sql: `SELECT e.id::text AS eagle_id, f.id::text AS fox_id, f."owlId"::text AS fox_owl_id, f."boarId"::text AS fox_boar_id,
                 f.name::text AS fox_name, f."owlCall"::text AS owl_call
            FROM herd.eagle e LEFT JOIN herd.fox f ON f."denId" = e."foxId"
           WHERE e.id = ANY($1::text[])`,
  },
  boar: {
    name: 'boar',
    columns: [text('boar_name')],
    sql: `SELECT e.id::text AS eagle_id, b.name::text AS boar_name
            FROM herd.eagle e
            LEFT JOIN herd.fox f ON f."denId" = e."foxId"
            LEFT JOIN herd.boar b ON b.id = f."boarId"
           WHERE e.id = ANY($1::text[])`,
  },
  moose: {
    name: 'moose',
    columns: [
      { name: 'moose_exists', type: 'boolean' },
      { name: 'moose_has_partner', type: 'boolean' },
      text('moose_is_blocked'),
      text('moose_code'),
      text('moose_meadow'),
      text('moose_bite_cause'),
      {
        name: 'moose_location',
        type: 'text',
        read: `encode(public.ST_AsEWKB(r.moose_location), 'hex')`,
        write: 'v.moose_location::public.geometry',
      },
    ],
    sql: `SELECT e.id::text AS eagle_id, m.id IS NOT NULL AS moose_exists, m."hasPartner" AS moose_has_partner,
                 m."isBlocked"::text AS moose_is_blocked, m.code::text AS moose_code, m.meadow::text AS moose_meadow,
                 m."biteCause"::text AS moose_bite_cause, encode(public.ST_AsEWKB(m.location), 'hex') AS moose_location
            FROM herd.eagle e LEFT JOIN herd.moose m ON m.id = e."mooseId"
           WHERE e.id = ANY($1::text[])`,
  },
  otter: {
    name: 'otter',
    columns: [text('otter_name')],
    sql: `SELECT e.id::text AS eagle_id, o.name::text AS otter_name
            FROM herd.eagle e LEFT JOIN herd.otter o ON o.id = e."otterId"
           WHERE e.id = ANY($1::text[])`,
  },
  wolf: {
    name: 'wolf',
    columns: [textArray('wolf_ids'), textArray('wolf_names'), textArray('hawk_ids')],
    sql: `SELECT e.id::text AS eagle_id,
                 coalesce(array_agg(DISTINCT w.id::text ORDER BY w.id::text) FILTER (WHERE w.id IS NOT NULL), '{}') AS wolf_ids,
                 coalesce(array_agg(DISTINCT w.name::text ORDER BY w.name::text) FILTER (WHERE w.id IS NOT NULL), '{}') AS wolf_names,
                 coalesce(array_agg(DISTINCT member.id::text ORDER BY member.id::text) FILTER (WHERE member.id IS NOT NULL), '{}') AS hawk_ids
            FROM herd.eagle e
            LEFT JOIN herd.wolf w ON w."preyIds" @> ARRAY[e."featherCode"]::varchar[]
            LEFT JOIN LATERAL unnest(w."hawkIds") AS member(id) ON true
           WHERE e.id = ANY($1::text[])
           GROUP BY e.id`,
  },
  hawk: {
    name: 'hawk',
    columns: [textArray('hawk_names')],
    sql: `SELECT e.id::text AS eagle_id,
                 coalesce(array_agg(DISTINCT h.name::text ORDER BY h.name::text) FILTER (WHERE h.name IS NOT NULL), '{}') AS hawk_names
            FROM herd.eagle e
            LEFT JOIN herd.wolf w ON w."preyIds" @> ARRAY[e."featherCode"]::varchar[]
            LEFT JOIN LATERAL unnest(w."hawkIds") AS member(id) ON true
            LEFT JOIN herd.hawk h ON h.id = member.id
           WHERE e.id = ANY($1::text[])
           GROUP BY e.id`,
  },
  elephant: {
    name: 'elephant',
    columns: [textArray('elephant_ids'), textArray('elephant_call_signs')],
    sql: `SELECT e.id::text AS eagle_id,
                 coalesce((SELECT array_agg(DISTINCT listing.id::text ORDER BY listing.id::text)
                             FROM herd.elephant listing WHERE listing."eagleIds" @> ARRAY[e.id]::varchar[]), '{}') AS elephant_ids,
                 coalesce((SELECT array_agg(DISTINCT listed."callSign"::text ORDER BY listed."callSign"::text)
                                    FILTER (WHERE listed."callSign" IS NOT NULL)
                             FROM jsonb_array_elements_text(e."elephantIds") AS member(id)
                             JOIN herd.elephant listed ON listed.id = member.id), '{}') AS elephant_call_signs
            ${FROM_EAGLES}`,
  },
  hornet: {
    name: 'hornet',
    columns: [textArray('hornet_ids'), textArray('hornet_trumpets')],
    // One trumpet per distinct hornet id, in id order: two hornets sharing a trumpet list it twice.
    sql: `SELECT e.id::text AS eagle_id,
                 coalesce(listed.hornet_ids, '{}') AS hornet_ids, coalesce(listed.hornet_trumpets, '{}') AS hornet_trumpets
            FROM herd.eagle e
            LEFT JOIN LATERAL (
              SELECT array_agg(member.id ORDER BY member.id) AS hornet_ids,
                     array_agg(h.trumpet::text ORDER BY member.id) FILTER (WHERE h.trumpet IS NOT NULL) AS hornet_trumpets
                FROM (SELECT DISTINCT entry.id FROM jsonb_array_elements_text(e."hornetIds") AS entry(id)) member
                LEFT JOIN zoo.hornet_main h ON h.id = member.id) listed ON true
           WHERE e.id = ANY($1::text[])`,
  },
  policy: {
    name: 'policy',
    columns: [{ name: 'has_policy', type: 'boolean' }],
    sql: `SELECT e.id::text AS eagle_id,
                 EXISTS (SELECT 1 FROM herd."eaglePolicy" p WHERE p."eagleId" = e.id) AS has_policy
            ${FROM_EAGLES}`,
  },
  score: {
    name: 'score',
    columns: [{ name: 'campaign_ids', type: 'int[]' }],
    sql: `SELECT e.id::text AS eagle_id,
                 coalesce((SELECT array_agg(DISTINCT s."campaignId" ORDER BY s."campaignId")
                             FROM herd."eagleScore" s WHERE s."eagleId" = e.id), '{}') AS campaign_ids
            ${FROM_EAGLES}`,
  },
};

export const ALL_PARTS = Object.keys(PARTS) as PartName[];
export const DEPENDENT_PARTS = ALL_PARTS.filter((part) => part !== 'eagle');

/** 64-bit hash of a JSON-serializable value, as the decimal text of a signed bigint. */
export function hashOf(value: unknown): string {
  const digest = createHash('md5').update(JSON.stringify(value)).digest();
  return digest.readBigInt64BE(0).toString();
}

/** Hash of one part of one eagle: its column values in column order. */
export function partHash(part: Part, values: Record<string, unknown>): string {
  return hashOf(part.columns.map((column) => values[column.name] ?? null));
}
