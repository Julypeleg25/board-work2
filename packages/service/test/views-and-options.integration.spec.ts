import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FilterOptionsRepository } from '../src/board/filter-options/filter-options.repository';
import { EagleViewsRepository } from '../src/eagle-views/eagle-views.repository';
import { createTestKnex, loadHerdFixture } from './fixtures/herd-fixture';

const db = createTestKnex();
const options = new FilterOptionsRepository(db);
const views = new EagleViewsRepository(db);

beforeAll(async () => {
  await loadHerdFixture(db);
});

afterAll(async () => {
  await db.destroy();
});

describe('filter options', () => {
  it('draws values from the selected eagles that join an existing otter, as the source', async () => {
    // f1 and f2 select e1 (otter t1), e2 (no otter), e3 (otter t2) and e4 (no otter, no moose).
    const result = await options.readFilterOptions({ herdEnvironment: 'LOCAL', selection: { foxIds: ['301', '302'] } });
    expect(result).toEqual({
      otters: [
        { id: '601', name: 'River' },
        { id: '602', name: null }, // listed although it has no name
      ],
      fangs: ['bite'], // 'claw' (e2) and 'tooth' (e4) come from eagles without an otter
      tangles: ['core'], // empty strings are dropped
      tangleReasons: [], // 'deep' belongs to e2
      wolves: [],
      hawks: [],
      boars: [],
    });
  });

  it('lists the selected wolves, the wolves carrying a selected hawk, and the selected boars', async () => {
    const result = await options.readFilterOptions({
      herdEnvironment: 'LOCAL',
      selection: { hawkIds: ['802'], boarIds: ['501'] },
    });
    expect(result.wolves).toEqual([{ id: '702', name: 'Pack B' }]);
    expect(result.hawks).toEqual([{ id: '802', name: 'Hawk Two' }]);
    expect(result.boars).toEqual([{ id: '501', name: 'Boar One' }]);
  });

  it('returns empty options for an empty selection without querying', async () => {
    const result = await options.readFilterOptions({ herdEnvironment: 'LOCAL', selection: { campaignId: 7 } });
    expect(Object.values(result).every((list) => list.length === 0)).toBe(true);
  });
});

describe('eagle views', () => {
  it('returns ROW data with canonical values and a token', async () => {
    const [row] = await views.fetch('ROW', ['101']);
    expect(row).toMatchObject({
      eagleId: '101',
      view: 'ROW',
      data: {
        huntStatus: 'NOT',
        groveRank: 3,
        isTimeCritical: true,
        mooseCode: 'AB-100',
        foxName: 'Den One',
        latestEventAt: '2026-11-17T08:00:00.000000Z',
      },
    });
    expect(row.token).toMatch(/^[0-9a-f]{32}$/);
  });

  it('assembles CARD data from moose, essence, otter, fox, owl, boar and badgers in a fixed order', async () => {
    const [card] = await views.fetch('CARD', ['101']);
    expect(card.data).toMatchObject({
      pelt: { p: 1 },
      moosePelt: { name: 'moose one' },
      mooseHasPartner: true,
      mooseEssence: 'Granite',
      otterName: 'River',
      foxNumber: 'F-1',
      owlName: 'Owl One',
      boarNumber: 'B-1',
      badgers: [{ part: 'one' }, { part: 'two' }],
    });
  });

  it('returns MAP coordinates from the moose location', async () => {
    const [feature] = await views.fetch('MAP', ['102']);
    expect(feature.data).toMatchObject({ longitude: 35.21, latitude: 31.77, huntStatus: 'FULL' });
  });

  it('gives the same token for the same content and omits eagles that do not exist', async () => {
    const first = await views.readEntityVersions('ROW', ['101', '102', 'missing']);
    const second = await views.readEntityVersions('ROW', ['102', '101']);
    expect([...first.keys()].sort()).toEqual(['101', '102']);
    expect(second.get('101')).toBe(first.get('101'));
  });

  it('changes a token when a displayed value changes, also through a related table', async () => {
    const before = await views.readEntityVersions('ROW', ['101', '102']);
    await db.raw(`UPDATE herd.fox SET name = 'Den One renamed' WHERE id = '301'`);
    const after = await views.readEntityVersions('ROW', ['101', '102']);
    expect(after.get('101')).not.toBe(before.get('101'));
    expect(after.get('102')).not.toBe(before.get('102'));
  });

  it('keeps a token when only an undisplayed column changes, whatever the timestamps do', async () => {
    const before = await views.readEntityVersions('ROW', ['101']);
    await db.raw(`UPDATE herd.eagle SET remark = 'changed remark' WHERE id = '101'`);
    expect((await views.readEntityVersions('ROW', ['101'])).get('101')).toBe(before.get('101'));
  });

  it('changes a CARD token when an older component changes (no max-timestamp blind spot)', async () => {
    const before = await views.readEntityVersions('CARD', ['101']);
    await db.raw(`UPDATE herd.badger SET pelt = '{"part":"one, revised"}' WHERE id = 'bd1'`);
    expect((await views.readEntityVersions('CARD', ['101'])).get('101')).not.toBe(before.get('101'));
  });
});
