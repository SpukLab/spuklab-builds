# ChronoMed Cloudflare alarm pilot

Synthetic data only. No change to the original app, GitHub Pages, CITHELA, or the existing Render service. This worker sends the same generic notification as the Render pilot, and the shared rules use local date and time for the synthetic dose. It supports at most one pending reminder per subscription, at most 20 slots, and a 30–600 second window.

## Verify locally

With Node 22+ run `npm ci` and `npm test` from this directory. The test builds through Wrangler, runs the Worker and a SQLite Durable Object under Miniflare, restarts the runtime using the same persistence directory, and verifies the actual alarm activates without a request. It checks replacement, cancellation, no duplicate and the Web Push request format. Its service-binding receiver is local and fake. This does not test delivery to a real iPhone.

## Preview setup

Use a dedicated Worker name and origin. A free temporary preview is possible using Wrangler's `deploy --temporary` after the intended user's terms approval. Do not use paid services or attach this to a production app. Cloudflare states temporary previews expire in 60 minutes unless claimed. Source: https://developers.cloudflare.com/workers/platform/claim-deployments/

Set `PILOT_ORIGIN` to the exact assigned origin and use `PILOT_CODE` (random, at least 20 characters), a dedicated VAPID key pair (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`), and a valid `VAPID_SUBJECT` contact. Use Cloudflare secret storage or Wrangler's secrets file from outside the repository, never commit these values. The page fails closed until configured. Do not bind the local-only test receiver `PUSH_TEST_SINK` in a live preview.

Jobs and the alarm are committed as a single storage transaction. Dispatch is claimed before the push service is contacted; if the result is unknown, it is not automatically retried. Pending subscription data is removed on cancellation, expiration or claim. The timeout and bounded test scope are not suitable for real medication reminders. A 2xx push response does not confirm that iOS displayed a notification.
