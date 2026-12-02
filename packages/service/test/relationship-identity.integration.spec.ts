import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { BoardQuery, GroupOption, Selection } from '@herd/contract';
import { BoardQueryRepository } from '../src/board/query/board-query.repository';
import { EagleViewsRepository } from '../src/eagle-views/eagle-views.repository';
import { createTestKnex, ID, loadHerdFixture } from './fixtures/herd-fixture';

const db = createTestKnex();
const boards = new BoardQueryRepository(db);
const views = new EagleViewsRepository(db);
beforeEach(() => loadHerdFixture(db));
afterAll(() => db.destroy());
const query = (selection: Selection, groupBy: GroupOption[] = []): BoardQuery => ({
  herdEnvironment: 'LOCAL',
  selection,
  filters: {},
  groupBy,
  sort: { field: 'EAGLE_ID', direction: 'ASC' },
  limit: 10000,
});

describe('Herd relationship identity distinctions', () => {
  it('distinguishes an absent moose reference from a missing moose record through board filters and MAP data', async () => {
    const eagleQuery = query({ eagleIds: ['101'] });
    const existingMooseQuery = { ...eagleQuery, filters: { onlyExistingSites: true } };
    const beforeMap = (await views.fetch('MAP', ['101']))[0];
    await db.raw(`DELETE FROM herd.moose WHERE id='201'`);
    // The approved mandatory gate checks the eagle's moose reference, not moose-row existence.
    expect((await boards.readBoardRows(eagleQuery)).ranked.eagleIds).toEqual(['101']);
    expect((await boards.readBoardRows(existingMooseQuery)).ranked.eagleIds).toEqual([]);
    const missingMap = (await views.fetch('MAP', ['101']))[0];
    expect(missingMap.data).toMatchObject({ longitude: null, latitude: null });
    expect(missingMap.token).not.toBe(beforeMap.token);

    await db.raw(`INSERT INTO herd.moose(id, code, location)
      VALUES('201', 'Restored moose', ST_SetSRID(ST_MakePoint(0, 0), 4326))`);
    expect((await boards.readBoardRows(existingMooseQuery)).ranked.eagleIds).toEqual(['101']);
    const restoredMap = (await views.fetch('MAP', ['101']))[0];
    expect(restoredMap.data).toMatchObject({ longitude: 0, latitude: 0 });
    expect(restoredMap.token).not.toBe(missingMap.token);

    await db.raw(`UPDATE herd.eagle SET "mooseId"=NULL WHERE id='101'`);
    expect((await boards.readBoardRows(eagleQuery)).ranked.eagleIds).toEqual([]);
  });

  it('joins wolf members by legacy reference, never by eagle primary or replication ID', async () => {
    await db.raw(`UPDATE herd.eagle SET "repId"=? WHERE id='103'`, [ID.fc1]);
    await db.raw(`UPDATE herd.wolf SET "preyIds"=ARRAY[?, '103']::varchar[] WHERE id='701'`, [ID.fc1]);
    const result = await boards.readBoardRows(query({ wolfIds: ['701'] }));
    expect(result.ranked.eagleIds).toEqual(['101']);
    await db.raw(`UPDATE herd.eagle SET "featherCode"=? WHERE id='101'`, [ID.fcDangling]);
    expect((await boards.readBoardRows(query({ wolfIds: ['701'] }))).ranked.eagleIds).toEqual([]);
  });

  it('uses fox den keys and re-resolves both sides when a fox den key moves', async () => {
    await db.raw(`UPDATE herd.eagle SET "foxId"='301' WHERE id='101'`);
    expect((await views.fetch('CARD', ['101']))[0].data.foxName).toBeNull();
    expect((await boards.readBoardRows(query({ foxIds: ['301'] }))).ranked.eagleIds).toEqual(['102']);
    await db.raw(`UPDATE herd.fox SET "denId"='next-den' WHERE id='301'`);
    expect((await boards.readBoardRows(query({ foxIds: ['301'] }))).ranked.eagleIds).toEqual([]);
    await db.raw(`UPDATE herd.eagle SET "foxId"='next-den' WHERE id='101'`);
    expect((await boards.readBoardRows(query({ foxIds: ['301'] }))).ranked.eagleIds).toEqual(['101']);
  });

  it('keeps the fox owl-call group independent from normalized owl CARD details', async () => {
    await db.raw(`UPDATE herd.owl SET name='Owl detail changed' WHERE id='401'`);
    const result = await boards.readBoardRows(query({ eagleIds: ['101'] }, ['OWL_CALL']));
    expect(result.groupKeys.get('101')).toEqual(['Hoot']);
    expect((await views.fetch('CARD', ['101']))[0].data.owlName).toBe('Owl detail changed');
    await db.raw(`UPDATE herd.fox SET "owlCall"='Denormalized owl label' WHERE id='301'`);
    expect((await boards.readBoardRows(query({ eagleIds: ['101'] }, ['OWL_CALL']))).groupKeys.get('101')).toEqual([
      'Denormalized owl label',
    ]);
  });

  it('uses fox boar membership rather than the unrelated eagle-side synthetic array', async () => {
    await db.raw(`UPDATE herd.eagle SET "connectedPlanRepIds"='["502"]' WHERE id='101'`);
    const result = await boards.readBoardRows(query({ boarIds: ['501'] }, ['BOAR']));
    expect(result.ranked.eagleIds).toEqual(['101', '102']);
    expect(result.groupKeys.get('101')).toEqual(['Boar One']);
    await db.raw(`UPDATE herd.fox SET "boarId"=NULL WHERE id='301'`);
    expect((await boards.readBoardRows(query({ boarIds: ['501'] }))).ranked.total).toBe(0);
  });

  it('keeps source hawk membership while combining only existing labels as deterministic sets', async () => {
    await db.raw(`UPDATE herd.wolf SET "hawkIds"=ARRAY['802','801','801',NULL,'missing'] WHERE id='701'`);
    const result = await boards.readBoardRows(query({ wolfIds: ['701'] }, ['HAWK']));
    expect(result.ranked.total).toBe(2);
    expect(result.groupKeys.get('101')).toEqual(['Hawk One, Hawk Two']);
    expect(result.groupKeys.get('102')).toEqual(['Hawk One, Hawk Two']);
    const restricted = await boards.readBoardRows(query({ hawkIds: ['801'] }, ['HAWK']));
    expect(restricted.groupKeys.get('101')).toEqual(['Hawk One']);
    const missing = await boards.readBoardRows(query({ hawkIds: ['missing'] }, ['HAWK']));
    expect(missing.ranked.eagleIds).toEqual(['101', '102']);
    expect(missing.groupKeys.get('101')).toEqual([null]);
  });

  it('preserves distinct herd-order directions when source memberships disagree', async () => {
    await db.raw(`UPDATE herd.eagle SET "elephantIds"='["1001"]' WHERE id='105'`);
    const selected = await boards.readBoardRows(query({ elephantIds: ['1001'] }, ['ELEPHANT_IDS']));
    expect(selected.ranked.eagleIds.toSorted()).toEqual(['101', '103']);
    const labeled = await boards.readBoardRows(query({ eagleIds: ['105'] }, ['ELEPHANT_IDS']));
    expect(labeled.groupKeys.get('105')).toEqual(['Tusk']);
    await db.raw('TRUNCATE board.change_log');
    await db.raw(`UPDATE herd.elephant SET "callSign"='Changed elephant call' WHERE id='1001'`);
    const changed = (await db.raw('SELECT DISTINCT eagle_id::text AS id FROM board.change_log ORDER BY id'))
      .rows;
    expect(changed).toEqual([{ id: '105' }]);
    expect((await boards.readBoardRows(query({ elephantIds: ['1001'] }))).ranked.eagleIds.toSorted()).toEqual([
      '101',
      '103',
    ]);
  });
});
