-- Synthetic Herd database: 03-source-indexes.sql
CREATE INDEX eagle_feather_code         ON herd.eagle ("featherCode");
CREATE INDEX eagle_rep_id               ON herd.eagle ("repId");
CREATE INDEX eagle_moose_id             ON herd.eagle ("mooseId");
CREATE INDEX eagle_fox_id               ON herd.eagle ("foxId");
CREATE INDEX eagle_otter_id             ON herd.eagle ("otterId");
CREATE INDEX eagle_elephant_ids         ON herd.eagle ("elephantIds");
CREATE INDEX eagle_hornet_ids           ON herd.eagle USING gin ("hornetIds");
CREATE INDEX eagle_connected_plan_rep_ids ON herd.eagle ("connectedPlanRepIds");
CREATE INDEX eagle_delay                ON herd.eagle (delay);
CREATE INDEX eagle_trail_step           ON herd.eagle ("trailStep");
CREATE INDEX eagle_trail_step_number    ON herd.eagle ("trailStepNumber");
CREATE INDEX eagle_clan                 ON herd.eagle (clan);
CREATE INDEX eagle_fang                 ON herd.eagle (fang);
CREATE INDEX eagle_hunt_status          ON herd.eagle ("huntStatus");
CREATE INDEX eagle_tangle               ON herd.eagle (tangle);
CREATE INDEX eagle_tangle_reason        ON herd.eagle ("tangleReason");
CREATE INDEX eagle_tether_status        ON herd.eagle ("tetherStatus");
CREATE INDEX eagle_chosen_wolves_status ON herd.eagle ("chosenWolvesStatus");
CREATE INDEX eagle_grove_rank           ON herd.eagle ("groveRank");
CREATE INDEX eagle_reserve_rank         ON herd.eagle ("reserveRank");
CREATE INDEX eagle_meadow_seq           ON herd.eagle ("meadowSeq");
CREATE INDEX eagle_updated_at           ON herd.eagle ("updatedAt");
CREATE INDEX eagle_role_and_step        ON herd.eagle ("roleAndStep");
CREATE INDEX eagle_latest_event_at      ON herd.eagle ("latestEventAt");

CREATE INDEX moose_location    ON herd.moose USING gist (location);
CREATE INDEX moose_has_partner ON herd.moose ("hasPartner");
CREATE INDEX moose_code        ON herd.moose (code);
CREATE INDEX moose_essence_id  ON herd.moose ("essenceId");
CREATE UNIQUE INDEX fox_den_id ON herd.fox ("denId");
CREATE INDEX fox_owl_id        ON herd.fox ("owlId");
CREATE INDEX fox_boar_id       ON herd.fox ("boarId");

CREATE INDEX wolf_prey_ids ON herd.wolf USING gin ("preyIds");
CREATE INDEX wolf_name     ON herd.wolf (name);
CREATE INDEX wolf_hawk_ids ON herd.wolf USING gin ("hawkIds");
CREATE INDEX elephant_eagle_ids ON herd.elephant USING gin ("eagleIds");
CREATE INDEX eagle_policy_eagle_id ON herd."eaglePolicy" ("eagleId");
CREATE INDEX eagle_score_eagle_id  ON herd."eagleScore" ("eagleId", "campaignId");
CREATE UNIQUE INDEX badger_ref     ON herd.badger (ref);
CREATE INDEX badger_moose_id   ON herd.badger ("mooseId");

CREATE INDEX eagle_attackable_ids ON herd.eagle USING gin ("attackableIds");
CREATE INDEX bank_eagle_attackable_ids ON herd."bankEagle" USING gin ("attackableIds");
