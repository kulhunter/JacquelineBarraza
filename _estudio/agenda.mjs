// Agenda domain logic. Pass only authorized admin operations here.
// Persist one agenda aggregate atomically (e.g. one Durable Object or a CAS transaction).
// Never serialize this aggregate to a public endpoint: use getPublicBooking for that.
export const CHILE_TIME_ZONE = 'America/Santiago';
export class AgendaError extends Error {
  constructor(code, message) { super(message); this.name='AgendaError'; this.code=code; }
}
const bad=(code,message)=>{throw new AgendaError(code,message);};
const minute=60_000;
const integer=(n,lo,hi,label)=>{
  if(!Number.isSafeInteger(n)||n<lo||n>hi)bad('invalid_input',`${label}: usa un entero entre ${lo} y ${hi}.`);
  return n;
};
const str=(s,max,label,required=false)=>{
  if((s===undefined||s===null||s==='')&&!required)return '';
  if(typeof s!=='string'||s.trim().length>max||/[\u0000-\u001f\u007f]/.test(s)||(required&&!s.trim()))bad('invalid_input',label+' no válido.');
  return s.trim();
};
const idOf=(s,label='Identificador')=>{
  if(typeof s!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(s))bad('invalid_input',label+' no válido.');
  return s;
};
const tokenPattern=/^[A-Za-z0-9_-]{32,160}$/;
const timestamp=(n)=>integer(n,0,8_640_000_000_000_000,'Fecha');
function readISO(value){
  const m=typeof value==='string'&&/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|([+-])(\d{2}):(\d{2}))$/.exec(value);
  if(!m)bad('invalid_datetime','Indica una hora ISO con zona horaria, por ejemplo 2027-01-08T10:00:00-03:00.');
  const [year,month,day,hour,min,sec]=m.slice(1,7).map(Number);
  const leap=year%4===0&&(year%100!==0||year%400===0);
  const days=[31,leap?29:28,31,30,31,30,31,31,30,31,30,31];
  if(year<1970||day<1||day>days[month-1]||!(month>=1&&month<=12)||hour>23||min>59||
     (Number.isFinite(sec)&&sec>59)||(m[9]&&(Number(m[10])>14||Number(m[11])>59||(m[10]==='14'&&m[11]!=='00'))))bad('invalid_datetime','Fecha u hora no válida.');
  const n=Date.parse(value);
  if(!Number.isFinite(n))bad('invalid_datetime','Fecha u hora no válida.');
  return n;
}
export function normalizePhone(value){
  const raw=str(value,35,'Teléfono',true);
  if(!/^\+?[\d ()-]+$/.test(raw))bad('invalid_phone','Teléfono no válido.');
  let n=raw.replace(/[ ()-]/g,'');
  if(n.startsWith('00'))n='+'+n.slice(2);
  else if(/^56[2-9]\d{8}$/.test(n))n='+'+n;
  else if(/^[2-9]\d{8}$/.test(n))n='+56'+n;
  if(!/^\+[1-9]\d{7,14}$/.test(n)||(n.startsWith('+56')&&!/^\+56[2-9]\d{8}$/.test(n)))bad('invalid_phone','Usa un número chileno de nueve dígitos o un número internacional con prefijo +.');
  return n;
}
const emailOf=(s)=>{
  const value=str(s,160,'Correo');
  if(value&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))bad('invalid_input','Correo no válido.');
  return value;
};
const instagramOf=(s)=>{
  const value=str(s,31,'Instagram').replace(/^@/,'');
  if(value&&!/^[A-Za-z0-9._]{1,30}$/.test(value))bad('invalid_input','Usa solo el nombre de usuario de Instagram.');
  return value;
};
function transferOf(value){
  if(value===null||value===undefined)return null;
  if(typeof value!=='object'||Array.isArray(value))bad('invalid_input','Datos de transferencia no válidos.');
  const rem={
    name:str(value.name??value.holder??value.titular,120,'Titular',true),
    bank:str(value.bank??value.banco,100,'Banco',true),
    accountType:str(value.accountType??value.tipoCuenta??value.tipo,80,'Tipo de cuenta',true),
    account:str(value.account??value.accountNumber??value.numeroCuenta??value.cuenta,50,'Número de cuenta',true),
    rut:str(value.rut,20,'RUT'),
    email:emailOf(value.email)
  };
  return rem;
}
export function newAgenda({services=[],transfer=null,holdMinutes=120,reminderOffsets=[1440,180]}={}){
  const db={version:1,services:[],bookings:[],outbox:[],settings:{holdMinutes:120,reminderOffsets:[],transfer:null}};
  configureAgenda(db,{holdMinutes,reminderOffsets,transfer});
  if(!Array.isArray(services))bad('invalid_input','Lista de servicios no válida.');
  for(const s of services)putService(db,s);
  return db;
}
export function configureAgenda(db,input={}){
  const {transfer=db.settings.transfer,holdMinutes=db.settings.holdMinutes,reminderOffsets=db.settings.reminderOffsets}=input;
  if(!Array.isArray(reminderOffsets)||reminderOffsets.length>5)bad('invalid_input','Usa hasta cinco recordatorios.');
  const next={transfer:transferOf(transfer),holdMinutes:integer(holdMinutes,5,10_080,'Retención (minutos)'),
    reminderOffsets:[...new Set(reminderOffsets.map(n=>integer(n,1,10_080,'Anticipación del recordatorio (minutos)')))].sort((a,b)=>b-a)};
  db.settings=next;
  return {...next,reminderOffsets:[...next.reminderOffsets],transfer:next.transfer?{...next.transfer}:null};
}
export function putService(db,input){
  const s={id:idOf(input.id),name:str(input.name,100,'Servicio',true),priceCLP:integer(input.priceCLP,1,100_000_000,'Precio CLP'),
   depositPercent:integer(input.depositPercent,0,100,'Porcentaje de abono'),
   durationMinutes:integer(input.durationMinutes,5,1440,'Duración (minutos)'),
   active:input.active!==false};
  // CLP has no fractional pesos. Round upward so the configured minimum is met.
  s.depositCLP=Math.ceil(s.priceCLP*s.depositPercent/100);
  const index=db.services.findIndex(x=>x.id===s.id);
  if(index===-1)db.services.push(s);else db.services[index]=s;
  return {...s};
}
function visibleStatus(b,n){return b.status==='pending'&&b.expiresAt<=n?'expired':b.status;}
function viewAdmin(b,n){
  const {token,...data}=b;
  return {...data,status:visibleStatus(b,n),token};
}
function findBooking(db,id){
  const b=db.bookings.find(e=>e.id===idOf(id));
  if(!b)bad('not_found','Reserva no encontrada.');
  return b;
}
function queueReminders(db,b,n) {
  const candidates=db.settings.reminderOffsets.map(offset=>({offset,dueAt:b.startAt-offset*minute})).filter(r=>r.dueAt>=n);
  for(let i=0;i<candidates.length;i++){
    const {offset,dueAt}=candidates[i];
    db.outbox.push({id:b.id+'-reminder-'+offset,bookingId:b.id,offsetMinutes:offset,dueAt,
      expiresAt:candidates[i+1]?.dueAt??b.startAt,status:'queued',sentAt:null});
  }
}
export function createBooking(db,input,now=Date.now()){
  const n=timestamp(now),id=idOf(input.id),token=input.token;
  if(typeof token!=='string'||!tokenPattern.test(token))bad('invalid_token','Genera un enlace de reserva seguro.');
  if(db.bookings.some(b=>b.id===id||b.token===token))bad('duplicate_id','La reserva o el enlace ya existen.');
  const service=db.services.find(s=>s.id===input.serviceId&&s.active);
  if(!service)bad('unknown_service','Selecciona un servicio activo.');
  const startAt=readISO(input.startAt),endAt=startAt+service.durationMinutes*minute;
  if(startAt<=n)bad('invalid_datetime','Elige una hora futura.');
  if(db.bookings.some(b=>['pending','confirmed'].includes(visibleStatus(b,n))&&b.startAt<endAt&&startAt<b.endAt))
    bad('booking_conflict','Ya existe una reserva que ocupa parte de ese horario.');
  const b={id,token,serviceId:service.id,serviceName:service.name,serviceDurationMinutes:service.durationMinutes,
    name:str(input.name,120,'Nombre del cliente',true),phone:normalizePhone(input.phone),
    instagram:instagramOf(input.instagram),email:emailOf(input.email),amountCLP:service.priceCLP,
    depositPercent:service.depositPercent,depositCLP:service.depositCLP,receivedCLP:null,reference:'',
    startAt,endAt,createdAt:n,expiresAt:Math.min(startAt,n+db.settings.holdMinutes*minute),
    status:service.depositCLP===0?'confirmed':'pending',confirmedAt:service.depositCLP===0?n:null,cancelledAt:null,
    reminderConsent:input.reminderConsent===true};
  if(!b.depositCLP)b.receivedCLP=0;
  db.bookings.push(b);
  if(b.status==='confirmed'&&b.reminderConsent)queueReminders(db,b,n);
  return viewAdmin(b,n);
}
// This operation is for an authenticated admin *after checking bank settlement*.
// No public endpoint, screenshot, webhook or message may invoke it implicitly.
export function confirmDeposit(db,{id,receivedCLP,reference},now=Date.now()){
  const n=timestamp(now),b=findBooking(db,id);
  const received=integer(receivedCLP,b.depositCLP,b.amountCLP,'Abono verificado CLP');
  const ref=str(reference,120,'Referencia interna');
  const status=visibleStatus(b,n);
  if(status==='confirmed'){
    if(b.receivedCLP===received&&b.reference===ref)return viewAdmin(b,n);
    bad('booking_confirmed','La reserva ya está confirmada.');
  }
  if(status!=='pending')bad('booking_unavailable','La reserva ya no está vigente. Revisa el abono y agenda manualmente si corresponde.');
  b.status='confirmed';b.confirmedAt=n;b.receivedCLP=received;b.reference=ref;
  if(b.reminderConsent)queueReminders(db,b,n);
  return viewAdmin(b,n);
}
export function cancelBooking(db,id,now=Date.now()){
  const n=timestamp(now),b=findBooking(db,id);
  if(b.status==='cancelled')return viewAdmin(b,n);
  if(b.startAt<=n)bad('booking_unavailable','No se puede cancelar una hora que ya empezó.');
  b.status='cancelled';b.cancelledAt=n;
  for(const r of db.outbox)if(r.bookingId===id&&r.status==='queued')r.status='cancelled';
  return viewAdmin(b,n);
}
export function listBookings(db,now=Date.now()){
  const n=timestamp(now);
  return db.bookings.map(b=>viewAdmin(b,n)).sort((a,b)=>a.startAt-b.startAt||a.id.localeCompare(b.id));
}
export function getPublicBooking(db,token,now=Date.now()){
  if(typeof token!=='string'||!tokenPattern.test(token))return null;
  const b=db.bookings.find(e=>e.token===token);
  if(!b)return null;
  const n=timestamp(now),status=visibleStatus(b,n);
  if(n>=b.startAt||status==='cancelled'||status==='expired')return {status:status==='cancelled'?'cancelled':'expired'};
  const {serviceName,startAt,endAt,amountCLP,depositCLP,expiresAt}=b;
  return {status,serviceName,startAt,endAt,amountCLP,depositCLP,expiresAt,timeZone:CHILE_TIME_ZONE,
    transfer:status==='pending'&&db.settings.transfer?{...db.settings.transfer}:null};
}
// Dispatcher design: before transmission, select/claim through a durable transaction,
// resolve the locally stored consent, and use provider idempotency/dedupe if available.
// No sending occurs in this module. Do not mark a reminder "sent" on provider failure.
export function dueReminders(db,now=Date.now()){
  const n=timestamp(now);
  return db.outbox.flatMap(r=>{
    if(r.status!=='queued'||r.dueAt>n||r.expiresAt<=n)return [];
    const b=db.bookings.find(x=>x.id===r.bookingId);
    if(!b?.reminderConsent||b.status!=='confirmed'||b.startAt<=n)return [];
    return [{...r,phone:b.phone,name:b.name,serviceName:b.serviceName,startAt:b.startAt,timeZone:CHILE_TIME_ZONE}];
  }).sort((a,b)=>a.dueAt-b.dueAt||a.id.localeCompare(b.id));
}
export function markReminderSent(db,id,now=Date.now()){
  const n=timestamp(now),r=db.outbox.find(x=>x.id===id);
  if(!r)bad('not_found','Recordatorio no encontrado.');
  if(r.status==='sent')return {...r};
  if(r.status!=='queued'||r.dueAt>n||r.expiresAt<=n)bad('reminder_unavailable','El recordatorio no está vigente.');
  r.status='sent';r.sentAt=n;return {...r};
}
