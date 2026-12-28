-- prop_history is a per-day snapshot keyed by (id, game_date): every writer
-- upserts with onConflict 'id,game_date'. But the primary key was (id) alone.
-- props rows keep their id across days when the same player/stat/line/direction
-- comes back (props refresh upserts on that natural key), so on back-to-backs the
-- next day's snapshot hit "duplicate key value violates unique constraint
-- prop_history_pkey" and the whole upsert batch was dropped (2026-12-19: 0 of 582
-- props snapshotted, so that night would not have been graded).
-- Make the existing (id, game_date) unique index the primary key. No foreign keys
-- reference either table. Same fix for the WNBA mirror (created LIKE prop_history).
ALTER TABLE public.prop_history
  DROP CONSTRAINT prop_history_pkey,
  ADD CONSTRAINT prop_history_pkey PRIMARY KEY USING INDEX prop_history_id_game_date_idx;

ALTER TABLE public.wnba_prop_history
  DROP CONSTRAINT wnba_prop_history_pkey,
  ADD CONSTRAINT wnba_prop_history_pkey PRIMARY KEY USING INDEX wnba_prop_history_id_game_date_idx;
