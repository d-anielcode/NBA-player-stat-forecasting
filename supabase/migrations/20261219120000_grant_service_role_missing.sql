-- service_role had no table privileges on sim_3pm or system_locks (new tables on
-- this project get no API grants by default), so:
--   * sim_3pm.py upserts failed with 42501 -> table empty all season, 3PM sim never
--     reached the model;
--   * /api/enrich's system_locks mutex errored and "proceeded without lock".
-- feed_announcements lacked UPDATE (code only inserts/deletes; granted for parity).
-- Both stay non-public (no anon grants), matching 20261025140000_lock_down_public_writes.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sim_3pm      TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.system_locks TO service_role;
GRANT UPDATE ON public.feed_announcements TO service_role;
