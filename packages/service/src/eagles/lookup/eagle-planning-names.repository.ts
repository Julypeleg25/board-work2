import { Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import type { EaglePlanningNames } from '@herd/contract';
import { FETCH_EAGLE_PLANNING_NAMES_SQL } from './eagle-planning-names.queries';
import type { SingleQueryRow } from '../../database/sql.types';

@Injectable()
export class EaglePlanningNamesRepository {
  async fetchEaglePlanningNames(eagleId: string, transaction: Knex.Transaction): Promise<EaglePlanningNames> {
    const {
      rows: [planningNames],
    } = await transaction.raw<SingleQueryRow<EaglePlanningNames>>(FETCH_EAGLE_PLANNING_NAMES_SQL, [eagleId]);

    return planningNames;
  }
}
