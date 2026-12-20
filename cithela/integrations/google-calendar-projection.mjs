// Pure projection of authoritative CITHELA appointments; no OAuth or network.
export const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.app.created';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const statuses = new Set(['pending','confirmed','cancelled','attended','no_show']);
function normalizeId(value) {
  if (typeof value !== 'string' || !uuid.test(value)) throw new TypeError('Invalid UUID');
  return value.toLowerCase().replaceAll('-', '');
}
function instant(value) {
  if (typeof value !== 'string' || !/(?:Z|[+-]\d{2}:\d{2})$/i.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new TypeError('Invalid timestamp with timezone');
  }
  return new Date(value).toISOString();
}
export function projectAppointment(appointment, {tenantId, resourceId} = {}) {
  if (!appointment || typeof appointment !== 'object') throw new TypeError('Missing appointment');
  const tenant = normalizeId(tenantId), resource = normalizeId(resourceId);
  if (normalizeId(appointment.tenant_id) !== tenant ||
      normalizeId(appointment.resource_id) !== resource) throw new Error('Appointment outside connection scope');
  const id = 'cithela' + tenant + normalizeId(appointment.id);
  if (!statuses.has(appointment.status)) throw new Error('Unknown appointment status');
  if (appointment.status === 'cancelled') return {operation:'delete', eventId:id};
  const start = instant(appointment.starts_at), end = instant(appointment.ends_at);
  if (Date.parse(end) <= Date.parse(start)) throw new RangeError('Invalid appointment interval');
  // No patient names, contact details, medical reason, notes, service, or attendees.
  return {operation:'upsert', eventId:id, event:{
    id, summary:'CITHELA · Turno', visibility:'private',
    transparency: ['pending','confirmed'].includes(appointment.status) ? 'opaque' : 'transparent',
    start:{dateTime:start}, end:{dateTime:end}
  }};
}
