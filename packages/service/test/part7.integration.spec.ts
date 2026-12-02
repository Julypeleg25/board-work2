import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EagleView } from '@herd/contract';
import { createTestKnex, loadHerdFixture } from './fixtures/herd-fixture';
import { EagleViewsRepository } from '../src/eagle-views/eagle-views.repository';
import { changedEagleViews } from '../src/eagle-views/changed-item-ids';
import { ChangeJournalReader } from '../src/change-journal/change-journal-reader';

const db = createTestKnex();
const repository = new EagleViewsRepository(db);
const ids = ['101', '102', '103', '104', '105'];
const views: EagleView[] = ['ROW', 'CARD', 'MAP'];
beforeAll(() => loadHerdFixture(db));
afterAll(() => db.destroy());

describe('Part 7 MAP source-to-journal coverage', () => {
  it.each([
    [
      'position',
      `UPDATE herd.moose SET location=ST_SetSRID(ST_MakePoint(12,34),4326) WHERE id='201'`,
      { longitude: 12, latitude: 34 },
    ],
    ['hunt status', `UPDATE herd.eagle SET "huntStatus"='PART7' WHERE id='101'`, { huntStatus: 'PART7' }],
    [
      'tether status',
      `UPDATE herd.eagle SET "tetherStatus"='PART7' WHERE id='101'`,
      { tetherStatus: 'PART7' },
    ],
    ['urgent', `UPDATE herd.eagle SET "isTimeCritical"=false WHERE id='101'`, { isTimeCritical: false }],
    [
      'no location',
      `UPDATE herd.moose SET location=NULL WHERE id='201'`,
      { longitude: null, latitude: null },
    ],
    [
      'location restored',
      `UPDATE herd.moose SET location=ST_SetSRID(ST_MakePoint(13,35),4326) WHERE id='201'`,
      { longitude: 13, latitude: 35 },
    ],
    [
      'reparent',
      `UPDATE herd.eagle SET "mooseId"='202' WHERE id='101'`,
      { longitude: 35.21, latitude: 31.77 },
    ],
    [
      'missing parent',
      `UPDATE herd.eagle SET "mooseId"='999' WHERE id='101'`,
      { longitude: null, latitude: null },
    ],
    ['deleted source', `DELETE FROM herd.eagle WHERE id='101'`, null],
  ])('%s', async (_label, sql, expected) => {
    const before = new Map<EagleView, Map<string, string>>();
    for (const view of views) before.set(view, await repository.readEntityVersions(view, ids));
    const feed = new ChangeJournalReader(db, { pollMs: 1000, pageSize: 100 });
    await feed.poll();
    await db.raw(sql);
    const batch = await feed.poll();
    expect(batch).toBeDefined();
    const routed = changedEagleViews(batch!);
    for (const view of views) {
      const after = await repository.readEntityVersions(view, ids);
      for (const id of ids) {
        if (before.get(view)?.get(id) !== after.get(id))
          expect(routed.get(view), `missed ${view}:${id}`).toContain(id);
      }
    }
    const records = await repository.fetch('MAP', ['101']);
    if (expected === null) expect(records).toEqual([]);
    else expect(records[0].data).toMatchObject(expected);
  });
});
