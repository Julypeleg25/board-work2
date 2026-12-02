-- Synthetic Herd database: 06-component-membership.sql
SET lock_timeout = '5s';
ALTER TABLE herd.eagle ADD COLUMN IF NOT EXISTS "attackableIds" varchar[] DEFAULT '{}';
ALTER TABLE herd."bankEagle" ADD COLUMN IF NOT EXISTS "attackableIds" varchar[] DEFAULT '{}';
RESET lock_timeout;
