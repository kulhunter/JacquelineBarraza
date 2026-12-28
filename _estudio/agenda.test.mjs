import test from 'node:test';
import assert from 'node:assert/strict';
import {newAgenda,putService,configureAgenda,normalizePhone,createBooking,confirmDeposit,cancelBooking,getPublicBooking,listBookings,dueReminders,markReminderSent} from './agenda.mjs';
const day=24*60*60_000, mins=n=>n*60_000;
const now=Date.parse('2027-01-07T10:00:00-03:00');
const startAt='2027-01-08T10:00:00-03:00';
const token=id=>('test-only-'+id+'-').padEnd(35,'x');
const code=c=>e=>e.code===c;
const t={name:'Centro de prueba',bank:'Banco ficticio',accountType:'Cuenta vista',account:'1234',rut:'11111111-1',email:'pago@example.invalid'};
const initial=()=>newAgenda({services:[{id:'cejas',name:'Perfilado demo',priceCLP:29991,depositPercent:30,durationMinutes:45}],transfer:t});
const make=(db,id,changes={},n=now)=>createBooking(db,{id,token:token(id),serviceId:'cejas',name:'Persona Prueba',phone:'9 1234 5678',instagram:'@demo','email':'demo@example.invalid',startAt,...changes},n);
test('normalizes international and Chile numbers, rejects malformed contacts',()=>{
  assert.equal(normalizePhone('9 1234 5678'),'+56912345678');
  assert.equal(normalizePhone('+56 (9) 1234-5678'),'+56912345678');
  assert.equal(normalizePhone('00549123456789'),'+549123456789');
  assert.throws(()=>normalizePhone('abc 9 1234 5678'),code('invalid_phone'));
  assert.throws(()=>normalizePhone('+56112345678'),code('invalid_phone'));
  assert.throws(()=>make(initial(),'a',{instagram:'https://not-an-account.example'}),code('invalid_input'));
  assert.throws(()=>make(initial(),'a',{email:'bad\n@example.invalid'}),code('invalid_input'));
});
test('explicit CLP ceiling, configured transfer and private token projection',()=>{
  const db=initial(), booking=make(db,'a');
  assert.equal(booking.depositCLP,8998);
  assert.equal(booking.phone,'+56912345678');
  assert.equal(booking.startAt,now+day);
  assert.equal(booking.endAt,now+day+mins(45));
  assert.equal(booking.status,'pending');
  assert.equal(getPublicBooking(db,'bad',now),null);
  assert.deepEqual(getPublicBooking(db,token('a'),now),{status:'pending',serviceName:'Perfilado demo',
    startAt:now+day,endAt:now+day+mins(45),amountCLP:29991,depositCLP:8998,expiresAt:now+mins(120),
    timeZone:'America/Santiago',transfer:t});
  assert.deepEqual(getPublicBooking(db,token('a'),now+mins(120)),{status:'expired'});
  const publicResult=getPublicBooking(db,token('a'),now);publicResult.transfer.account='edited';
  assert.notEqual(db.settings.transfer.account,'edited');
});
test('prevents overlap, allows exact adjacency and releases expired pending slots',()=>{
  const db=initial();
  make(db,'a');
  assert.throws(()=>make(db,'b',{startAt:'2027-01-08T10:44:00-03:00'}),code('booking_conflict'));
  make(db,'b',{startAt:'2027-01-08T10:45:00-03:00'});
  const newB=make(db,'c',{},now+mins(120));
  assert.equal(newB.status,'pending');
  assert.equal(listBookings(db,now+mins(120)).find(b=>b.id==='a').status,'expired');
  assert.throws(()=>confirmDeposit(db,{id:'a',receivedCLP:8998},now+mins(120)),code('booking_unavailable'));
  assert.throws(()=>make(db,'d',{token:token('c')},now+mins(121)),code('duplicate_id'));
});
test('manual confirmation enforces minimum, records amount, is idempotent, hides transfer',()=>{
  const db=initial();make(db,'a',{},now-1);
  assert.throws(()=>confirmDeposit(db,{id:'a',receivedCLP:8997},now),code('invalid_input'));
  assert.throws(()=>confirmDeposit(db,{id:'a',receivedCLP:30000},now),code('invalid_input'));
  const args={id:'a',receivedCLP:12000,reference:'Abono confirmado en banco'};
  const one=confirmDeposit(db,args,now), two=confirmDeposit(db,args,now+mins(1));
  assert.equal(one.status,'confirmed');
  assert.equal(one.receivedCLP,12000);
  assert.deepEqual(one,two);
  assert.throws(()=>confirmDeposit(db,{...args,reference:'Otro movimiento'},now),code('booking_confirmed'));
  assert.equal(getPublicBooking(db,token('a'),now).transfer,null);
  assert.equal(getPublicBooking(db,token('a'),now).reference,undefined);
  assert.equal(dueReminders(db,now).length,0,'no WhatsApp without opt-in');
  assert.throws(()=>make(db,'b',{},now+mins(300)),code('booking_conflict'));
  cancelBooking(db,'a',now+mins(301));
  assert.deepEqual(getPublicBooking(db,token('a'),now+mins(301)),{status:'cancelled'});
  make(db,'b',{},now+mins(301));
});
test('confirmation outbox is durable, opt-in, and never duplicates or sends stale reminders',()=>{
  const db=initial();make(db,'a',{reminderConsent:true});
  assert.deepEqual(db.outbox,[]);
  confirmDeposit(db,{id:'a',receivedCLP:8998},now);
  confirmDeposit(db,{id:'a',receivedCLP:8998},now+mins(1));
  assert.equal(db.outbox.length,2);
  assert.deepEqual(dueReminders(db,now-1),[]);
  const one=dueReminders(db,now)[0];
  assert.equal(one.offsetMinutes,1440);
  assert.equal(one.phone,'+56912345678');
  assert.equal(dueReminders(db,one.expiresAt).length,1);
  assert.equal(dueReminders(db,one.expiresAt)[0].offsetMinutes,180);
  assert.throws(()=>markReminderSent(db,one.id,one.expiresAt),code('reminder_unavailable'));
  const copy=JSON.parse(JSON.stringify(db));
  assert.equal(markReminderSent(copy,one.id,now+1).status,'sent');
  assert.equal(markReminderSent(copy,one.id,now+2).sentAt,now+1);
  assert.deepEqual(dueReminders(copy,now+mins(1)),[]);
  const next=copy.outbox[1];
  cancelBooking(copy,'a',next.dueAt-1);
  assert.deepEqual(dueReminders(copy,next.dueAt),[]);
  assert.throws(()=>markReminderSent(copy,next.id,next.dueAt),code('reminder_unavailable'));
});
test('past reminder slots are not sent as a burst on late confirmation',()=>{
  const db=initial();make(db,'a',{reminderConsent:true},now+mins(1259));
  confirmDeposit(db,{id:'a',receivedCLP:8998},now+mins(1261));
  assert.equal(db.outbox.length,0,'both cutoffs already passed');
});
test('zero deposit confirms immediately and service edits do not alter a booking snapshot',()=>{
  const db=initial();putService(db,{...db.services[0],depositPercent:0});
  const b=make(db,'a',{reminderConsent:true});
  assert.equal(b.status,'confirmed');
  assert.equal(b.depositCLP,0);
  assert.equal(db.outbox.length,2);
  putService(db,{...db.services[0],name:'Nuevo nombre',priceCLP:80000});
  assert.equal(listBookings(db,now)[0].serviceName,'Perfilado demo');
  assert.equal(listBookings(db,now)[0].amountCLP,29991);
});
test('strict date parsing prevents naive and impossible civil times; offset equivalence accepted',()=>{
  const db=initial();
  for(const value of ['2027-01-08T10:00','2027-02-30T10:00:00-03:00','2027-01-08T24:00:00-03:00','2027-01-08T10:00:00+14:01','2027-13-08T10:00Z','2026-01-08T13:00Z']){
    assert.throws(()=>make(db,'a',{startAt:value}),code('invalid_datetime'),value);
  }
  const b=make(db,'a',{startAt:'2027-01-08T13:00:00Z'});
  assert.equal(b.startAt,Date.parse(startAt));
});
test('settings validation is atomic and minimum hold is capped by start time',()=>{
  const db=initial();
  assert.throws(()=>configureAgenda(db,{reminderOffsets:[-1]}),code('invalid_input'));
  assert.deepEqual(db.settings.reminderOffsets,[1440,180]);
  const b=make(db,'a',{startAt:'2027-01-07T10:15:00-03:00'});
  assert.equal(b.expiresAt,b.startAt);
  assert.deepEqual(getPublicBooking(db,token('a'),b.startAt),{status:'expired'});
});
