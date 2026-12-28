import knex, { type Knex } from 'knex';
import { APPLICATION_NAME, MAX_CONNECTIONS } from './primary-database.constants';

export const createPrimaryDatabase = (primaryUrl: string): Knex =>
  knex({
    client: 'pg',
    connection: { connectionString: primaryUrl, application_name: APPLICATION_NAME },
    pool: { min: 0, max: MAX_CONNECTIONS },
  });
