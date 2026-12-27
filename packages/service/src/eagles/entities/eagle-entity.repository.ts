import { Injectable } from '@nestjs/common';
import type { EagleEntity } from '@herd/contract';
import type { Knex } from 'knex';
import { asKnexBinding } from '../../database/sql-parameters';
import { FETCH_EAGLE_ENTITIES_SQL, FETCH_EAGLE_VERSIONS_SQL } from './eagle-entity.queries';
import type { EagleEntityRow, EagleVersionRow } from './eagle-entity.repository.types';
import type { QueryRows } from '../../database/sql.types';

@Injectable()
export class EagleEntityRepository {
  async fetchEaglesByIds(eagleIds: readonly string[], transaction: Knex.Transaction): Promise<EagleEntity[]> {
    const { rows } = await transaction.raw<QueryRows<EagleEntityRow>>(FETCH_EAGLE_ENTITIES_SQL, [
      asKnexBinding(eagleIds),
    ]);

    return rows.map(({ data, version }) => ({ ...data, version }));
  }

  async fetchEagleVersions(
    eagleIds: readonly string[],
    transaction: Knex.Transaction,
  ): Promise<Map<string, string>> {
    const { rows } = await transaction.raw<QueryRows<EagleVersionRow>>(FETCH_EAGLE_VERSIONS_SQL, [
      asKnexBinding(eagleIds),
    ]);

    return new Map(rows.map(({ id, version }) => [id, version]));
  }
}
