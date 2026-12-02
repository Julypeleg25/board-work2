// Historical comparison against pre-migration query code, on the same database. Approved Part 11 group-first
// capping and full/included counts differ from that oracle; use current integration tests for those contracts.
//
//   node tools/sql/flat-parity.mjs --old <pre-migration service dist dir> [--out <dir>]
//
// The oracle is herd-board as it was before the migration (commit 530cb3c: join SQL over herd.*, the semantics the
// service shipped with and that passed the 112-case golden run against the archive's board-api). The candidate is
// the current service (`dist`, flat SQL over board.eagle_row). Both evaluate the same canonical query in their own
// REPEATABLE READ snapshot on the paused lab database. Compared per case:
//   total; the listed eagle ids in order (both break ties by eagle id); every folder (key path → eagle count and
//   listed ids); the filter options as sets.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .reduce(
      (pairs, arg, argumentIndex, all) =>
        arg.startsWith('--') ? [...pairs, [arg.slice(2), all[argumentIndex + 1]]] : pairs,
      [],
    ),
);
if (!args.old) throw new Error('--old <pre-migration packages/service/dist> is required');
const labDir = resolve(args['lab-dir'] ?? fileURLToPath(new URL('../../..', import.meta.url)));
const outDir = resolve(args.out ?? join(labDir, 'docs/board-refactor/evidence/parity'));

const newRequire = createRequire(new URL('../../packages/service/package.json', import.meta.url));
const oldRequire = createRequire(join(resolve(args.old), '..', 'package.json'));
const NEW = {
  databasePool: newRequire('./dist/database/database-pool.factory'),
  repo: newRequire('./dist/board/query/board-query.repository'),
  options: newRequire('./dist/board/filter-options/filter-options.repository'),
  presets: newRequire('./dist/board-query/preset-expander'),
  queryFetcher: newRequire('./dist/board/query/board-query-fetcher'),
  contract: newRequire('@herd/contract'),
};
const OLD = {
  repo: oldRequire('./dist/board/query/board-query.repository'),
  evaluator: oldRequire('./dist/board-query/board-evaluator'),
  options: oldRequire('./dist/board/filter-options/filter-options.repository'),
};

const env = Object.fromEntries(
  readFileSync(join(labDir, '.env'), 'utf8')
    .split(/\r?\n/)
    .filter((line) => /^[A-Z_]+=/.test(line))
    .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).trim()]),
);
const db = NEW.databasePool.createDatabasePool({
  url: `postgres://${env.POSTGRES_USER}:${encodeURIComponent(env.POSTGRES_PASSWORD)}@127.0.0.1:${env.PG_PORT ?? 15432}/${env.POSTGRES_DB}`,
  maxConnections: 4,
  acquireTimeoutMs: 60_000,
  statementTimeoutMs: 600_000,
  applicationName: 'eagles-bff-flat-parity',
});
const presets = new NEW.presets.PresetExpander(db);
const candidate = new NEW.queryFetcher.BoardQueryFetcher(
  new NEW.repo.BoardQueryRepository(db, presets),
  new NEW.options.FilterOptionsRepository(db, presets),
  presets,
);
const oracle = new OLD.evaluator.BoardEvaluator(new OLD.repo.BoardQueryRepository(db));
const oracleOptions = new OLD.options.FilterOptionsRepository(db);
const snapshot = (work) => db.transaction(work, { isolationLevel: 'repeatable read', readOnly: true });

// ---- cases ------------------------------------------------------------------------------------------------------
const golden = JSON.parse(readFileSync(join(labDir, 'tools/loadgen/golden-boards.json'), 'utf8')).boards;
const selectionOf = (input) =>
  Object.fromEntries(
    Object.entries(input).filter(
      ([fieldName, optionValue]) =>
        fieldName.endsWith('Ids') && Array.isArray(optionValue) && optionValue.length,
    ),
  );
const sample = async (sql, bindings = []) =>
  (await db.raw(sql, bindings)).rows.map((queryResult) => Object.values(queryResult)[0]);

const G5 = selectionOf(golden.find((boardDefinition) => boardDefinition.key === 'G5').input);
const WOLVES = selectionOf(golden.find((boardDefinition) => boardDefinition.key === 'M_wolf_137').input);
const someWolves = (WOLVES.wolfIds ?? []).slice(0, 5);
const someHawks = await sample(`SELECT DISTINCT unnest("hawkIds") FROM herd.wolf WHERE id = ANY(?) LIMIT 3`, [
  someWolves,
]);
const someBoars = await sample(`SELECT DISTINCT "boarId" FROM herd.fox WHERE "boarId" IS NOT NULL LIMIT 2`);
const someOtters = await sample(
  `SELECT DISTINCT "otterId" FROM herd.eagle WHERE "otterId" IS NOT NULL LIMIT 3`,
);
const someHornets = await sample(`SELECT id FROM zoo.hornet ORDER BY id LIMIT 2`);
const campaign = (
  await sample(`SELECT "campaignId" FROM herd."eagleScore" GROUP BY 1 ORDER BY count(*) DESC LIMIT 1`)
)[0];
const quarter = [
  [
    { x: 34, y: 29 },
    { x: 34, y: 33.5 },
    { x: 36, y: 33.5 },
    { x: 36, y: 29 },
  ],
];

const FILTERS = [
  ['fang', { fang: ['sharp', 'blunt'] }],
  ['huntStatus incl. null', { huntStatus: ['NOT', null] }],
  ['approvalA null only', { approvalA: [null] }],
  ['groveRank', { groveRankOptions: [1, 2, 3] }],
  ['reserveRank', { reserveRank: [1, 2] }],
  ['isGrazing', { isGrazingOptions: [true] }],
  ['isAlternative', { isAlternative: true }],
  ['otterId', { otterId: someOtters }],
  ['policy true', { policy: true }],
  ['policy false', { policy: false }],
  ['hornet', { hornet: someHornets }],
  ['isBlocked', { isBlocked: ['BLOCKED', 'EMPTY'] }],
  ['hasPartner', { hasPartner: true }],
  ['onlyExistingSites', { onlyExistingSites: true }],
  ['clan substring', { clan: 'a' }],
  ['remark substring', { remark: 'e' }],
  ['mooseCode search', { mooseCode: ['A'] }],
  ['latestEventAt present', { latestEventAt: ['true'] }],
  ['latestEventAt range', { latestEventAt: ['2026-01-01T00:00:00Z', '2026-12-31T00:00:00Z'] }],
  ['isTimeCritical alone', { isTimeCritical: true }],
  ['isTimeCritical with fang', { isTimeCritical: true, fang: ['sharp'] }],
  ['wolfFilter', { wolfFilter: someWolves }],
  ['hawkFilter', { hawkFilter: someHawks }],
  ['boarFilter', { boarFilter: someBoars }],
  ['polygon', { polygons: quarter }],
  ['method', { method: ['air', null] }],
  ['coordinationStatus', { coordinationStatus: [null] }],
];
const GROUPS = [
  [],
  ['FOX_NAME'],
  ['WOLF'],
  ['HAWK'],
  ['BOAR'],
  ['HORNET'],
  ['ELEPHANT_IDS'],
  ['OTTER_NAME', 'MOOSE_MEADOW'],
  ['TRAIL_STEP', 'GROVE_RANK_FILTER', 'FANG'],
  [
    'OWL_CALL',
    'BITE_CAUSE',
    'HUNT_STATUS',
    'CLAN',
    'TANGLE',
    'TANGLE_REASON',
    'TETHER_STATUS',
    'CHOSEN_WOLVES_STATUS',
  ],
];
const SORTS = ['EAGLE_ID', 'TRAIL_STEP', 'GROVE_RANK', 'MOOSE_CODE', 'RESERVE_RANK', 'LATEST_EVENT_AT'];

const query = (selection, extra = {}) =>
  NEW.contract.normalizeBoardQuery({
    herdEnvironment: 'LOCAL',
    selection,
    filters: {},
    groupBy: [],
    sort: { field: 'EAGLE_ID', direction: 'ASC' },
    limit: 5000,
    ...extra,
  });

const cases = [];
for (const board of golden) {
  const selection = selectionOf(board.input);
  for (const limit of [500, 5000])
    cases.push([
      `${board.key} · own groups · ${limit}`,
      query(selection, { groupBy: board.input.groupBy ?? [], limit }),
    ]);
  for (const groupBy of GROUPS)
    cases.push([`${board.key} · ${groupBy.join('+') || 'flat'}`, query(selection, { groupBy })]);
}
for (const [name, filters] of FILTERS) {
  cases.push([`G5 · filter ${name}`, query(G5, { filters, groupBy: ['BOAR', 'HAWK'], limit: 500 })]);
  cases.push([`wolves · filter ${name}`, query(WOLVES, { filters, groupBy: ['WOLF'] })]);
}
for (const field of SORTS) {
  for (const direction of ['ASC', 'DESC']) {
    cases.push([`G5 · sort ${field} ${direction}`, query(G5, { sort: { field, direction }, limit: 500 })]);
    cases.push([
      `wolves · sort ${field} ${direction} · grouped`,
      query(WOLVES, { sort: { field, direction }, groupBy: ['FOX_NAME'], limit: 5000 }),
    ]);
  }
}
cases.push([
  'campaign narrows wolves',
  query({ ...WOLVES, campaignId: Number(campaign) }, { groupBy: ['WOLF'] }),
]);
cases.push(['campaign alone selects nothing', query({ campaignId: Number(campaign) })]);
cases.push(['no selection', query({})]);
cases.push(['eagle ids that do not exist', query({ eagleIds: ['1', '2'] })]);

// ---- comparison -------------------------------------------------------------------------------------------------
function folders(result) {
  const out = new Map();
  const walk = (ids, path) => {
    for (const id of ids) {
      const group = result.groups[id];
      const groupPath = [...path, group.key];
      out.set(JSON.stringify(groupPath), { count: group.eagleCount, ids: group.eagleIds.join(',') });
      walk(group.childIds, groupPath);
    }
  };
  walk(result.rootGroupIds, []);
  return out;
}

function compare(oldResult, newResult) {
  const problems = [];
  if (oldResult.total !== newResult.total) problems.push(`total ${oldResult.total} vs ${newResult.total}`);
  if (oldResult.eagleIds.join(',') !== newResult.eagleIds.join(','))
    problems.push(`root ids differ (${oldResult.eagleIds.length} vs ${newResult.eagleIds.length})`);
  const oldFolders = folders(oldResult);
  const newFolders = folders(newResult);
  const paths = new Set([...oldFolders.keys(), ...newFolders.keys()]);
  const diff = [];
  for (const path of paths) {
    const oldFolder = oldFolders.get(path);
    const newFolder = newFolders.get(path);
    if (!oldFolder || !newFolder) diff.push(`${oldFolder ? 'old-only' : 'new-only'} [${path}]`);
    else if (oldFolder.count !== newFolder.count)
      diff.push(`[${path}] count ${oldFolder.count} vs ${newFolder.count}`);
    else if (oldFolder.ids !== newFolder.ids) diff.push(`[${path}] leaves differ`);
  }
  const oldFolderOrder = JSON.stringify([...oldFolders.keys()]);
  const newFolderOrder = JSON.stringify([...newFolders.keys()]);
  if (diff.length) problems.push(`${diff.length} folder difference(s): ${diff.slice(0, 3).join('; ')}`);
  else if (oldFolderOrder !== newFolderOrder) problems.push('folder order differs');
  return problems;
}

const sortOptionValues = (options) =>
  Object.fromEntries(
    Object.entries(options).map(([key, list]) => [
      key,
      (list ?? [])
        .map((optionValue) =>
          typeof optionValue === 'object' && optionValue
            ? `${optionValue.id}:${optionValue.name}`
            : String(optionValue),
        )
        .sort(),
    ]),
  );
function compareOptions(oldOptions, newOptions) {
  const oldSortedValues = sortOptionValues(oldOptions);
  const newSortedValues = sortOptionValues(newOptions);
  return Object.keys({ ...oldSortedValues, ...newSortedValues })
    .filter(
      (key) => JSON.stringify(oldSortedValues[key] ?? []) !== JSON.stringify(newSortedValues[key] ?? []),
    )
    .map(
      (key) =>
        `options.${key}: ${(oldSortedValues[key] ?? []).length} vs ${(newSortedValues[key] ?? []).length}`,
    );
}

mkdirSync(outDir, { recursive: true });
const rows = [];
let pass = 0;
const optionsDone = new Set();
try {
  for (const [name, boardQuery] of cases) {
    const startedAt = performance.now();
    const old = await snapshot((trx) => oracle.evaluate(boardQuery, trx));
    const oldReadFinishedAt = performance.now();
    const fresh = await snapshot((trx) => candidate.readBoardResult(boardQuery, trx)).then(
      (queryResult) => queryResult.value,
    );
    const newReadFinishedAt = performance.now();
    const problems = compare(old, fresh);
    const selectionKey = JSON.stringify(boardQuery.selection);
    if (!optionsDone.has(selectionKey)) {
      optionsDone.add(selectionKey);
      const optionsQuery = { herdEnvironment: 'LOCAL', selection: boardQuery.selection };
      const oldOptions = await snapshot((trx) => oracleOptions.evaluate(optionsQuery, trx));
      const newOptions = await snapshot((trx) =>
        candidate.readSelectionFilterOptions(optionsQuery, trx),
      ).then((queryResult) => queryResult.value);
      problems.push(...compareOptions(oldOptions, newOptions));
    }
    if (problems.length === 0) pass += 1;
    rows.push({
      name,
      total: old.total,
      listed:
        old.eagleIds.length +
        Object.values(old.groups).reduce((listedCount, group) => listedCount + group.eagleIds.length, 0),
      oldMs: Math.round(oldReadFinishedAt - startedAt),
      newMs: Math.round(newReadFinishedAt - oldReadFinishedAt),
      problems,
    });
    console.log(
      `${problems.length ? 'FAIL' : 'pass'} ${name} (old ${Math.round(oldReadFinishedAt - startedAt)} ms, new ${Math.round(newReadFinishedAt - oldReadFinishedAt)} ms)${problems.length ? ' — ' + problems.join('; ') : ''}`,
    );
  }
} finally {
  await db.destroy();
}
const stamp = new Date().toISOString();
const table = [
  `# Flat parity: pre-migration herd-board (530cb3c) vs flat read model — ${stamp}`,
  'Historical oracle; this report is not a Part 11 group-first capping/full-count acceptance result.',
  '',
  `${pass} of ${rows.length} cases identical. Times: single unloaded evaluation in a REPEATABLE READ snapshot (old: join SQL over herd.*; new: flat statement), same database, replicator paused.`,
  '',
  '| Case | Result | Total | old ms | new ms | Problems |',
  '|---|---|---:|---:|---:|---|',
  ...rows.map(
    (queryResult) =>
      `| ${queryResult.name} | ${queryResult.problems.length ? '**fail**' : 'pass'} | ${queryResult.total} | ${queryResult.oldMs} | ${queryResult.newMs} | ${queryResult.problems.join('; ').replace(/\|/g, '/')} |`,
  ),
].join('\n');
writeFileSync(join(outDir, 'FLAT-PARITY.md'), table + '\n');
writeFileSync(
  join(outDir, 'flat-parity.json'),
  JSON.stringify({ stamp, semantics, pass, total: rows.length, rows }, null, 2),
);
console.log(`${pass}/${rows.length} identical; report in ${outDir}`);
