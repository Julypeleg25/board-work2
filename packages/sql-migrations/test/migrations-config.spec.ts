import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadMigrationsConfig, parseMigrationsConfig } from '../src/migrations-config';
import { TEST_MIGRATIONS_LOCATION } from './fixtures/test-migrations';

const MIGRATION_NAMES = ['1_first', '2_second'];

const parse = (config: unknown) => parseMigrationsConfig(JSON.stringify(config), MIGRATION_NAMES);

describe('parseMigrationsConfig', () => {
  it('returns the state of every migration in order', () => {
    const config = [
      { name: '1_first', state: 'up' },
      { name: '2_second', state: 'down' },
    ];

    expect(parse(config)).toEqual(config);
  });

  it.each([
    ['a migration is missing', [{ name: '1_first', state: 'up' }]],
    [
      'a migration is listed that does not exist',
      [
        { name: '1_first', state: 'up' },
        { name: '2_second', state: 'up' },
        { name: '3_third', state: 'up' },
      ],
    ],
    [
      'a migration is listed twice',
      [
        { name: '1_first', state: 'up' },
        { name: '1_first', state: 'up' },
        { name: '2_second', state: 'up' },
      ],
    ],
    [
      'the migrations are out of order',
      [
        { name: '2_second', state: 'up' },
        { name: '1_first', state: 'up' },
      ],
    ],
  ])('fails when %s', (_case, config) => {
    expect(() => parse(config)).toThrow('it must list every migration once, in order');
  });

  it('fails when a state is neither up nor down', () => {
    expect(() =>
      parse([
        { name: '1_first', state: 'up' },
        { name: '2_second', state: 'skip' },
      ]),
    ).toThrow(/Invalid migrations configuration:\n- 1.state/);
  });
});

describe('loadMigrationsConfig', () => {
  it('reads the configuration file and the migration folders of the location', () => {
    expect(loadMigrationsConfig(TEST_MIGRATIONS_LOCATION)).toEqual([
      { name: '1_first', state: 'up' },
      { name: '2_second', state: 'up' },
    ]);
  });

  it('fails with the name of the configuration file when it does not list the migration folders', () => {
    expect(() =>
      loadMigrationsConfig({
        ...TEST_MIGRATIONS_LOCATION,
        migrationsDirectory: join(TEST_MIGRATIONS_LOCATION.migrationsDirectory, '1_first'),
      }),
    ).toThrow(
      `${TEST_MIGRATIONS_LOCATION.migrationsConfigFile}: Invalid migrations configuration: it must list every migration once, in order`,
    );
  });

  it('fails with the name of the configuration file when it is not JSON', () => {
    const migrationsConfigFile = join(TEST_MIGRATIONS_LOCATION.migrationsDirectory, '1_first', 'up.sql');

    expect(() => loadMigrationsConfig({ ...TEST_MIGRATIONS_LOCATION, migrationsConfigFile })).toThrow(
      `${migrationsConfigFile}: `,
    );
  });
});
