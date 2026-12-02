-- Synthetic Herd database: 05-source-alignment.sql
CREATE SCHEMA IF NOT EXISTS upstream;

CREATE TABLE IF NOT EXISTS upstream.feed (
  sequence    bigint PRIMARY KEY,
  feed        varchar(16)  NOT NULL,
  entity      varchar(64)  NOT NULL,
  id          varchar(255) NOT NULL,
  pelt        jsonb        NOT NULL,
  "createdAt" timestamptz  NOT NULL DEFAULT now(),
  op          varchar(4)   NOT NULL DEFAULT 'U'
);
CREATE INDEX IF NOT EXISTS feed_feed_sequence ON upstream.feed (feed, sequence);

CREATE TABLE IF NOT EXISTS upstream.cursor (
  feed     varchar(16) PRIMARY KEY,
  sequence bigint      NOT NULL
);

CREATE TABLE IF NOT EXISTS herd.campaign (
  id          varchar(255) PRIMARY KEY,
  name        varchar(255),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE herd.hawk ADD COLUMN IF NOT EXISTS "campaignId" varchar(255);
ALTER TABLE herd."eaglePolicy" ADD COLUMN IF NOT EXISTS "updatedAt" timestamptz NOT NULL DEFAULT now();

CREATE SEQUENCE IF NOT EXISTS herd.dataversion_b AS bigint START WITH 9110287;

DROP VIEW IF EXISTS herd.sync_counter;

DO $$
DECLARE
  t record;
  current_type text;
BEGIN
  FOR t IN SELECT * FROM (VALUES
      ('herd', 'wolf', 'integer'), ('herd', 'hawk', 'integer'),
      ('herd', 'fox', 'timestamp with time zone'), ('herd', 'owl', 'timestamp with time zone'),
      ('herd', 'boar', 'timestamp with time zone'), ('herd', 'preset', 'timestamp with time zone')) AS v(s, n, wanted)
  LOOP
    SELECT data_type INTO current_type FROM information_schema.columns
     WHERE table_schema = t.s AND table_name = t.n || '_sync' AND column_name = 'dataversion';
    IF current_type IS DISTINCT FROM t.wanted THEN
      EXECUTE format('ALTER TABLE %I.%I ALTER COLUMN dataversion TYPE %s USING %s', t.s, t.n || '_sync', t.wanted,
                     CASE WHEN t.wanted = 'integer' THEN 'dataversion::integer' ELSE 'now()' END);
    END IF;
  END LOOP;
END $$;

CREATE VIEW herd.sync_counter AS
          SELECT 'eagle'::text AS table_name, dataversion::text AS value FROM herd.eagle_sync
UNION ALL SELECT 'wolf', dataversion::text FROM herd.wolf_sync
UNION ALL SELECT 'moose', dataversion::text FROM herd.moose_sync
UNION ALL SELECT 'otter', dataversion::text FROM herd.otter_sync
UNION ALL SELECT 'fox', dataversion::text FROM herd.fox_sync
UNION ALL SELECT 'elephant', dataversion::text FROM herd.elephant_sync
UNION ALL SELECT 'badger', dataversion::text FROM herd.badger_sync
UNION ALL SELECT 'hawk', dataversion::text FROM herd.hawk_sync
UNION ALL SELECT 'owl', dataversion::text FROM herd.owl_sync
UNION ALL SELECT 'boar', dataversion::text FROM herd.boar_sync
UNION ALL SELECT 'hornet', dataversion::text FROM zoo.hornet_sync
UNION ALL SELECT 'preset', dataversion::text FROM herd.preset_sync
UNION ALL SELECT 'eagleScore', dataversion::text FROM herd."eagleScore_sync"
UNION ALL SELECT 'eaglePolicy', dataversion::text FROM herd."eaglePolicy_sync"
UNION ALL SELECT 'eaglePolicy.updatedAt', max("updatedAt")::text FROM herd."eaglePolicy";
