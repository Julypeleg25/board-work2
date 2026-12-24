import { describe, expect, it } from 'vitest';
import { EagleEntityRepository } from '../../../src/eagles/entities/eagle-entity.repository';
import { createMockTransaction } from '../../helpers/mock-database';

describe('EagleEntityRepository', () => {
  it('returns each entity with the version computed from its data', async () => {
    const { raw, transaction } = createMockTransaction([
      { data: { id: '101', otterName: 'River' }, version: 'v1' },
      { data: { id: '102', otterName: null }, version: 'v2' },
    ]);

    await expect(new EagleEntityRepository().fetchEaglesByIds(['101', '102'], transaction)).resolves.toEqual([
      { id: '101', otterName: 'River', version: 'v1' },
      { id: '102', otterName: null, version: 'v2' },
    ]);
    expect(raw.mock.calls[0][1]).toEqual([['101', '102']]);
  });

  it('returns versions by entity id, leaving out entities that do not exist', async () => {
    const { transaction } = createMockTransaction([{ id: '101', version: 'v1' }]);

    const versionByEntityId = await new EagleEntityRepository().fetchEagleVersions(
      ['101', '404'],
      transaction,
    );

    expect(versionByEntityId).toEqual(new Map([['101', 'v1']]));
  });
});
