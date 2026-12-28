import { describe, expect, it } from 'vitest';
import { fetchEaglesByIds, fetchEagleVersions } from '../../../src/eagles/entities/eagle-entity.queries';
import { createMockTransaction } from '../../helpers/mock-database';

describe('eagle entity queries', () => {
  it('returns each entity with the version computed from its data', async () => {
    const { raw, transaction } = createMockTransaction([
      { data: { id: '101', otterName: 'River' }, version: 'v1' },
      { data: { id: '102', otterName: null }, version: 'v2' },
    ]);

    await expect(fetchEaglesByIds(['101', '102'], transaction)).resolves.toEqual([
      { id: '101', otterName: 'River', version: 'v1' },
      { id: '102', otterName: null, version: 'v2' },
    ]);
    expect(raw.mock.calls[0][1]).toEqual([['101', '102']]);
  });

  it('returns versions by entity id, leaving out entities that do not exist', async () => {
    const { transaction } = createMockTransaction([{ id: '101', version: 'v1' }]);

    const versionByEntityId = await fetchEagleVersions(['101', '404'], transaction);

    expect(versionByEntityId).toEqual(new Map([['101', 'v1']]));
  });
});
