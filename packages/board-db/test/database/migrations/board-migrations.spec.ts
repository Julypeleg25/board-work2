import { loadMigrationsConfig } from '@herd/sql-migrations';
import { describe, expect, it } from 'vitest';
import { BOARD_MIGRATIONS_LOCATION } from '../../../src/database/migrations/database-migrations.constants';

describe('the migrations of the board', () => {
  it('have a valid configuration file in which every migration is up', () => {
    const migrationsConfig = loadMigrationsConfig(BOARD_MIGRATIONS_LOCATION);

    expect(migrationsConfig).toHaveLength(14);
    expect(migrationsConfig.every(({ state }) => state === 'up')).toBe(true);
  });
});
