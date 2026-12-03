import {
  decodeChangeKind,
  decodeChangeImpact,
  decodeChangeOperation,
} from '../src/change-journal/change-event.codec';
import { CHANGE_IMPACT } from '../src/change-journal/change-event';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Knex } from 'knex';
import { BoardQuery, GroupOption, SortOption } from '@herd/contract';
import { buildBoardStatement, buildCountStatement } from '../src/board-query/flat-sql';
import { compileBoardDeps, compileCountDeps } from '../src/board-query/query-dependencies';
import { QueryDependencyIndex, ChangeBatch, ChangeRow } from '../src/registry/board-registry';
import { selectionDependencyKeys, NO_PRESETS } from '../src/registry/selection-keys';
import { ChangeJournalReader } from '../src/change-journal/change-journal-reader';
import { createTestKnex, ID, loadHerdFixture } from './fixtures/herd-fixture';

const db = createTestKnex();
beforeAll(() => loadHerdFixture(db));
afterAll(() => db.destroy());

interface JournalRow {
  seq: string;
  kind: number;
  eagle_id: string;
  op: 'U' | 'D';
  keys: string[];
  impact: number;
  changed_fields: string[] | null;
  dependency_schema_version: number;
  membership_changed: boolean | null;
}
const readChanges = async (trx: Knex.Transaction, after: string): Promise<ChangeBatch> => {
  const { rows } = await trx.raw<{ rows: JournalRow[] }>(
    'SELECT *, seq::text, eagle_id::text FROM board.change_log WHERE seq > ?::bigint',
    [after],
  );
  return {
    tickId: 1,
    at: 0,
    requiredReadVisibility: { databaseSourceId: 'oracle', lsn: 1n, observedOnStandby: false, xmax: 0n },
    rows: rows.map(
      (row): ChangeRow => ({
        seq: BigInt(row.seq),
        kind: decodeChangeKind(row.kind),
        eagleId: row.eagle_id,
        op: decodeChangeOperation(row.op),
        keys: row.keys,
        impact: decodeChangeImpact(row.impact),
        changedFields: row.changed_fields,
        dependencySchemaVersion: row.dependency_schema_version,
        membershipChanged: row.membership_changed ?? undefined,
      }),
    ),
  };
};
const base: BoardQuery = {
  herdEnvironment: 'LOCAL',
  selection: {},
  filters: {},
  groupBy: [],
  sort: { field: 'EAGLE_ID', direction: 'ASC' },
  limit: 2,
};
const queries: BoardQuery[] = [
  base,
  ...Object.values(GroupOption)
    .filter((option) => option !== 'HORNET_NAME')
    .map((group): BoardQuery => ({ ...base, groupBy: [group] })),
  ...Object.values(SortOption).map((field): BoardQuery => ({ ...base, sort: { field, direction: 'DESC' } })),
  { ...base, groupBy: ['WOLF', 'HAWK'], selection: { wolfIds: [ID.w1], hawkIds: [ID.k1] } },
  { ...base, selection: { foxIds: [ID.f1] } },
  { ...base, selection: { foxIds: [ID.f2] } },
  { ...base, selection: { eagleIds: [ID.e1] } },
  { ...base, selection: { elephantIds: [ID.el1] } },
  { ...base, filters: { fang: ['bite'] } },
  { ...base, filters: { clan: 'meadow' } },
  { ...base, filters: { isTimeCritical: true } },
  { ...base, filters: { hasPartner: true } },
  { ...base, filters: { wolfFilter: [ID.w1] } },
  { ...base, filters: { policy: true } },
  { ...base, selection: { campaignId: 7, foxIds: [ID.f1] } },
];
interface OracleConsumer {
  query: BoardQuery;
  mode: 'board' | 'count';
}
const consumers: OracleConsumer[] = queries.flatMap<OracleConsumer>((query) => [
  { query, mode: 'board' },
  { query, mode: 'count' },
]);
const evaluate = async (trx: Knex.Transaction, consumer: OracleConsumer): Promise<string> => {
  const statement =
    consumer.mode === 'board'
      ? buildBoardStatement(consumer.query, NO_PRESETS)
      : buildCountStatement(consumer.query, NO_PRESETS);
  const result = await trx.raw(statement.sql, statement.bindings);
  return JSON.stringify(result.rows);
};

const mutations = [
  `UPDATE herd.eagle SET "latestEventAt"='2040-01-01T00:00:00Z', "updatedAt"="updatedAt"+interval '1 day' WHERE id='101'`,
  `UPDATE herd.eagle SET fang='other' WHERE id='101'`,
  `UPDATE herd.eagle SET clan='other' WHERE id='101'`,
  `UPDATE herd.eagle SET "groveRank"=0 WHERE id='101'`,
  `UPDATE herd.eagle SET "trailStepNumber"=99 WHERE id='101'`,
  `UPDATE herd.eagle SET "trailStep"='new-step' WHERE id='101'`,
  `UPDATE herd.eagle SET "isTimeCritical"=false WHERE id='101'`,
  `UPDATE herd.eagle SET "tetherStatus"='new-status' WHERE id='101'`,
  `UPDATE herd.eagle SET "huntStatus"='FULL' WHERE id='101'`,
  `UPDATE herd.eagle SET "mooseId"=NULL WHERE id='101'`,
  `UPDATE herd.eagle SET "foxId"='den2' WHERE id='101'`,
  `UPDATE herd.eagle SET "otterId"=NULL WHERE id='101'`,
  `UPDATE herd.eagle SET "featherCode"='00000000-0000-4000-8000-000000000099' WHERE id='101'`,
  `UPDATE herd.eagle SET "elephantIds"='["1001"]' WHERE id='101'`,
  `UPDATE herd.eagle SET "hornetIds"='[]' WHERE id='101'`,
  `UPDATE herd.moose SET code='NEW', meadow='new', "biteCause"=NULL WHERE id='201'`,
  `UPDATE herd.moose SET "hasPartner"=false WHERE id='201'`,
  `UPDATE herd.moose SET location=ST_SetSRID(ST_MakePoint(35,33),4326) WHERE id='201'`,
  `UPDATE herd.fox SET name='new-fox', "owlCall"='new-call' WHERE id='301'`,
  `UPDATE herd.fox SET "denId"='new-den' WHERE id='301'`,
  `UPDATE herd.fox SET "owlId"='402', "boarId"='502' WHERE id='301'`,
  `UPDATE herd.wolf SET name='new-wolf' WHERE id='701'`,
  `UPDATE herd.wolf SET "preyIds"='{}' WHERE id='701'`,
  `UPDATE herd.wolf SET "hawkIds"='{802}' WHERE id='701'`,
  `UPDATE herd.hawk SET name='new-hawk' WHERE id='801'`,
  `UPDATE herd.boar SET name='new-boar' WHERE id='501'`,
  `UPDATE herd.otter SET name='new-otter' WHERE id='601'`,
  `UPDATE herd.elephant SET "callSign"='new-elephant', "eagleIds"='{102}' WHERE id='1001'`,
  `UPDATE zoo.hornet_main SET trumpet='new-trumpet' WHERE id='1101'`,
  `DELETE FROM herd."eaglePolicy" WHERE "eagleId"='101'`,
  `UPDATE herd."eagleScore" SET "campaignId"=8 WHERE "eagleId"='102'`,
  `DELETE FROM herd.eagle WHERE id='101'`,
  `INSERT INTO herd.eagle(id,"featherCode","mooseId") VALUES('106','00000000-0000-4000-8000-000000000006','201')`,
];

// Fixed seed gives repeatable mixed NULL/scalar/irrelevant/relationship cases alongside the inventory examples.
let seed = 0x20261119;
for (let trial = 0; trial < 16; trial++) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  const id = ['101', '102', '103', '105'][seed % 4];
  const value = seed % 3 === 0 ? 'NULL' : `'oracle-${seed % 7}'`;
  const samples = [
    `UPDATE herd.eagle SET fang=${value} WHERE id='${id}'`,
    `UPDATE herd.eagle SET clan=${value} WHERE id='${id}'`,
    `UPDATE herd.eagle SET "groveRank"=${seed % 5 === 0 ? 'NULL' : seed % 11} WHERE id='${id}'`,
    `UPDATE herd.eagle SET "updatedAt"="updatedAt"+interval '1 second' WHERE id='${id}'`,
    `UPDATE herd.eagle SET "foxId"=${seed % 2 === 0 ? "'den2'" : 'NULL'} WHERE id='${id}'`,
    `UPDATE herd.wolf SET "preyIds"='{${ID.fc2},${ID.fc1}}' WHERE id='701'`,
  ];
  mutations.push(samples[(seed >>> 8) % samples.length]);
}

describe('optimized routing versus conservative full query reevaluation', () => {
  it.each(mutations)('%s', async (mutation) => {
    const trx = await db.transaction();
    try {
      const before = [];
      for (const consumer of consumers) before.push(await evaluate(trx, consumer));
      const seq = (await trx.raw('SELECT coalesce(max(seq),0)::text AS seq FROM board.change_log')).rows[0]
        .seq;
      await trx.raw(mutation);
      const changes = await readChanges(trx, seq);
      const registry = new QueryDependencyIndex();
      const subscribers = consumers.map(({ mode, query }) => ({
        keys: selectionDependencyKeys(query.selection),
        interests:
          mode === 'board' && query.groupBy.some((group) => group === 'WOLF' || group === 'HAWK')
            ? [CHANGE_IMPACT.BOARD, CHANGE_IMPACT.OPTIONS]
            : [CHANGE_IMPACT.BOARD],
        dependencies: mode === 'board' ? compileBoardDeps(query) : compileCountDeps(query),
        notify: () => undefined,
      }));
      subscribers.forEach((subscriber) => registry.register(subscriber));
      const affected = registry.affected(changes);
      for (let index = 0; index < consumers.length; index++) {
        const after = await evaluate(trx, consumers[index]);
        if (after !== before[index])
          expect(
            affected.has(subscribers[index]),
            `${mutation} missed ${consumers[index].mode} ${JSON.stringify(consumers[index].query)}`,
          ).toBe(true);
      }
    } finally {
      await trx.rollback();
    }
  });

  it('the live feed decodes field identities and scoped repair arrivals/leaves from committed transactions', async () => {
    const feed = new ChangeJournalReader(db, { pollMs: 1000, pageSize: 100 });
    const scopes: unknown[] = [];
    feed.onPendingBoardUpdatesChange((scope) => scopes.push(scope));
    await feed.poll();
    await db.raw(`UPDATE herd.eagle SET fang='feed-delta' WHERE id='101'`);
    expect((await feed.poll())?.rows).toContainEqual(
      expect.objectContaining({
        eagleId: ID.e1,
        changedFields: ['fang'],
        dependencySchemaVersion: 1,
        membershipChanged: false,
      }),
    );
    await db.transaction(async (trx) => {
      await trx.raw(`SET LOCAL board.inline_limit='0'`);
      await trx.raw(`UPDATE herd.eagle SET "foxId"='den2' WHERE id='101'`);
    });
    await feed.poll();
    expect(scopes.at(-1)).toEqual(
      expect.objectContaining({
        pending: true,
        unknown: false,
        keys: expect.arrayContaining(['fox:301', 'fox:302', 'eagle:101']),
      }),
    );
  });
});
