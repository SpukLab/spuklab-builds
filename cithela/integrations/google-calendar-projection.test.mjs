import test from 'node:test';
import assert from 'node:assert/strict';
import {projectAppointment, CALENDAR_SCOPE} from './google-calendar-projection.mjs';
const tenantId='11111111-1111-4111-8111-111111111111';
const resourceId='22222222-2222-4222-8222-222222222222';
const scope={tenantId,resourceId};
const appointment={id:'33333333-3333-4333-8333-333333333333',tenant_id:tenantId,resource_id:resourceId,status:'pending',starts_at:'2026-12-15T10:00:00-03:00',ends_at:'2026-12-15T10:30:00-03:00',person_id:'private',service_name:'private',reason:'private',notes:'private'};
test('minimal permission and payload',()=>{
  assert.equal(CALENDAR_SCOPE,'https://www.googleapis.com/auth/calendar.app.created');
  const {event,operation}=projectAppointment(appointment,scope);
  assert.equal(operation,'upsert');
  assert.match(event.id,/^[0-9a-v]{5,1024}$/);
  assert.equal(event.visibility,'private');
  assert.equal(event.start.dateTime,'2026-12-15T13:00:00.000Z');
  assert.equal(event.transparency,'opaque');
  assert.deepEqual(Object.keys(event).sort(),['end','id','start','summary','transparency','visibility']);
  assert.ok(!JSON.stringify(event).includes('33333333-'));
  assert.ok(!JSON.stringify(event).includes('person_id'));
});
test('rescheduling and confirmation preserve identifier',()=>{
  const a=projectAppointment(appointment,scope);
  const b=projectAppointment({...appointment,status:'confirmed',starts_at:'2026-12-15T14:00:00Z',ends_at:'2026-12-15T14:30:00Z'},scope);
  assert.equal(a.eventId,b.eventId);
  assert.notEqual(a.event.start.dateTime,b.event.start.dateTime);
});
test('cancel and historical outcome',()=>{
  const {eventId}=projectAppointment(appointment,scope);
  assert.deepEqual(projectAppointment({...appointment,status:'cancelled'},scope),{operation:'delete',eventId});
  for (const status of ['attended','no_show']) assert.equal(projectAppointment({...appointment,status},scope).event.transparency,'transparent');
});
test('reject tenant or resource mismatch',()=>{
  assert.throws(()=>projectAppointment({...appointment,tenant_id:resourceId},scope),/outside/);
  assert.throws(()=>projectAppointment({...appointment,resource_id:tenantId},scope),/outside/);
});
test('reject ambiguous timestamps and unknown status',()=>{
  assert.throws(()=>projectAppointment({...appointment,starts_at:'2026-12-15T10:00:00'},scope),/timestamp/);
  assert.throws(()=>projectAppointment({...appointment,ends_at:appointment.starts_at},scope),/interval/);
  assert.throws(()=>projectAppointment({...appointment,status:'unknown'},scope),/status/);
});
