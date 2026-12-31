import type {
  ColumnChange,
  EagleChange,
  ExpectedEagleChanges,
  Notice,
  NoticeChange,
  SourceChange,
} from './source-changes.types';

const FEATHER_CODE_2 = '00000000-0000-4000-8000-000000000002';
const FEATHER_CODE_5 = '00000000-0000-4000-8000-000000000005';

const updateColumn = (table: string, id: string, column: string, value: unknown): ColumnChange => ({
  name: `${table}: ${column} changes`,
  table,
  column,
  statement: { text: `UPDATE ${table} SET "${column}" = ? WHERE id = ?`, bindings: [value, id] },
});

const deleteRow = (table: string, id: string): SourceChange => ({
  name: `${table}: a row is deleted`,
  statement: { text: `DELETE FROM ${table} WHERE id = ?`, bindings: [id] },
});

const insertRow = (table: string, columnsAndValues: string, preparation?: string): SourceChange => ({
  name: `${table}: a row is inserted`,
  preparation,
  statement: { text: `INSERT INTO ${table} ${columnsAndValues}`, bindings: [] },
});

const expectEagles = <TChange extends SourceChange>(
  change: TChange,
  expected: ExpectedEagleChanges,
): EagleChange<TChange> => ({ ...change, ...expected });

const updateEagle = (column: string, value: unknown, flatRow: Record<string, unknown>) =>
  expectEagles(updateColumn('herd.eagle', '101', column, value), { flatRows: { '101': flatRow } });

const updateEagleDetail = (column: string, value: unknown) =>
  expectEagles(updateColumn('herd.eagle', '101', column, value), { entityEagleIds: ['101'] });

const updateMoose = (column: string, value: unknown, flatRow: Record<string, unknown>) =>
  expectEagles(updateColumn('herd.moose', '202', column, value), { flatRows: { '102': flatRow } });

const updateMooseDetail = (column: string, value: unknown) =>
  expectEagles(updateColumn('herd.moose', '201', column, value), { entityEagleIds: ['101', '105'] });

const updateFox = (column: string, value: unknown, flatRow: Record<string, unknown>) =>
  expectEagles(updateColumn('herd.fox', '302', column, value), { flatRows: { '103': flatRow } });

const NO_WOLVES = { wolf_ids: [], wolf_names: [], hawk_ids: [], hawk_names: [] };
const NO_FOX = {
  fox_id: null,
  fox_owl_id: null,
  fox_boar_id: null,
  fox_name: null,
  owl_call: null,
  boar_name: null,
};
const ONLY_FIRST_WOLF = {
  wolf_ids: ['701'],
  wolf_names: ['Pack A'],
  hawk_ids: ['801'],
  hawk_names: ['Hawk One'],
};

export const COLUMN_CHANGES: readonly EagleChange<ColumnChange>[] = [
  updateEagle('featherCode', 'listed-by-no-wolf', NO_WOLVES),
  expectEagles(updateColumn('herd.eagle', '104', 'mooseId', '203'), {
    flatRows: { '104': { moose_id: '203', moose_exists: true, moose_code: 'ZZ-1', moose_meadow: 'North' } },
  }),
  updateEagle('foxId', 'den2', {
    fox_id: '302',
    fox_owl_id: '402',
    fox_boar_id: '502',
    fox_name: 'Den Two',
    owl_call: 'Screech',
    boar_name: 'Boar Two',
  }),
  updateEagle('otterId', '602', { otter_id: '602', otter_name: null }),
  updateEagle('elephantIds', '["1001"]', { elephant_call_signs: ['Tusk'] }),
  updateEagle('hornetIds', '[]', { hornet_ids: [], hornet_trumpets: [] }),
  updateEagle('isGrazing', true, { is_grazing: true }),
  updateEagle('isAlternative', true, { is_alternative: true }),
  updateEagle('isTimeCritical', false, { is_time_critical: false }),
  updateEagle('trailStepNumber', '7', { trail_step_number: '7' }),
  updateEagle('groveRank', 9, { grove_rank: 9 }),
  updateEagle('reserveRank', 9, { reserve_rank: 9 }),
  updateEagle('latestEventAt', '2026-12-01T10:00:00Z', {
    latest_event_at: new Date('2026-12-01T10:00:00Z'),
  }),
  updateEagle('trailStep', 'changed', { trail_step: 'changed' }),
  updateEagle('roleAndStep', 'changed', { role_and_step: 'changed' }),
  updateEagle('tetherStatus', 'changed', { tether_status: 'changed' }),
  updateEagle('tangleReason', 'changed', { tangle_reason: 'changed' }),
  updateEagle('clan', 'changed', { clan: 'changed' }),
  updateEagle('chosenWolvesStatus', 'changed', { chosen_wolves_status: 'changed' }),
  updateEagle('fang', 'changed', { fang: 'changed' }),
  updateEagle('tangle', 'changed', { tangle: 'changed' }),
  updateEagle('huntStatus', 'changed', { hunt_status: 'changed' }),
  updateEagle('approvalA', 'changed', { approval_a: 'changed' }),
  updateEagle('approvalB', 'changed', { approval_b: 'changed' }),
  updateEagle('approvalC', 'changed', { approval_c: 'changed' }),
  updateEagle('method', 'changed', { method: 'changed' }),
  updateEagle('coordinationStatus', 'changed', { coordination_status: 'changed' }),
  updateEagle('remark', 'changed', { remark: 'changed' }),
  updateEagleDetail('pelt', '{"p":2}'),
  updateEagleDetail('attackableIds', ['r1']),
  updateEagleDetail('reducedEntity', '{"r":1}'),
  updateEagleDetail('connectedPlans', '[{"id":"1"}]'),
  updateEagleDetail('linkStatus', 'changed'),
  expectEagles(updateColumn('herd.eagle', '101', 'updatedAt', '2026-12-01T10:00:00Z'), {}),

  updateMoose('meadow', 'changed', { moose_meadow: 'changed' }),
  updateMoose('biteCause', 'changed', { moose_bite_cause: 'changed' }),
  updateMoose('code', 'changed', { moose_code: 'changed' }),
  updateMoose('hasPartner', true, { moose_has_partner: true }),
  updateMoose('isPrevented', 'changed', { moose_is_prevented: 'changed' }),
  updateMoose('location', 'SRID=4326;POINT(34 32)', { moose_location: 'POINT(34 32)' }),
  updateMooseDetail('pelt', '{"name":"changed"}'),
  updateMooseDetail('isRestricted', true),
  updateMooseDetail('essenceId', 'ess2'),
  expectEagles(updateColumn('herd."mooseEssence"', 'ess1', 'name', 'changed'), {
    entityEagleIds: ['101', '105'],
  }),

  expectEagles(updateColumn('herd.otter', '601', 'name', 'changed'), {
    flatRows: { '101': { otter_name: 'changed' } },
  }),

  updateFox('name', 'changed', { fox_name: 'changed' }),
  updateFox('owlCall', 'changed', { owl_call: 'changed' }),
  updateFox('owlId', '401', { fox_owl_id: '401' }),
  updateFox('boarId', '501', { fox_boar_id: '501', boar_name: 'Boar One' }),
  expectEagles(updateColumn('herd.fox', '302', 'denId', 'den3'), {
    flatRows: { '103': NO_FOX },
    entityEagleIds: ['103'],
  }),
  expectEagles(updateColumn('herd.fox', '302', 'number', 'changed'), { entityEagleIds: ['103'] }),

  expectEagles(updateColumn('herd.owl', '402', 'name', 'changed'), { entityEagleIds: ['103'] }),
  expectEagles(updateColumn('herd.owl', '402', 'number', 'changed'), { entityEagleIds: ['103'] }),
  expectEagles(updateColumn('herd.boar', '502', 'name', 'changed'), {
    flatRows: { '103': { boar_name: 'changed' } },
  }),
  expectEagles(updateColumn('herd.boar', '502', 'number', 'changed'), { entityEagleIds: ['103'] }),

  expectEagles(updateColumn('herd.badger', 'bd1', 'pelt', '{"part":"changed"}'), {
    entityEagleIds: ['101', '105'],
  }),
  expectEagles(updateColumn('herd.badger', 'bd1', 'ref', 'r9'), { entityEagleIds: ['101', '105'] }),

  expectEagles(updateColumn('herd.wolf', '702', 'name', 'Pack C'), {
    flatRows: { '102': { wolf_names: ['Pack A', 'Pack C'] }, '105': { wolf_names: ['Pack C'] } },
  }),
  expectEagles(updateColumn('herd.wolf', '702', 'hawkIds', []), {
    flatRows: {
      '102': { hawk_ids: ['801'], hawk_names: ['Hawk One'] },
      '105': { hawk_ids: [], hawk_names: [] },
    },
  }),
  expectEagles(updateColumn('herd.wolf', '702', 'preyIds', [FEATHER_CODE_5]), {
    flatRows: { '102': ONLY_FIRST_WOLF },
  }),
  expectEagles(updateColumn('herd.hawk', '802', 'name', 'Hawk Three'), {
    flatRows: { '102': { hawk_names: ['Hawk One', 'Hawk Three'] }, '105': { hawk_names: ['Hawk Three'] } },
  }),

  expectEagles(updateColumn('herd.elephant', '1001', 'eagleIds', ['101', '105']), {
    flatRows: { '103': { elephant_ids: [] }, '105': { elephant_ids: ['1001'] } },
  }),
  expectEagles(
    {
      ...updateColumn('herd.elephant', '1001', 'callSign', 'changed'),
      preparation: `UPDATE herd.eagle SET "elephantIds" = '["1001"]' WHERE id = '102'`,
    },
    { flatRows: { '102': { elephant_call_signs: ['changed'] } } },
  ),

  expectEagles(updateColumn('zoo.hornet_main', '1101', 'trumpet', 'changed'), {
    flatRows: { '101': { hornet_trumpets: ['changed'] } },
  }),

  expectEagles(updateColumn('herd."eaglePolicy"', 'pol1', 'eagleId', '102'), {
    flatRows: { '101': { has_policy: false }, '102': { has_policy: true } },
  }),
  expectEagles(updateColumn('herd."eagleScore"', 's1', 'eagleId', '103'), {
    flatRows: { '102': { campaign_ids: [] }, '103': { campaign_ids: [7] } },
  }),
  expectEagles(updateColumn('herd."eagleScore"', 's1', 'campaignId', 8), {
    flatRows: { '102': { campaign_ids: [8] } },
  }),
];

export const ROW_CHANGES: readonly EagleChange<SourceChange>[] = [
  expectEagles(deleteRow('herd.moose', '203'), {
    flatRows: { '103': { moose_exists: false, moose_code: null, moose_meadow: null } },
  }),
  expectEagles(
    insertRow(
      'herd.moose',
      `(id, code) VALUES ('204', 'new')`,
      `UPDATE herd.eagle SET "mooseId" = '204' WHERE id = '104'`,
    ),
    { flatRows: { '104': { moose_exists: true, moose_code: 'new' } } },
  ),
  expectEagles(deleteRow('herd."mooseEssence"', 'ess1'), { entityEagleIds: ['101', '105'] }),
  expectEagles(
    insertRow(
      'herd."mooseEssence"',
      `(id, name) VALUES ('ess2', 'new')`,
      `UPDATE herd.moose SET "essenceId" = 'ess2' WHERE id = '202'`,
    ),
    { entityEagleIds: ['102'] },
  ),
  expectEagles(deleteRow('herd.otter', '601'), { flatRows: { '101': { otter_name: null } } }),
  expectEagles(
    insertRow(
      'herd.otter',
      `(id, name) VALUES ('603', 'new')`,
      `UPDATE herd.eagle SET "otterId" = '603' WHERE id = '102'`,
    ),
    { flatRows: { '102': { otter_name: 'new' } } },
  ),
  expectEagles(deleteRow('herd.fox', '302'), { flatRows: { '103': NO_FOX } }),
  expectEagles(
    insertRow(
      'herd.fox',
      `(id, "denId", name) VALUES ('303', 'den3', 'new')`,
      `UPDATE herd.eagle SET "foxId" = 'den3' WHERE id = '105'`,
    ),
    { flatRows: { '105': { fox_id: '303', fox_name: 'new' } } },
  ),
  expectEagles(deleteRow('herd.owl', '402'), { entityEagleIds: ['103'] }),
  expectEagles(
    insertRow(
      'herd.owl',
      `(id, name) VALUES ('403', 'new')`,
      `UPDATE herd.fox SET "owlId" = '403' WHERE id = '302'`,
    ),
    { entityEagleIds: ['103'] },
  ),
  expectEagles(deleteRow('herd.boar', '502'), {
    flatRows: { '103': { boar_name: null } },
    entityEagleIds: ['103'],
  }),
  expectEagles(
    insertRow(
      'herd.boar',
      `(id, name) VALUES ('503', 'new')`,
      `UPDATE herd.fox SET "boarId" = '503' WHERE id = '302'`,
    ),
    { flatRows: { '103': { boar_name: 'new' } }, entityEagleIds: ['103'] },
  ),
  expectEagles(deleteRow('herd.badger', 'bd1'), { entityEagleIds: ['101', '105'] }),
  expectEagles(
    insertRow(
      'herd.badger',
      `(id, ref) VALUES ('bd3', 'r3')`,
      `UPDATE herd.eagle SET "attackableIds" = '{r3}' WHERE id = '102'`,
    ),
    { entityEagleIds: ['102'] },
  ),
  expectEagles(deleteRow('herd.wolf', '702'), {
    flatRows: { '102': ONLY_FIRST_WOLF, '105': NO_WOLVES },
  }),
  expectEagles(
    insertRow('herd.wolf', `(id, name, "preyIds") VALUES ('703', 'Pack C', '{${FEATHER_CODE_2}}')`),
    {
      flatRows: { '102': { wolf_ids: ['701', '702', '703'], wolf_names: ['Pack A', 'Pack B', 'Pack C'] } },
    },
  ),
  expectEagles(deleteRow('herd.hawk', '802'), {
    flatRows: { '102': { hawk_names: ['Hawk One'] }, '105': { hawk_names: [] } },
  }),
  expectEagles(
    insertRow(
      'herd.hawk',
      `(id, name) VALUES ('803', 'Hawk Three')`,
      `UPDATE herd.wolf SET "hawkIds" = '{803}' WHERE id = '701'`,
    ),
    {
      flatRows: { '101': { hawk_names: ['Hawk Three'] }, '102': { hawk_names: ['Hawk Three', 'Hawk Two'] } },
    },
  ),
  expectEagles(deleteRow('herd.elephant', '1001'), {
    flatRows: { '101': { elephant_ids: [] }, '103': { elephant_ids: [] } },
  }),
  expectEagles(
    insertRow(
      'herd.elephant',
      `(id, "callSign", "eagleIds") VALUES ('1002', 'new', '{105}')`,
      `UPDATE herd.eagle SET "elephantIds" = '["1002"]' WHERE id = '104'`,
    ),
    { flatRows: { '104': { elephant_call_signs: ['new'] }, '105': { elephant_ids: ['1002'] } } },
  ),
  expectEagles(deleteRow('zoo.hornet_main', '1101'), { flatRows: { '101': { hornet_trumpets: [] } } }),
  expectEagles(
    insertRow(
      'zoo.hornet_main',
      `(id, trumpet) VALUES ('1102', 'new')`,
      `UPDATE herd.eagle SET "hornetIds" = '["1102"]' WHERE id = '102'`,
    ),
    { flatRows: { '102': { hornet_trumpets: ['new'] } } },
  ),
  expectEagles(deleteRow('herd."eaglePolicy"', 'pol1'), { flatRows: { '101': { has_policy: false } } }),
  expectEagles(insertRow('herd."eaglePolicy"', `(id, "eagleId") VALUES ('pol2', '103')`), {
    flatRows: { '103': { has_policy: true } },
  }),
  expectEagles(deleteRow('herd."eagleScore"', 's1'), { flatRows: { '102': { campaign_ids: [] } } }),
  expectEagles(insertRow('herd."eagleScore"', `(id, "eagleId", "campaignId") VALUES ('s2', '102', 9)`), {
    flatRows: { '102': { campaign_ids: [7, 9] } },
  }),
];

const presetNotice = (operation: string, id = 'p1'): Notice => ({
  kind: 1,
  changedId: id,
  operation,
  keys: [`preset:${id}`],
  impact: 3,
  sourceTable: null,
});

const sourceNotice = (sourceTable: string, impact: number, keys: readonly string[]): Notice => ({
  kind: 2,
  changedId: '0',
  operation: 'U',
  keys,
  impact,
  sourceTable,
});

const WOLF_702_NOTICES = [
  sourceNotice('wolf', 1, ['wolf:702']),
  sourceNotice('wolf', 4, ['hawk:802', 'wolf:702']),
];
const OTTER_NOTICES = [sourceNotice('otter', 4, ['options:*'])];
const HAWK_802_NOTICES = [sourceNotice('hawk', 5, ['hawk:802'])];
const BOAR_502_NOTICES = [sourceNotice('boar', 4, ['boar:502'])];

const expectNotices = (change: SourceChange, notices: readonly Notice[]): NoticeChange => ({
  ...change,
  notices,
});

export const NOTICE_CHANGES: readonly NoticeChange[] = [
  expectNotices(updateColumn('herd.preset', 'p1', 'foxIds', ['301']), [presetNotice('U')]),
  expectNotices(updateColumn('herd.preset', 'p1', 'owlIds', ['401']), [presetNotice('U')]),
  expectNotices(updateColumn('herd.preset', 'p1', 'boarIds', ['501']), [presetNotice('U')]),
  expectNotices(updateColumn('herd.preset', 'p1', 'name', 'changed'), []),
  expectNotices(deleteRow('herd.preset', 'p1'), [presetNotice('D')]),
  expectNotices(insertRow('herd.preset', `(id) VALUES ('p2')`), [presetNotice('U', 'p2')]),

  expectNotices(updateColumn('herd.otter', '601', 'name', 'changed'), OTTER_NOTICES),
  expectNotices(deleteRow('herd.otter', '601'), OTTER_NOTICES),
  expectNotices(insertRow('herd.otter', `(id) VALUES ('603')`), OTTER_NOTICES),

  expectNotices(updateColumn('herd.wolf', '702', 'name', 'changed'), WOLF_702_NOTICES),
  expectNotices(updateColumn('herd.wolf', '702', 'hawkIds', ['801']), [
    sourceNotice('wolf', 4, ['hawk:801', 'hawk:802', 'wolf:702']),
  ]),
  expectNotices(updateColumn('herd.wolf', '702', 'preyIds', []), []),
  expectNotices(deleteRow('herd.wolf', '702'), WOLF_702_NOTICES),
  expectNotices(insertRow('herd.wolf', `(id, name, "hawkIds") VALUES ('703', 'new', '{801}')`), [
    sourceNotice('wolf', 1, ['wolf:703']),
    sourceNotice('wolf', 4, ['hawk:801', 'wolf:703']),
  ]),

  expectNotices(updateColumn('herd.hawk', '802', 'name', 'changed'), HAWK_802_NOTICES),
  expectNotices(deleteRow('herd.hawk', '802'), HAWK_802_NOTICES),
  expectNotices(insertRow('herd.hawk', `(id, name) VALUES ('803', 'new')`), [
    sourceNotice('hawk', 5, ['hawk:803']),
  ]),

  expectNotices(updateColumn('herd.boar', '502', 'name', 'changed'), BOAR_502_NOTICES),
  expectNotices(updateColumn('herd.boar', '502', 'number', 'changed'), []),
  expectNotices(deleteRow('herd.boar', '502'), BOAR_502_NOTICES),
  expectNotices(insertRow('herd.boar', `(id, name) VALUES ('503', 'new')`), [
    sourceNotice('boar', 4, ['boar:503']),
  ]),
];
