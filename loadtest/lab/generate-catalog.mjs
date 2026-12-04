// Builds the board catalog the k6 load script reads (CATALOG_DIR/load-boards.json and golden-boards.json) from the
// lab dataset: 332 load boards of roughly 5k-60k eagles and 15 reference boards, each a selection of boars, owls,
// foxes, wolves or hawks. Deterministic for a given dataset (seeded). Needs a built board.eagle_row.
//   HERD_PG_PRIMARY_URL=... node loadtest/lab/generate-catalog.mjs <output directory>
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(new URL('../../packages/aggregator/package.json', import.meta.url));
const { Pool } = require('pg');

const out = resolve(process.argv[2] ?? 'loadtest/lab/catalog');
const pool = new Pool({
  connectionString: process.env.HERD_PG_PRIMARY_URL ?? 'postgres://postgres@127.0.0.1:55434/postgres',
  max: 4,
});

function rng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let bits = state;
    bits = Math.imul(bits ^ (bits >>> 15), bits | 1);
    bits ^= bits + Math.imul(bits ^ (bits >>> 7), bits | 61);
    return ((bits ^ (bits >>> 14)) >>> 0) / 4294967296;
  };
}

// Selection kind -> how many board eagles each id brings, and how a selection is counted exactly.
const KINDS = {
  boarIds: { counts: `SELECT fox_boar_id AS id, count(*)::int AS n FROM board.eagle_row WHERE moose_id IS NOT NULL AND fox_boar_id IS NOT NULL GROUP BY 1`, match: 'fox_boar_id = ANY($1::text[])' },
  owlIds: { counts: `SELECT fox_owl_id AS id, count(*)::int AS n FROM board.eagle_row WHERE moose_id IS NOT NULL AND fox_owl_id IS NOT NULL GROUP BY 1`, match: 'fox_owl_id = ANY($1::text[])' },
  foxIds: { counts: `SELECT fox_id AS id, count(*)::int AS n FROM board.eagle_row WHERE moose_id IS NOT NULL AND fox_id IS NOT NULL GROUP BY 1`, match: 'fox_id = ANY($1::text[])' },
  wolfIds: { counts: `SELECT member AS id, count(*)::int AS n FROM board.eagle_row, unnest(wolf_ids) member WHERE moose_id IS NOT NULL GROUP BY 1`, match: 'wolf_ids && $1::text[]' },
  hawkIds: { counts: `SELECT member AS id, count(*)::int AS n FROM board.eagle_row, unnest(hawk_ids) member WHERE moose_id IS NOT NULL GROUP BY 1`, match: 'hawk_ids && $1::text[]' },
};

const pools = {};
for (const [kind, { counts }] of Object.entries(KINDS))
  pools[kind] = (await pool.query(`${counts} ORDER BY 1`)).rows;

async function board(key, kind, target, random) {
  const candidates = pools[kind];
  const picked = new Set();
  let estimate = 0;
  while (estimate < target && picked.size < candidates.length) {
    const candidate = candidates[Math.floor(random() * candidates.length)];
    if (picked.has(candidate.id)) continue;
    picked.add(candidate.id);
    estimate += candidate.n;
  }
  const ids = [...picked].sort();
  const size = (
    await pool.query(`SELECT count(*)::int AS n FROM board.eagle_row WHERE moose_id IS NOT NULL AND ${KINDS[kind].match}`, [ids])
  ).rows[0].n;
  return { key, size, input: { [kind]: ids } };
}

const kinds = Object.keys(KINDS);
const random = rng(20261203);
const load = [];
for (let index = 0; index < 332; index++) {
  const target = Math.round(5000 * Math.pow(12, random())); // 5k..60k, more small boards than large ones
  load.push(await board(`L${String(index + 1).padStart(3, '0')}`, kinds[index % kinds.length], target, random));
}
const golden = [];
for (let index = 0; index < 15; index++) {
  const entry = await board(`G${index + 1}`, kinds[index % kinds.length], 2000 + 4000 * Math.floor(index / kinds.length), random);
  golden.push({ key: entry.key, expectedRows: entry.size, input: entry.input });
}

await mkdir(out, { recursive: true });
await writeFile(`${out}/load-boards.json`, JSON.stringify({ boards: load }));
await writeFile(`${out}/golden-boards.json`, JSON.stringify({ boards: golden }));
const sizes = load.map((entry) => entry.size).sort((left, right) => left - right);
console.log(
  JSON.stringify({ out, loadBoards: load.length, goldenBoards: golden.length, smallest: sizes[0], median: sizes[166], largest: sizes.at(-1) }),
);
await pool.end();
