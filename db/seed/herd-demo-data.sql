-- Larger synthetic data for the web client's example boards; contains data only.
-- Run after herd-fixture.sql, then drain the queue: SELECT board.sync_queued_eagles(500); until board.eagle_row is complete.
INSERT INTO herd."mooseEssence" (id, name) VALUES ('ess2','Basalt'),('ess3','Slate'),('ess4','Flint');
INSERT INTO herd.otter (id, name) SELECT (6100+n)::text, 'Otter '||n FROM generate_series(1,8) n;
INSERT INTO herd.moose (id, meadow, "biteCause", code, "isBlocked", "hasPartner", "isRestricted", "essenceId", location)
SELECT (20000+k)::text, (ARRAY['North','South','East','West'])[1+k%4], 'Cause '||(k%7), 'MC-'||k, (k%9=0)::text, k%3=0, false,
       (ARRAY['ess1','ess2','ess3','ess4'])[1+k%4],
       ST_SetSRID(ST_MakePoint(34.3+random()*1.2, 29.6+random()*3.6), 4326)
FROM generate_series(1,400) k;
INSERT INTO herd.fox (id, "denId", name, "owlCall", "owlId", "boarId", number)
SELECT (3100+n)::text, 'bden'||n, 'Den '||n, 'Call '||n, (ARRAY['401','402'])[1+n%2], (ARRAY['501','502'])[1+n%2], 'F-'||(100+n)
FROM generate_series(1,16) n;
INSERT INTO herd.wolf (id, name, "preyIds", "hawkIds")
SELECT (7100+w)::text, 'Pack '||w,
       (SELECT array_agg('10000000-0000-4000-8000-'||lpad(i::text,12,'0')) FROM generate_series(1,8000) i WHERE i%20=w-1),
       ARRAY[(ARRAY['801','802'])[1+w%2]]
FROM generate_series(1,20) w;
INSERT INTO herd.eagle (id,"featherCode","mooseId","foxId","otterId","groveRank","huntStatus",clan,"isTimeCritical","hornetIds",
                        fang,tangle,"tangleReason","latestEventAt",remark,pelt,"reserveRank","trailStepNumber","approvalA","isGrazing","reducedEntity")
SELECT (500000+i)::text, '10000000-0000-4000-8000-'||lpad(i::text,12,'0'), (20000+1+i%400)::text, 'bden'||(1+i%16), (6100+1+i%8)::text,
       1+i%9, (ARRAY['NOT','ACTIVE','FULL'])[1+i%3], (ARRAY['meadow','ambush','ridge','marsh','grove'])[1+i%5], i%11=0, '[]',
       (ARRAY['bite','claw','tooth'])[1+i%3], (ARRAY['core','edge'])[1+i%2], '', now() - (i||' minutes')::interval, 'remark '||i, '{}', 1+i%6, (1+i%12)::text, NULL, i%13=0, '{}'
FROM generate_series(1,8000) i;
UPDATE herd.eagle_sync SET dataversion = nextval('herd.dataversion_a'), "updatedAt" = now();
