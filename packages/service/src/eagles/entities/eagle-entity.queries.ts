import type { EagleEntity } from '@herd/models';
import type { Knex } from 'knex';
import { asKnexBinding } from '../../database/sql-parameters';
import { fetchRows } from '../../database/sql.utils';
import type { EagleEntityRow, EagleVersionRow } from './eagle-entity.queries.types';

export const EAGLE_ENTITY_DATA_SQL = `
  SELECT eagle_row.id,
         jsonb_build_object(
           'id', eagle_row.id,
           'updatedAt', to_char(
             GREATEST(
               eagle_row."updatedAt",
               moose_row."updatedAt",
               otter_row."updatedAt",
               fox_row."updatedAt",
               components.updated_at
             ) AT TIME ZONE 'UTC',
             'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'
           ),
           'pelt', eagle_row.pelt || jsonb_build_object(
             'stepAndRole',
             coalesce(nullif(eagle_row.pelt->'stepAndRole', 'null'::jsonb), '{}'::jsonb)
               || jsonb_build_object('trailStepNumber', eagle_row."trailStepNumber")
           ),
           'connectedPlans', eagle_row."connectedPlans",
           'moose', coalesce(moose_row.pelt, '{}'::jsonb) || jsonb_build_object(
             'hasPartner', moose_row."hasPartner",
             'isRestricted', moose_row."isRestricted"
           ),
           'mooseEssence', essence_row.name,
           'otterName', otter_row.name,
           'fox', jsonb_build_object('name', fox_row.name, 'number', fox_row.number),
           'owl', jsonb_build_object('name', owl_row.name, 'number', owl_row.number),
           'boar', jsonb_build_object('name', boar_row.name, 'number', boar_row.number),
           'badgers', coalesce(components.documents, '[]'::jsonb),
           'reducedEntity', eagle_row."reducedEntity",
           'priorityFields', jsonb_build_object(
             'trailStep', eagle_row."trailStep",
             'trailStepNumber', eagle_row."trailStepNumber",
             'tetherStatus', eagle_row."tetherStatus",
             'groveRank', eagle_row."groveRank",
             'huntStatus', eagle_row."huntStatus",
             'linkStatus', eagle_row."linkStatus",
             'chosenWolvesStatus', eagle_row."chosenWolvesStatus",
             'isTimeCritical', eagle_row."isTimeCritical",
             'latestEventAt', to_char(
               eagle_row."latestEventAt" AT TIME ZONE 'UTC',
               'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'
             ),
             'mooseCode', moose_row.code
           ),
           'mooseLocation', jsonb_build_object(
             'longitude', ST_X(moose_row.location),
             'latitude', ST_Y(moose_row.location)
           )
         ) AS data
    FROM herd.eagle eagle_row
    LEFT JOIN herd.moose moose_row ON moose_row.id = eagle_row."mooseId"
    LEFT JOIN herd.otter otter_row ON otter_row.id = eagle_row."otterId"
    LEFT JOIN herd.fox fox_row ON fox_row."denId" = eagle_row."foxId"
    LEFT JOIN herd."mooseEssence" essence_row ON essence_row.id = moose_row."essenceId"
    LEFT JOIN herd.owl owl_row ON owl_row.id = fox_row."owlId"
    LEFT JOIN herd.boar boar_row ON boar_row.id = fox_row."boarId"
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(component.pelt ORDER BY membership.ordinal, component.id) AS documents,
             max(component."updatedAt") AS updated_at
        FROM unnest(eagle_row."attackableIds") WITH ORDINALITY membership(key, ordinal)
        JOIN herd.badger component ON component.ref = membership.key
    ) components ON true
   WHERE eagle_row.id = ANY(?::text[])`;

export const FETCH_EAGLE_ENTITIES_SQL = `SELECT data, md5(data::text) AS version FROM (${EAGLE_ENTITY_DATA_SQL}) eagle_entity`;

export const FETCH_EAGLE_VERSIONS_SQL = `SELECT id, md5(data::text) AS version FROM (${EAGLE_ENTITY_DATA_SQL}) eagle_entity`;

export const fetchEaglesByIds = async (
  eagleIds: readonly string[],
  transaction: Knex.Transaction,
): Promise<EagleEntity[]> => {
  const rows = await fetchRows<EagleEntityRow>(transaction, {
    sql: FETCH_EAGLE_ENTITIES_SQL,
    bindings: [asKnexBinding(eagleIds)],
  });

  return rows.map(({ data, version }) => ({ ...data, version }));
};

export const fetchEagleVersions = async (
  eagleIds: readonly string[],
  transaction: Knex.Transaction,
): Promise<Map<string, string>> => {
  const rows = await fetchRows<EagleVersionRow>(transaction, {
    sql: FETCH_EAGLE_VERSIONS_SQL,
    bindings: [asKnexBinding(eagleIds)],
  });

  return new Map(rows.map(({ id, version }) => [id, version]));
};
