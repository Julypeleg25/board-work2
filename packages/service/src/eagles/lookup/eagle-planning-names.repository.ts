import { Injectable } from '@nestjs/common';
import type { Knex } from 'knex';
import type { EaglePlanningNames } from '@herd/contract';
import { FETCH_EAGLE_PLANNING_NAMES_SQL } from './eagle-planning-names.queries';

/** Reads planning names directly from the source tables of the caller's snapshot, not from the flat board rows. */
@Injectable()
export class EaglePlanningNamesRepository {
  async fetchEaglePlanningNames(eagleId: string, transaction: Knex.Transaction): Promise<EaglePlanningNames> {
    const { rows } = await transaction.raw<{ rows: [EaglePlanningNames] }>(FETCH_EAGLE_PLANNING_NAMES_SQL, [eagleId]);

    return rows[0];
  }
}
