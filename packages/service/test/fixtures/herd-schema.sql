-- Minimal herd/zoo schema for integration tests: the board-lab table shapes, only the columns the board reads.
DROP SCHEMA IF EXISTS herd CASCADE;
DROP SCHEMA IF EXISTS zoo CASCADE;
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE SCHEMA herd;
CREATE SCHEMA zoo;

CREATE TABLE herd.eagle (
  id                   varchar(255) PRIMARY KEY,
  "attackableIds" varchar[] DEFAULT '{}',
  "featherCode"        varchar(255) NOT NULL,
  "mooseId"            varchar(255),
  "foxId"              varchar(255),
  "otterId"            varchar(255),
  "trailStep"          varchar(255),
  "trailStepNumber"    varchar(255),
  "roleAndStep"        varchar(255),
  "tetherStatus"       varchar(255),
  "groveRank"          int,
  "reserveRank"        int,
  "hornetName"         varchar(255),
  "approvalA"          varchar(255),
  "approvalB"          varchar(255),
  "approvalC"          varchar(255),
  method               varchar(255),
  "coordinationStatus" varchar(255),
  "tangleReason"       varchar(255),
  clan                 varchar(255),
  "chosenWolvesStatus" varchar(255),
  fang                 varchar(255),
  tangle               varchar(255),
  "huntStatus"         varchar(255),
  "linkStatus"         varchar(255),
  "isGrazing"          boolean NOT NULL,
  "isAlternative"      boolean,
  "isTimeCritical"     boolean NOT NULL,
  "latestEventAt"      timestamptz,
  remark               text,
  "elephantIds"        jsonb NOT NULL DEFAULT '[]',
  "hornetIds"          jsonb NOT NULL DEFAULT '[]',
  pelt                 jsonb
);
CREATE TABLE herd.moose (id varchar(255) PRIMARY KEY, meadow varchar(255), "biteCause" varchar(255), code varchar(255), "isBlocked" varchar(255),
  "hasPartner" boolean, "isRestricted" boolean, "essenceId" varchar(255), location geometry(Point, 4326), pelt jsonb);
CREATE TABLE herd."mooseEssence" (id varchar(255) PRIMARY KEY, name varchar(255));
CREATE TABLE herd.otter (id varchar(255) PRIMARY KEY, name varchar(255));
CREATE TABLE herd.fox (id varchar(255) PRIMARY KEY, "denId" varchar(255) NOT NULL, name varchar(255), "owlCall" varchar(255), "owlId" varchar(255), "boarId" varchar(255), number varchar(255));
CREATE TABLE herd.owl (id varchar(255) PRIMARY KEY, name varchar(255), number varchar(255));
CREATE TABLE herd.boar (id varchar(255) PRIMARY KEY, name varchar(255), number varchar(255));
CREATE TABLE herd.badger (id varchar(255) PRIMARY KEY, ref varchar(255) NOT NULL, "mooseId" varchar(255), pelt jsonb);
CREATE TABLE herd.wolf (id varchar(255) PRIMARY KEY, name varchar(255) NOT NULL, "preyIds" varchar[] NOT NULL DEFAULT '{}', "hawkIds" varchar[] NOT NULL DEFAULT '{}');
CREATE TABLE herd.hawk (id varchar(255) PRIMARY KEY, name varchar(255));
CREATE TABLE herd.elephant (id varchar(255) PRIMARY KEY, "callSign" varchar(255), "eagleIds" varchar[] NOT NULL DEFAULT '{}');
CREATE TABLE herd.preset (id varchar(255) PRIMARY KEY, "foxIds" varchar[] NOT NULL DEFAULT '{}', "owlIds" varchar[] NOT NULL DEFAULT '{}', "boarIds" varchar[] NOT NULL DEFAULT '{}');
CREATE TABLE herd."eaglePolicy" (id varchar(255) PRIMARY KEY, "eagleId" varchar(255) NOT NULL, "updatedAt" timestamptz NOT NULL DEFAULT now());
CREATE TABLE herd."eagleScore" (id varchar(255) PRIMARY KEY, "eagleId" varchar(255) NOT NULL, "campaignId" int NOT NULL);
CREATE TABLE zoo.hornet (id varchar(255) PRIMARY KEY, trumpet varchar(255));

-- The indexes the board's statements rely on, for the synthetic Herd schema, so plan-shape
-- tests can check that each predicate is indexable. A den has one fox (DATA-09: the fox joins assume it).
CREATE UNIQUE INDEX fox_den_id ON herd.fox ("denId");
CREATE INDEX fox_owl_id ON herd.fox ("owlId");
CREATE INDEX fox_boar_id ON herd.fox ("boarId");
CREATE INDEX eagle_fox_id ON herd.eagle ("foxId");
CREATE INDEX eagle_feather_code ON herd.eagle ("featherCode");
CREATE INDEX eagle_moose_id ON herd.eagle ("mooseId");
CREATE INDEX eagle_otter_id ON herd.eagle ("otterId");
CREATE INDEX eagle_hornet_ids ON herd.eagle USING gin ("hornetIds");
CREATE INDEX eagle_policy_eagle_id ON herd."eaglePolicy" ("eagleId");
CREATE INDEX eagle_score_eagle_id ON herd."eagleScore" ("eagleId", "campaignId");
CREATE INDEX elephant_eagle_ids ON herd.elephant USING gin ("eagleIds");
CREATE INDEX wolf_prey_ids ON herd.wolf USING gin ("preyIds");
CREATE INDEX wolf_hawk_ids ON herd.wolf USING gin ("hawkIds");
CREATE INDEX moose_code ON herd.moose (code);

-- One-row <table>_sync twins, as bumped by the replicator after each page.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT * FROM (VALUES ('herd','eagle'),('herd','moose'),('herd','otter'),('herd','fox'),('herd','boar'),
                              ('herd','preset'),('herd','wolf'),('herd','hawk'),('herd','elephant'),('herd','owl'),('herd','badger'),
                              ('herd','eagleScore'),('zoo','hornet')) AS v(s, n) LOOP
    EXECUTE format('CREATE TABLE %I.%I (id int PRIMARY KEY DEFAULT 1 CHECK (id = 1), dataversion bigint NOT NULL)', t.s, t.n || '_sync');
    EXECUTE format('INSERT INTO %I.%I (dataversion) VALUES (100)', t.s, t.n || '_sync');
  END LOOP;
END $$;
