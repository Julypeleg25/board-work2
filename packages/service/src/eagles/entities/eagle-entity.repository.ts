import { Injectable } from '@nestjs/common';
import type { EagleEntity } from '@herd/contract';
import type { Knex } from 'knex';
import { asKnexBinding } from '../../database/sql-parameters';
import { EAGLE_ENTITY_DATA_SQL } from './eagle-entity.queries';
import type { EagleEntityRow, EagleVersionRow } from './eagle-entity.repository.types';

@Injectable()
export class EagleEntityRepository {
  async fetchEaglesByIds(eagleIds: readonly string[], transaction: Knex.Transaction): Promise<EagleEntity[]> {
    const { rows } = await transaction.raw<{ rows: EagleEntityRow[] }>(
      `SELECT data, md5(data::text) AS version FROM (${EAGLE_ENTITY_DATA_SQL}) eagle_entity`,
      [asKnexBinding(eagleIds)],
    );

    return rows.map(({ data, version }) => ({ ...data, version }));
  }

  async fetchEagleVersions(
    eagleIds: readonly string[],
    transaction: Knex.Transaction,
  ): Promise<Map<string, string>> {
    const { rows } = await transaction.raw<{ rows: EagleVersionRow[] }>(
      `SELECT id, md5(data::text) AS version FROM (${EAGLE_ENTITY_DATA_SQL}) eagle_entity`,
      [asKnexBinding(eagleIds)],
    );
    const versionsByEntityId = new Map<string, string>();

    for (const { id, version } of rows) versionsByEntityId.set(id, version);

    return versionsByEntityId;
  }
}
