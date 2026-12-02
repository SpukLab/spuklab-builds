# CITHELA USA — Taxes, Vehicle VIN & external integration
Version: 2026-12-02 · Proposed scope, not enabled in production.

## Goal
Extend the existing bilingual Utah demo (PR #211 / dependency #157), reusing the CITHELA appointment and service catalogue. Do not duplicate the professional workspace or merge the divergent branch without reconciliation with current main. No changes to payments, auth, database or production in this planning step.

## Demonstration to present
- EN/ES and America/Denver time zone.
- Taxes: appointment, general preparation guide, five administrative stages; synthetic cases only.
- Auto insurance: separate opt-in Vehicle information card; Home insurance: existing service category. VIN optional for auto insurance and for a tax consultation only when relevant and requested by the professional. Not an authentication credential or substitute for SSN/ITIN.
- Vehicle card: manual entry, barcode scanning (later), read-only result: make, model, model year, vehicle type and assembly country when available. Clearly label missing data. First demo uses fixed fictitious sample, no real VIN entry/transmission; no history or eligibility claims.
- External website: Book an appointment / Schedule tax consultation / Request an insurance consultation. First integration uses a normal link to the authorized professional's existing booking page. Later embed via a controlled widget; API only when a real developer needs it.

## VIN live implementation (separate approval)
NHTSA vPIC reference: https://vpic.nhtsa.dot.gov/api/
Use a server-mediated request to DecodeVinValues for full 17-character VINs, normalize uppercase and reject invalid characters I/O/Q, handle checksum where applicable and explicit NHTSA errors/partial records. Add timeouts, bounded retries, rate limit, accessible manual fallback, and response-field allowlist. Never send customer identity, tax details or credentials to the decoder. No logging raw VINs, no storage or correlation with identity by default. Camera only after user action; process barcode locally and discard frames; manual confirmation before request. CARFAX history and EZLynx integration are separate commercial/permission investigations, not included in vPIC.
A VIN may become sensitive when combined with identity, insurance or tax records. Real client/tax VIN submission needs review of purpose, consent, provider processing, retention, jurisdiction and applicable tax information restrictions before any live workflow. No SSN, ITIN, W-2, financial details, policy documents or tax records in generic forms, notes, URLs or SMS.

## Integration contract (proposed, not implemented)
1. Hosted link: authorized public booking route scoped to establishment/service; no personal data in URL.
2. Widget: only public booking; explicit allowed origins, CSP frame-ancestors, accessible mobile fallback to hosted route. Private invitations stay top-level and retain their existing auth safeguards. Do not pass tokens or identifiers to parent website.
3. Server API: narrowly scoped per-establishment credentials kept server-side, schema validation, rate limits, revocation, idempotency, audit without sensitive values. Signed webhook for appointment events only if requested; minimal payloads. No private profile/document access by default. Provide sample integration for third-party developer after endpoint verification.

## Sequence and acceptance
A. Review existing demo with professional; confirm actual services, tax-preparation role, reason for VIN and current workflow (EZLynx / CARFAX). No real information.
B. Add bilingual mock Vehicle card and public booking integration example using synthetic data only. Test iPhone/Safari and desktop; no external calls or persistence.
C. Reconcile branch #211 / #157 with main, audit existing modules, implement opt-in configuration per establishment and isolated authorized staging. Review security and applicable rules, including IRS tax information restrictions and FTC safeguards with responsible US professional.
D. Implement controlled live vPIC and then embedded widget only after approval and acceptance tests; evaluate external API licensing as needed.

No new deployment, database migration, real SMS, payment, live API call or production enablement authorized by this plan.
