-- Synthetic Herd database: 02-source-tables.sql
CREATE TABLE herd.eagle (
  id                   varchar(255) PRIMARY KEY,
  "featherCode"        varchar(255) NOT NULL,
  "repId"              varchar(255),
  scope                varchar(255) NOT NULL DEFAULT 'global',
  "mooseId"            varchar(255),
  "foxId"              varchar(255),
  "otterId"            varchar(255),
  "trailStep"          varchar(255),
  "trailStepNumber"    varchar(255),
  "roleAndStep"        varchar(255),
  "tetherStatus"       varchar(255),
  "groveRank"          int,
  "reserveRank"        int,
  "meadowSeq"          int,
  "tangleReason"       varchar(255),
  clan                 varchar(255),
  "chosenWolvesStatus" varchar(255),
  fang                 varchar(255),
  tangle               varchar(255),
  "huntStatus"         varchar(255),
  "linkStatus"         varchar(255),
  method               varchar(255),
  "coordinationStatus" varchar(255),
  "approvalA"          varchar(255),
  "approvalB"          varchar(255),
  "approvalC"          varchar(255),
  "isGrazing"          boolean NOT NULL,
  "isAlternative"      boolean,
  "isTimeCritical"           boolean NOT NULL,
  "latestEventAt"      timestamptz,
  remark               text,
  delay                varchar(255),
  "elephantIds"        jsonb NOT NULL DEFAULT '[]',
  "hornetIds"          jsonb NOT NULL DEFAULT '[]',
  "connectedPlans" jsonb,
  "connectedPlanRepIds" jsonb NOT NULL DEFAULT '[]',
  "attackableIds"      varchar[] DEFAULT '{}',
  pelt                 jsonb NOT NULL,
  "reducedEntity"      jsonb NOT NULL,
  "createdAt"          timestamptz NOT NULL DEFAULT now(),
  "updatedAt"          timestamptz NOT NULL DEFAULT now(),

  "synPad01" jsonb, "synPad02" varchar(255), "synPad03" varchar(255), "synPad04" varchar(255),
  "synPad05" varchar(255), "synPad06" varchar(255), "synPad07" varchar(255), "synPad08" varchar(255),
  "synPad09" varchar(255), "synPad10" varchar(255), "synPad11" varchar(255)
);

CREATE TABLE herd.moose (
  id             varchar(255) PRIMARY KEY,
  meadow         varchar(255),
  "biteCause"    varchar(255),
  code           varchar(255),
  "hasPartner"   boolean,
  "isPrevented"    varchar(255),
  "isRestricted" boolean,
  "essenceId"    varchar(255),
  location       geometry(Point, 4326),
  pelt           jsonb,
  "synPad01"     jsonb,
  "updatedAt"    timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE herd."mooseEssence" (id varchar(255) PRIMARY KEY, name varchar(255));

CREATE TABLE herd.otter (
  id varchar(255) PRIMARY KEY, name varchar(255), pelt jsonb, "updatedAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE herd.fox (
  id          varchar(255) PRIMARY KEY,
  "denId"     varchar(255) NOT NULL,
  name        varchar(255),
  number      varchar(255),
  "owlCall"   varchar(255),
  "owlId"     varchar(255),
  "boarId"    varchar(255),
  pelt        jsonb,
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE herd.boar (id varchar(255) PRIMARY KEY, name varchar(255), number varchar(255), "updatedAt" timestamptz DEFAULT now());
CREATE TABLE herd.owl  (id varchar(255) PRIMARY KEY, name varchar(255), number varchar(255), pelt jsonb, "updatedAt" timestamptz DEFAULT now());

CREATE TABLE herd.wolf (
  id          varchar(255) PRIMARY KEY,
  name        varchar(255) NOT NULL,
  "preyIds"   varchar[] NOT NULL DEFAULT '{}',
  "hawkIds"   varchar[] NOT NULL DEFAULT '{}',
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE herd.hawk (id varchar(255) PRIMARY KEY, name varchar(255), "updatedAt" timestamptz DEFAULT now());

CREATE TABLE herd.elephant (
  id                        varchar(255) PRIMARY KEY,
  "callSign"                varchar(255),
  "eagleIds"                varchar[] NOT NULL DEFAULT '{}',
  pelt                      jsonb,
  "elephantForControlBoard" jsonb,
  "trumpetMessages"         jsonb,
  "synArr01" varchar[], "synArr02" varchar[], "synArr03" varchar[],
  "updatedAt"               timestamptz NOT NULL DEFAULT now()
);

-- Hornet catalog. Column names follow the reported view; the column types and the child key are synthetic choices.
CREATE TABLE zoo.hornet_main (
  id          varchar(255) PRIMARY KEY,
  "kitRef"    varchar(255),
  entity      jsonb,
  trumpet     varchar(255),
  "hqMenu"    jsonb,
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  obsolete    boolean NOT NULL DEFAULT false
);
CREATE TABLE zoo.hornet_child (
  id           varchar(255) PRIMARY KEY,
  "kitRefs"    varchar[] NOT NULL DEFAULT '{}',
  "chargeData" jsonb
);
-- One row per main row and matching child kitRef, so id is not unique here. Contents are those of the last
-- REFRESH MATERIALIZED VIEW; the board reads zoo.hornet_main and does not depend on the refresh.
CREATE MATERIALIZED VIEW zoo.hornet AS
SELECT main_row.id, main_row."kitRef", main_row.entity, main_row.trumpet, main_row."hqMenu", main_row."updatedAt",
       main_row.obsolete, child_ref."chargeData"
  FROM zoo.hornet_main main_row
  LEFT JOIN (SELECT unnest(child_row."kitRefs") AS "kitRef", child_row."chargeData"
               FROM zoo.hornet_child child_row) child_ref
    ON main_row."kitRef"::text = child_ref."kitRef"::text;

CREATE TABLE herd.preset (
  id         varchar(255) PRIMARY KEY,
  name       varchar(255),
  "foxIds"   varchar[] NOT NULL DEFAULT '{}',
  "owlIds"   varchar[] NOT NULL DEFAULT '{}',
  "boarIds"  varchar[] NOT NULL DEFAULT '{}'
);

CREATE TABLE herd."eaglePolicy" (id varchar(255) PRIMARY KEY, "eagleId" varchar(255) NOT NULL);
CREATE TABLE herd."eagleScore"  (id varchar(255) PRIMARY KEY, "eagleId" varchar(255) NOT NULL, "campaignId" int NOT NULL);

CREATE TABLE herd.badger (
  id varchar(255) PRIMARY KEY, ref varchar(255) NOT NULL, "mooseId" varchar(255), pelt jsonb,
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE herd."bankEagle" (LIKE herd.eagle INCLUDING ALL);
