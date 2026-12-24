-- Deterministic synthetic Herd fixture; contains data only.
INSERT INTO herd."mooseEssence" (id, name) VALUES ('ess1','Granite');
INSERT INTO herd.moose (id, meadow, "biteCause", code, "isPrevented", "hasPartner", "isRestricted", "essenceId", location, pelt) VALUES
  ('201','North','Cause One','AB-100','true', true, false, 'ess1', ST_SetSRID(ST_MakePoint(34.78, 32.08), 4326), '{"name":"moose one"}'),
  ('202','South','Cause Two','AB-50%','false', false, false, NULL, ST_SetSRID(ST_MakePoint(35.21, 31.77), 4326), NULL),
  ('203','North',NULL,'ZZ-1',NULL, NULL, NULL, NULL, NULL, NULL);
INSERT INTO herd.otter (id, name) VALUES ('601','River'), ('602', NULL);
INSERT INTO herd.owl (id, name, number) VALUES ('401','Owl One','O-1'), ('402','Owl Two','O-2');
INSERT INTO herd.boar (id, name, number) VALUES ('501','Boar One','B-1'), ('502','Boar Two','B-2');
INSERT INTO herd.fox (id, "denId", name, "owlCall", "owlId", "boarId", number) VALUES
  ('301','den1','Den One','Hoot','401','501','F-1'), ('302','den2','Den Two','Screech','402','502','F-2');
INSERT INTO herd.badger (id, ref, "mooseId", pelt) VALUES ('bd2','r2','201','{"part":"two"}'), ('bd1','r1','201','{"part":"one"}');
INSERT INTO herd.hawk (id, name) VALUES ('801','Hawk One'), ('802','Hawk Two');
INSERT INTO herd.wolf (id, name, "preyIds", "hawkIds") VALUES
  ('701','Pack A','{00000000-0000-4000-8000-000000000001,00000000-0000-4000-8000-000000000002,00000000-0000-4000-8000-0000000000ff}','{801}'), ('702','Pack B','{00000000-0000-4000-8000-000000000002,00000000-0000-4000-8000-000000000005}','{802}');
INSERT INTO herd.elephant (id, "callSign", "eagleIds") VALUES ('1001','Tusk','{101,103}');
INSERT INTO herd.preset (id, name, "foxIds", "owlIds", "boarIds") VALUES ('p1','Preset One','{302}','{}','{}');
INSERT INTO herd."eaglePolicy" (id, "eagleId") VALUES ('pol1','101');
INSERT INTO herd."eagleScore" (id, "eagleId", "campaignId") VALUES ('s1','102',7);
INSERT INTO zoo.hornet_main (id, "kitRef", trumpet) VALUES ('1101','kit1','Sting');
INSERT INTO zoo.hornet_child (id, "kitRefs", "chargeData") VALUES ('c1','{kit1}','{"charge":1}');
REFRESH MATERIALIZED VIEW zoo.hornet;
INSERT INTO herd.eagle (id,"featherCode","mooseId","foxId","otterId","groveRank","huntStatus",clan,"isTimeCritical","hornetIds",
                        fang,tangle,"tangleReason","latestEventAt",remark,pelt,"reserveRank","trailStepNumber","approvalA","isGrazing","reducedEntity")
VALUES ('101','00000000-0000-4000-8000-000000000001','201','den1','601',3,'NOT','meadow',true,'["1101"]','bite','core','', '2026-11-17T08:00:00Z','a','{"p":1}',5,'2',NULL,false,'{}'),
       ('102','00000000-0000-4000-8000-000000000002','202','den1',NULL,1,'FULL','ambush',false,'[]','claw','core','deep',NULL,NULL,'{}',1,'10',NULL,false,'{}'),
       ('103','00000000-0000-4000-8000-000000000003','203','den2','602',1,'NOT',NULL,false,'[]',NULL,'',NULL,NULL,NULL,'{}',NULL,'1','ok',false,'{}'),
       ('104','00000000-0000-4000-8000-000000000004',NULL,'den1',NULL,1,'NOT',NULL,false,'[]','tooth',NULL,NULL,NULL,NULL,'{}',NULL,NULL,NULL,false,'{}'),
       ('105','00000000-0000-4000-8000-000000000005','201',NULL,NULL,2,NULL,NULL,false,'[]',NULL,NULL,NULL,NULL,NULL,'{}',NULL,NULL,NULL,false,'{}');
UPDATE herd.eagle SET "attackableIds"=ARRAY['r1','r2']::varchar[] WHERE id IN ('101','105');
UPDATE herd.eagle_sync SET dataversion = 100;
