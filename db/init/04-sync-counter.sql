-- Synthetic Herd database: 04-sync-counter.sql
CREATE SEQUENCE IF NOT EXISTS herd.dataversion_a AS bigint START WITH 1000000;
DO $$
DECLARE
  t record;
BEGIN
  FOR t IN SELECT * FROM (VALUES
      ('herd', 'eagle', 228367192), ('herd', 'wolf', 9110287), ('herd', 'moose', 1000000), ('herd', 'otter', 1000000),
      ('herd', 'fox', 1000000), ('herd', 'elephant', 1000000), ('herd', 'badger', 1000000), ('herd', 'hawk', 1000000),
      ('herd', 'owl', 1000000), ('herd', 'boar', 1000000), ('zoo', 'hornet', 1000000), ('herd', 'preset', 1000),
      ('herd', 'eagleScore', 1000), ('herd', 'eaglePolicy', 1000)) AS v(s, n, init)
  LOOP
    EXECUTE format('CREATE TABLE %I.%I (id int PRIMARY KEY DEFAULT 1 CHECK (id = 1), dataversion bigint NOT NULL, "updatedAt" timestamptz NOT NULL DEFAULT now())',
                   t.s, t.n || '_sync');
    EXECUTE format('INSERT INTO %I.%I (dataversion) VALUES (%s)', t.s, t.n || '_sync', t.init);
    EXECUTE format('CREATE TABLE %I.%I (id bigserial PRIMARY KEY, "rowId" varchar(255), op varchar(16) NOT NULL, "changedAt" timestamptz NOT NULL DEFAULT now())',
                   t.s, t.n || '_monitor');
  END LOOP;
END $$;

CREATE VIEW herd.sync_counter AS
          SELECT 'eagle'::text AS table_name, dataversion AS value FROM herd.eagle_sync
UNION ALL SELECT 'wolf', dataversion AS value FROM herd.wolf_sync
UNION ALL SELECT 'moose', dataversion AS value FROM herd.moose_sync
UNION ALL SELECT 'otter', dataversion AS value FROM herd.otter_sync
UNION ALL SELECT 'fox', dataversion AS value FROM herd.fox_sync
UNION ALL SELECT 'elephant', dataversion AS value FROM herd.elephant_sync
UNION ALL SELECT 'badger', dataversion AS value FROM herd.badger_sync
UNION ALL SELECT 'hawk', dataversion AS value FROM herd.hawk_sync
UNION ALL SELECT 'owl', dataversion AS value FROM herd.owl_sync
UNION ALL SELECT 'boar', dataversion AS value FROM herd.boar_sync
UNION ALL SELECT 'hornet', dataversion AS value FROM zoo.hornet_sync
UNION ALL SELECT 'preset', dataversion AS value FROM herd.preset_sync
UNION ALL SELECT 'eagleScore', dataversion AS value FROM herd."eagleScore_sync"
UNION ALL SELECT 'eaglePolicy', dataversion AS value FROM herd."eaglePolicy_sync";
