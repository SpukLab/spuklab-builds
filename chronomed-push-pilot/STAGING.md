# ChronoMed: staging only

- Do not use for actual medication. Nothing here migrates patient data or changes main, CITHELA, GitHub Pages or the live pilot.
- The staging copy of ChronoMed uses a separate browser storage key. Local occurrence keys include local date, medication ID and time. The end date is inclusive. Old UTC keys are retained if supplied in test fixtures, not automatically interpreted as the status of a neighboring local date.
- The device pilot and staging dashboard use the same date utility. The pilot still recognizes only one synthetic reminder per subscription for up to ten minutes.
- The optional `PILOT_QUEUE_FILE` must be an absolute path on a private, persistent volume and `PILOT_QUEUE_KEY` a stable 32-byte hex key kept in secret storage. Use one process and one instance only. The encrypted file contains a subscription while an alarm is pending, no medical record. Omit both settings for the original in-memory test mode. An interrupted send is not retried automatically: its delivery may have succeeded. Late jobs expire. Render Free does not provide persistent volumes or an always-running scheduler.
- Run: `TZ=America/Argentina/Buenos_Aires node --test chronomed-push-pilot/staging.test.mjs`. Tests use fake subscriptions and never contact a push provider.
- Before any real-use pilot, validate an always-available scheduler, several successive reminders, restarts and offline-device behavior, and plan an explicit transition for historical records without making existing entries appear untaken.
