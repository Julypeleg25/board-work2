import { entityDataChanges } from './change-log';
import type { BatchContext, StateChange } from './context';
import type { PartName } from './parts';

/**
 * One aggregator per source entity type. It is told which source ids changed (from that entity's monitor), works
 * out which eagles are affected, and asks for the flat-row parts it feeds to be recomputed. It also writes the
 * change-log rows the board service needs for changes that do not alter a flat row.
 */
export interface AggregatorDef {
  entity: string;
  /** `<schema>.<name>_sync` / `<schema>.<name>_monitor`. Absent: no twin, the whole table is compared periodically. */
  twin?: { sync: string; monitor: string };
  /** Parts whose sequence this aggregator stamps. */
  ownParts: PartName[];
  /** Relevant fields remembered per source entity; `SELECT id, fields FROM <table>` without a WHERE clause. */
  stateSelect?: string;
  handle(context: BatchContext, ids: string[]): Promise<void>;
}

const EAGLES_BY = (column: string) =>
  `SELECT e."${column}"::text AS key, e.id::text AS id FROM herd.eagle e WHERE e."${column}" = ANY($1::text[])`;
const EAGLES_OF_DENS = `SELECT f.id::text AS key, e.id::text AS id
  FROM herd.fox f JOIN herd.eagle e ON e."foxId" = f."denId"`;

const state = (table: string, fields: string) =>
  `SELECT id::text AS id, jsonb_build_object(${fields}) AS fields FROM ${table}`;

const all = (grouped: Map<string, string[]>) => [...grouped.values()].flat();
const of = (grouped: Map<string, string[]>, keys: string[]) => keys.flatMap((key) => grouped.get(key) ?? []);
const differs = (change: StateChange, field: string) =>
  change.status !== 'same' &&
  JSON.stringify(change.current?.[field] ?? null) !== JSON.stringify(change.previous?.[field] ?? null);
const replaced = (change: StateChange) => change.status === 'new' || change.status === 'deleted';
const idsOf = (changes: StateChange[]) => changes.map((change) => change.id);
const sortedKeys = (keys: Iterable<string>) => [...new Set(keys)].sort();

const eagle: AggregatorDef = {
  entity: 'eagle',
  twin: { sync: 'herd.eagle_sync', monitor: 'herd.eagle_monitor' },
  ownParts: ['eagle'],
  async handle(context, ids) {
    const result = await context.syncFlat(ids, ['eagle']);
    const inserted = new Set(result.inserted);
    // A touched eagle may have changed only in its payload or timestamps: tell the service its entity data moved.
    context.log(...entityDataChanges(result.present.filter((id) => !inserted.has(id))));
  },
};

const moose: AggregatorDef = {
  entity: 'moose',
  twin: { sync: 'herd.moose_sync', monitor: 'herd.moose_monitor' },
  ownParts: ['moose'],
  async handle(context, ids) {
    const eagles = all(await context.pairs(EAGLES_BY('mooseId'), [ids]));
    await context.syncFlat(eagles, ['moose']);
    context.log(...entityDataChanges(eagles));
  },
};

const otter: AggregatorDef = {
  entity: 'otter',
  twin: { sync: 'herd.otter_sync', monitor: 'herd.otter_monitor' },
  ownParts: ['otter'],
  stateSelect: state('herd.otter', `'name', name`),
  async handle(context, ids) {
    const renamed = idsOf((await context.diffState('otter', ids, this.stateSelect!)).filter((c) => c.status !== 'same'));
    const eagles = await context.pairs(EAGLES_BY('otterId'), [ids]);
    await context.syncFlat(of(eagles, renamed), ['otter']);
    if (renamed.length)
      context.log({ kind: 3, eagle_id: '0', operation: 'U', keys: ['options:*'], impact: 4, source_table: 'otter' });
    context.log(...entityDataChanges(all(eagles)));
  },
};

const fox: AggregatorDef = {
  entity: 'fox',
  twin: { sync: 'herd.fox_sync', monitor: 'herd.fox_monitor' },
  ownParts: ['fox'],
  async handle(context, ids) {
    // Current den of each fox, plus the rows that still show the fox (its den may have changed, or it is gone).
    const eagles = [
      ...all(await context.pairs(`${EAGLES_OF_DENS} WHERE f.id = ANY($1::text[])`, [ids])),
      ...(await context.ids('SELECT eagle_id AS id FROM board.eagle_row WHERE fox_id = ANY($1::text[])', [ids])),
    ];
    await context.syncFlat(eagles, ['fox', 'boar']);
    context.log(...entityDataChanges(eagles));
  },
};

const boar: AggregatorDef = {
  entity: 'boar',
  twin: { sync: 'herd.boar_sync', monitor: 'herd.boar_monitor' },
  ownParts: ['boar'],
  stateSelect: state('herd.boar', `'name', name, 'number', number`),
  async handle(context, ids) {
    const changes = (await context.diffState('boar', ids, this.stateSelect!)).filter((c) => c.status !== 'same');
    if (!changes.length) return;
    const changed = idsOf(changes);
    const eagles = await context.pairs(
      `SELECT r.fox_boar_id AS key, r.eagle_id AS id FROM board.eagle_row r WHERE r.fox_boar_id = ANY($1::text[])
       UNION
       SELECT f."boarId"::text, e.id::text FROM herd.fox f JOIN herd.eagle e ON e."foxId" = f."denId"
        WHERE f."boarId" = ANY($1::text[])`,
      [changed],
    );
    const renamed = idsOf(changes.filter((change) => replaced(change) || differs(change, 'name')));
    await context.syncFlat(of(eagles, renamed), ['boar']);
    if (renamed.length)
      context.log({
        kind: 3,
        eagle_id: '0',
        operation: 'U',
        keys: sortedKeys(renamed.map((id) => `boar:${id}`)),
        impact: 4,
        source_table: 'boar',
      });
    const renumbered = idsOf(changes.filter((change) => replaced(change) || differs(change, 'number')));
    context.log(...entityDataChanges(of(eagles, renumbered)));
  },
};

const owl: AggregatorDef = {
  entity: 'owl',
  twin: { sync: 'herd.owl_sync', monitor: 'herd.owl_monitor' },
  ownParts: [],
  stateSelect: state('herd.owl', `'name', name, 'number', number`),
  async handle(context, ids) {
    const changed = idsOf((await context.diffState('owl', ids, this.stateSelect!)).filter((c) => c.status !== 'same'));
    if (!changed.length) return;
    context.log(
      ...entityDataChanges(all(await context.pairs(`${EAGLES_OF_DENS} WHERE f."owlId" = ANY($1::text[])`, [changed]))),
    );
  },
};

const wolf: AggregatorDef = {
  entity: 'wolf',
  twin: { sync: 'herd.wolf_sync', monitor: 'herd.wolf_monitor' },
  ownParts: ['wolf'],
  stateSelect: state('herd.wolf', `'name', name, 'hawkIds', "hawkIds"`),
  async handle(context, ids) {
    const changes = await context.diffState('wolf', ids, this.stateSelect!);
    // Members now (source) and members the flat rows still show. A wolf whose labels are unchanged affects only
    // the eagles that joined or left it.
    const [membersNow, membersBefore] = await Promise.all([
      context.pairs(
        `SELECT w.id::text AS key, e.id::text AS id FROM herd.wolf w
           JOIN herd.eagle e ON e."featherCode" = ANY(w."preyIds") WHERE w.id = ANY($1::text[])`,
        [ids],
      ),
      context.pairs(
        `SELECT member.id AS key, r.eagle_id AS id FROM board.eagle_row r
          CROSS JOIN LATERAL unnest(r.wolf_ids) AS member(id)
          WHERE r.wolf_ids && $1::text[] AND member.id = ANY($1::text[])`,
        [ids],
      ),
    ]);
    const affected: string[] = [];
    const relabelled = new Set(idsOf(changes.filter((change) => change.status !== 'same')));
    for (const id of new Set(ids)) {
      const now = new Set(membersNow.get(id) ?? []);
      const before = new Set(membersBefore.get(id) ?? []);
      for (const member of now) if (relabelled.has(id) || !before.has(member)) affected.push(member);
      for (const member of before) if (relabelled.has(id) || !now.has(member)) affected.push(member);
    }
    await context.syncFlat(affected, ['wolf', 'hawk']);

    const renamed = changes.filter((change) => replaced(change) || differs(change, 'name'));
    if (renamed.length)
      context.log({
        kind: 3,
        eagle_id: '0',
        operation: 'U',
        keys: sortedKeys(renamed.map((change) => `wolf:${change.id}`)),
        impact: 1,
        source_table: 'wolf',
      });
    const optionKeys = changes
      .filter((change) => change.status !== 'same')
      .flatMap((change) => [
        `wolf:${change.id}`,
        ...[change.current, change.previous].flatMap((fields) =>
          ((fields?.hawkIds as string[] | undefined) ?? []).map((hawkId) => `hawk:${hawkId}`),
        ),
      ]);
    if (optionKeys.length)
      context.log({
        kind: 3,
        eagle_id: '0',
        operation: 'U',
        keys: sortedKeys(optionKeys),
        impact: 4,
        source_table: 'wolf',
      });
  },
};

const hawk: AggregatorDef = {
  entity: 'hawk',
  twin: { sync: 'herd.hawk_sync', monitor: 'herd.hawk_monitor' },
  ownParts: ['hawk'],
  stateSelect: state('herd.hawk', `'name', name`),
  async handle(context, ids) {
    const renamed = idsOf((await context.diffState('hawk', ids, this.stateSelect!)).filter((c) => c.status !== 'same'));
    if (!renamed.length) return;
    await context.syncFlat(
      await context.ids('SELECT eagle_id AS id FROM board.eagle_row WHERE hawk_ids && $1::text[]', [renamed]),
      ['hawk'],
    );
    context.log({
      kind: 3,
      eagle_id: '0',
      operation: 'U',
      keys: sortedKeys(renamed.map((id) => `hawk:${id}`)),
      impact: 5,
      source_table: 'hawk',
    });
  },
};

const elephant: AggregatorDef = {
  entity: 'elephant',
  twin: { sync: 'herd.elephant_sync', monitor: 'herd.elephant_monitor' },
  ownParts: ['elephant'],
  stateSelect: state('herd.elephant', `'callSign', "callSign"`),
  async handle(context, ids) {
    const relabelled = idsOf(
      (await context.diffState('elephant', ids, this.stateSelect!)).filter((c) => c.status !== 'same'),
    );
    const [listedNow, listedBefore, labelled] = await Promise.all([
      context.pairs(
        `SELECT l.id::text AS key, member.id::text AS id FROM herd.elephant l
          CROSS JOIN LATERAL unnest(l."eagleIds") AS member(id) WHERE l.id = ANY($1::text[])`,
        [ids],
      ),
      context.pairs(
        `SELECT member.id AS key, r.eagle_id AS id FROM board.eagle_row r
          CROSS JOIN LATERAL unnest(r.elephant_ids) AS member(id)
          WHERE r.elephant_ids && $1::text[] AND member.id = ANY($1::text[])`,
        [ids],
      ),
      // Call signs reach a row through the eagle's own elephant list, not through the elephant's eagle list.
      relabelled.length
        ? context.ids(`SELECT e.id::text AS id FROM herd.eagle e WHERE e."elephantIds" ?| $1::text[]`, [relabelled])
        : Promise.resolve([]),
    ]);
    const affected = [...labelled];
    for (const id of new Set(ids)) {
      const now = new Set(listedNow.get(id) ?? []);
      const before = new Set(listedBefore.get(id) ?? []);
      for (const member of now) if (!before.has(member)) affected.push(member);
      for (const member of before) if (!now.has(member)) affected.push(member);
    }
    await context.syncFlat(affected, ['elephant']);
  },
};

const hornet: AggregatorDef = {
  entity: 'hornet',
  twin: { sync: 'zoo.hornet_sync', monitor: 'zoo.hornet_monitor' },
  ownParts: ['hornet'],
  async handle(context, ids) {
    await context.syncFlat(
      await context.ids(`SELECT e.id::text AS id FROM herd.eagle e WHERE e."hornetIds" ?| $1::text[]`, [ids]),
      ['hornet'],
    );
  },
};

/** Policy and score rows point at an eagle; the state remembers which, so a deleted row still finds its eagle. */
const eagleChild = (entity: 'eaglePolicy' | 'eagleScore', part: PartName, fields: string): AggregatorDef => ({
  entity,
  twin: { sync: `herd."${entity}_sync"`, monitor: `herd."${entity}_monitor"` },
  ownParts: [part],
  stateSelect: state(`herd."${entity}"`, fields),
  async handle(context, ids) {
    const changes = (await context.diffState(entity, ids, this.stateSelect!)).filter((c) => c.status !== 'same');
    await context.syncFlat(
      changes.flatMap((change) =>
        [change.current?.eagleId, change.previous?.eagleId].filter((id): id is string => typeof id === 'string'),
      ),
      [part],
    );
  },
});

const badger: AggregatorDef = {
  entity: 'badger',
  twin: { sync: 'herd.badger_sync', monitor: 'herd.badger_monitor' },
  ownParts: [],
  async handle(context, ids) {
    context.log(
      ...entityDataChanges(
        await context.ids(
          `SELECT DISTINCT e.id::text AS id FROM herd.badger b
             JOIN herd.eagle e ON e."attackableIds" @> ARRAY[b.ref]::varchar[] WHERE b.id = ANY($1::text[])`,
          [ids],
        ),
      ),
    );
  },
};

const preset: AggregatorDef = {
  entity: 'preset',
  twin: { sync: 'herd.preset_sync', monitor: 'herd.preset_monitor' },
  ownParts: [],
  stateSelect: state('herd.preset', `'foxIds', "foxIds", 'owlIds', "owlIds", 'boarIds', "boarIds"`),
  async handle(context, ids) {
    for (const change of await context.diffState('preset', ids, this.stateSelect!)) {
      if (change.status === 'same') continue;
      context.log({
        kind: 2,
        eagle_id: change.id,
        operation: change.status === 'deleted' ? 'D' : 'U',
        keys: [`preset:${change.id}`],
        impact: 3,
      });
    }
  },
};

/** No sync/monitor twin: the (small) table is compared with the remembered state on a timer. */
const mooseEssence: AggregatorDef = {
  entity: 'mooseEssence',
  ownParts: [],
  stateSelect: state('herd."mooseEssence"', `'name', name`),
  async handle(context, ids) {
    const renamed = idsOf(
      (await context.diffState('mooseEssence', ids, this.stateSelect!)).filter((c) => c.status !== 'same'),
    );
    if (!renamed.length) return;
    context.log(
      ...entityDataChanges(
        await context.ids(
          `SELECT e.id::text AS id FROM herd.moose m JOIN herd.eagle e ON e."mooseId" = m.id
            WHERE m."essenceId" = ANY($1::text[])`,
          [renamed],
        ),
      ),
    );
  },
};

export const AGGREGATORS: AggregatorDef[] = [
  eagle,
  moose,
  otter,
  fox,
  boar,
  owl,
  wolf,
  hawk,
  elephant,
  hornet,
  eagleChild('eaglePolicy', 'policy', `'eagleId', "eagleId"`),
  eagleChild('eagleScore', 'score', `'eagleId', "eagleId", 'campaignId', "campaignId"`),
  badger,
  preset,
  mooseEssence,
];
