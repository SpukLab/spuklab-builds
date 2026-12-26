-- REVIEW ONLY. Not an automatic migration. Run only after extension and
-- Vault setup, endpoint deployment and security checks. No secrets in SQL.
-- Confirm exactly one Vault secret with the name below (never select decrypted value).
-- Target solely the approved isolated pilot. One dispatch per minute, only due work.
-- All-zero UUIDs are non-operational placeholders. Replace only in the authorized
-- private execution environment using the exact independently verified scope.
-- Do not commit production identifiers or enable a job with placeholder scope.
SELECT cron.schedule('cithela-calendar-pilot-sync','* * * * *',$job$
 SELECT net.http_post(
  url:='https://mcqknmqhtmihegmifuka.supabase.co/functions/v1/cithela-google-calendar-scheduled',
  headers:=jsonb_build_object('Content-Type','application/json','x-cithela-calendar-cron',v.decrypted_secret),
  body:='{}'::jsonb,timeout_milliseconds:=50000
 )
 FROM vault.decrypted_secrets v
 WHERE v.name='cithela_calendar_cron_secret'
 AND v.decrypted_secret ~ '^[A-Za-z0-9_-]{43}$'
 AND (SELECT count(*) FROM vault.decrypted_secrets WHERE name='cithela_calendar_cron_secret')=1
 AND EXISTS (
  SELECT 1 FROM cithela_private.cithela_google_calendar_connections c
  JOIN cithela_private.cithela_google_calendar_jobs j ON j.connection_id=c.id
  WHERE c.tenant_id='00000000-0000-0000-0000-000000000000'::uuid
  AND c.resource_id='00000000-0000-0000-0000-000000000000'::uuid
  AND c.actor_id='00000000-0000-0000-0000-000000000000'::uuid
  AND c.state='active' AND c.sync_enabled
  AND j.next_attempt_at<=clock_timestamp()
  AND NOT EXISTS (SELECT 1 FROM cithela_private.cithela_google_calendar_jobs leased WHERE leased.connection_id=c.id AND leased.leased_until>clock_timestamp())
 );
$job$);
-- Emergency stop (also disable CITHELA_GOOGLE_CALENDAR_AUTO_PILOT_ENABLED):
-- SELECT cron.unschedule('cithela-calendar-pilot-sync');
