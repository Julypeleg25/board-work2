-- Fills the EMPTY source tables with deterministic data for performance runs.
--
-- Run it BEFORE the board schema is installed: the board's initial build then computes the flat rows in one
-- pass. With the triggers already installed, each INSERT below would go through them instead.
--
--   psql -v eagles=200000 -v pelt_bytes=400 -f generate-source-data.sql
--
-- Every value is a function of the row number, never random(), so two runs give the same data and a result
-- can be compared with an earlier one.
--
-- The shape of the data, for N eagles (ids 'E1'..'EN'):
--   foxes        200           every eagle has one; fox -> one of 20 owls and one of 20 boars
--   mooses       N / 2         two eagles share a moose; 1 eagle in 20 has none
--   otters       500           3 eagles in 4 have one
--   wolves       N / 50        about 50 eagles each; 1 eagle in 10 is in a second wolf; 1 in 25 is in none
--   hawks        50            a wolf has one or two
--   elephants    N / 20        5 eagles each; 1 eagle in 4 is in one
--   hornets      300           an eagle lists 0, 1 or 2
--   policies     1 eagle in 10
--   scores       1 eagle in 5, campaigns 1..5
--   presets      20            each names 10 foxes
\set ON_ERROR_STOP on
\if :{?eagles} \else \set eagles 200000 \endif
\if :{?pelt_bytes} \else \set pelt_bytes 400 \endif

BEGIN;

SELECT count(*) = 0 AS source_is_empty FROM herd.eagle \gset
\if :source_is_empty \else
  \echo 'herd.eagle already holds rows. This file fills an empty database only.'
  \quit
\endif

INSERT INTO herd."mooseEssence" (id, name)
SELECT 'ESS' || n, 'Essence ' || n FROM generate_series(1, 10) n;

INSERT INTO herd.owl (id, name, number)
SELECT 'OWL' || n, 'Owl ' || n, 'O-' || n FROM generate_series(1, 20) n;

INSERT INTO herd.boar (id, name, number)
SELECT 'BOAR' || n, 'Boar ' || n, 'B-' || n FROM generate_series(1, 20) n;

INSERT INTO herd.fox (id, "denId", name, "owlCall", "owlId", "boarId", number)
SELECT 'FOX' || n, 'DEN' || n, 'Den ' || n, 'Call ' || (n % 7), 'OWL' || (n % 20 + 1), 'BOAR' || (n % 20 + 1), 'F-' || n
  FROM generate_series(1, 200) n;

INSERT INTO herd.otter (id, name)
SELECT 'OTTER' || n, CASE WHEN n % 25 = 0 THEN NULL ELSE 'River ' || n END FROM generate_series(1, 500) n;

INSERT INTO herd.moose (id, meadow, "biteCause", code, "isPrevented", "hasPartner", "isRestricted", "essenceId", location, pelt)
SELECT 'MOOSE' || n,
       (ARRAY['North', 'South', 'East', 'West', 'Centre'])[n % 5 + 1],
       CASE WHEN n % 6 = 0 THEN NULL ELSE 'Cause ' || (n % 12) END,
       chr(65 + n % 26) || chr(65 + (n / 26) % 26) || '-' || n,
       (ARRAY['true', 'false', NULL])[n % 3 + 1],
       (ARRAY[true, false, NULL])[n % 3 + 1],
       n % 9 = 0,
       CASE WHEN n % 4 = 0 THEN NULL ELSE 'ESS' || (n % 10 + 1) END,
       ST_SetSRID(ST_MakePoint(34 + (n % 1000) / 500.0, 31 + (n % 700) / 350.0), 4326),
       jsonb_build_object('name', 'moose ' || n)
  FROM generate_series(1, greatest(:eagles / 2, 1)) n;

INSERT INTO herd.badger (id, ref, "mooseId", pelt)
SELECT 'BADGER' || n, 'REF' || n, 'MOOSE' || (n * 4), jsonb_build_object('part', n)
  FROM generate_series(1, greatest(:eagles / 8, 1)) n;

INSERT INTO herd.hawk (id, name)
SELECT 'HAWK' || n, 'Hawk ' || n FROM generate_series(1, 50) n;

INSERT INTO zoo.hornet_main (id, "kitRef", trumpet)
SELECT 'HORNET' || n, 'KIT' || n, CASE WHEN n % 10 = 0 THEN NULL ELSE 'Sting ' || (n % 40) END
  FROM generate_series(1, 300) n;
INSERT INTO zoo.hornet_child (id, "kitRefs", "chargeData")
SELECT 'CHILD' || n, ARRAY['KIT' || n]::varchar[], jsonb_build_object('charge', n) FROM generate_series(1, 300) n;
REFRESH MATERIALIZED VIEW zoo.hornet;

INSERT INTO herd.eagle (
  id, "featherCode", "mooseId", "foxId", "otterId", "trailStep", "trailStepNumber", "roleAndStep", "tetherStatus",
  "groveRank", "reserveRank", "tangleReason", clan, "chosenWolvesStatus", fang, tangle, "huntStatus", method,
  "coordinationStatus", "approvalA", "approvalB", "approvalC", "isGrazing", "isAlternative", "isTimeCritical",
  "latestEventAt", remark, "elephantIds", "hornetIds", "attackableIds", pelt, "reducedEntity")
SELECT 'E' || n,
       '00000000-0000-4000-8000-' || lpad(n::text, 12, '0'),
       CASE WHEN n % 20 = 0 THEN NULL ELSE 'MOOSE' || ((n + 1) / 2) END,
       'DEN' || (n % 200 + 1),
       CASE WHEN n % 4 = 0 THEN NULL ELSE 'OTTER' || (n % 500 + 1) END,
       'Step ' || (n % 8),
       (n % 30)::text,
       'Role ' || (n % 5) || ' / ' || (n % 8),
       (ARRAY['TIED', 'LOOSE', NULL])[n % 3 + 1],
       n % 9 + 1,
       CASE WHEN n % 3 = 0 THEN NULL ELSE n % 6 + 1 END,
       (ARRAY['', 'deep', 'shallow', NULL])[n % 4 + 1],
       (ARRAY['meadow', 'ambush', 'ridge', NULL])[n % 4 + 1],
       (ARRAY['CHOSEN', 'PENDING', NULL])[n % 3 + 1],
       (ARRAY['bite', 'claw', 'tooth', NULL])[n % 4 + 1],
       (ARRAY['core', 'edge', '', NULL])[n % 4 + 1],
       (ARRAY['NOT', 'FULL', 'PARTIAL', NULL])[n % 4 + 1],
       (ARRAY['stalk', 'dive', NULL])[n % 3 + 1],
       (ARRAY['DONE', 'OPEN', NULL])[n % 3 + 1],
       (ARRAY['ok', 'no', NULL])[n % 3 + 1],
       (ARRAY['ok', 'no', NULL])[(n / 3) % 3 + 1],
       (ARRAY['ok', 'no', NULL])[(n / 9) % 3 + 1],
       n % 7 = 0,
       (ARRAY[true, false, NULL])[n % 3 + 1],
       n % 5 = 0,
       CASE WHEN n % 6 = 0 THEN NULL ELSE timestamptz '2026-11-01T00:00:00Z' + make_interval(mins => n % 86400) END,
       CASE WHEN n % 11 = 0 THEN 'remark ' || n END,
       CASE WHEN n % 4 = 0 THEN jsonb_build_array('ELEPHANT' || ((n / 4) % greatest(:eagles / 20, 1) + 1)) ELSE '[]'::jsonb END,
       CASE n % 5 WHEN 0 THEN jsonb_build_array('HORNET' || (n % 300 + 1), 'HORNET' || ((n + 17) % 300 + 1))
                  WHEN 1 THEN jsonb_build_array('HORNET' || (n % 300 + 1))
                  ELSE '[]'::jsonb END,
       CASE WHEN n % 16 = 0 THEN ARRAY['REF' || (n / 16)]::varchar[] ELSE '{}'::varchar[] END,
       jsonb_build_object('id', 'E' || n, 'name', 'eagle ' || n, 'filler', repeat('x', :pelt_bytes)),
       jsonb_build_object('id', 'E' || n)
  FROM generate_series(1, :eagles) n;

-- Wolf W holds the eagles whose number leaves W-1 when divided by the number of wolves, except 1 eagle in 25
-- that is in none. One eagle in 10 is also in a second wolf.
INSERT INTO herd.wolf (id, name, "preyIds", "hawkIds")
SELECT 'WOLF' || wolf_number,
       'Pack ' || wolf_number,
       coalesce((SELECT array_agg(DISTINCT feather_code)
                   FROM (SELECT '00000000-0000-4000-8000-' || lpad(n::text, 12, '0') AS feather_code
                           FROM generate_series(wolf_number, :eagles, wolf_count) n WHERE n % 25 <> 0
                         UNION ALL
                         SELECT '00000000-0000-4000-8000-' || lpad(n::text, 12, '0')
                           FROM generate_series(10, :eagles, 10) n
                          WHERE (n / 10) % wolf_count + 1 = wolf_number) members), '{}')::varchar[],
       CASE WHEN wolf_number % 3 = 0 THEN ARRAY['HAWK' || (wolf_number % 50 + 1), 'HAWK' || ((wolf_number + 7) % 50 + 1)]
            ELSE ARRAY['HAWK' || (wolf_number % 50 + 1)] END::varchar[]
  FROM (SELECT greatest(:eagles / 50, 1) AS wolf_count) counts,
       generate_series(1, counts.wolf_count) wolf_number;

INSERT INTO herd.elephant (id, "callSign", "eagleIds")
SELECT 'ELEPHANT' || elephant_number,
       CASE WHEN elephant_number % 15 = 0 THEN NULL ELSE 'Tusk ' || elephant_number END,
       coalesce((SELECT array_agg('E' || n) FROM generate_series(4, :eagles, 4) n
                  WHERE (n / 4) % elephant_count + 1 = elephant_number), '{}')::varchar[]
  FROM (SELECT greatest(:eagles / 20, 1) AS elephant_count) counts,
       generate_series(1, counts.elephant_count) elephant_number;

INSERT INTO herd.preset (id, name, "foxIds", "owlIds", "boarIds")
SELECT 'PRESET' || n, 'Preset ' || n,
       (SELECT array_agg('FOX' || fox_number) FROM generate_series(n, 200, 20) fox_number)::varchar[], '{}', '{}'
  FROM generate_series(1, 20) n;

INSERT INTO herd."eaglePolicy" (id, "eagleId")
SELECT 'POLICY' || n, 'E' || n FROM generate_series(10, :eagles, 10) n;

INSERT INTO herd."eagleScore" (id, "eagleId", "campaignId")
SELECT 'SCORE' || n, 'E' || n, n % 5 + 1 FROM generate_series(5, :eagles, 5) n;

COMMIT;

-- VACUUM, not only ANALYZE: the tables were filled after their indexes were created, and a GIN index keeps rows
-- written that way aside until a vacuum adds them. Every search reads the rows kept aside one by one, so a build
-- started right after a load without it takes many times longer than on a database that has been in use.
VACUUM ANALYZE;

SELECT (SELECT count(*) FROM herd.eagle) AS eagles, (SELECT count(*) FROM herd.wolf) AS wolves,
       (SELECT count(*) FROM herd.moose) AS mooses, (SELECT count(*) FROM herd.elephant) AS elephants,
       pg_size_pretty(pg_total_relation_size('herd.eagle')) AS eagle_size;
