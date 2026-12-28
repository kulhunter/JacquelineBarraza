import * as A from './agenda.mjs';
import * as C from './academy.mjs';
import {makeManualWhatsAppLink} from './whatsapp.mjs';

const MIN=60_000, DAY=1440*MIN, MAX_BODY=96*1024;
const CLO='America/Santiago';
const tz=new Intl.DateTimeFormat('sv-SE',{timeZone:CLO,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const tokenOK=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const tok=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
const uid=kind=>kind+'-'+crypto.randomUUID();
const digest=async x=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(x))),b=>b.toString(16).padStart(2,'0')).join('');
class Fault extends Error {constructor(status,code,message){super(message);this.status=status;this.code=code;}}
const check=(ok,status,code,msg)=>{if(!ok)throw new Fault(status,code,msg);};
const text=(x,n,required=false)=>{
 if(x===undefined||x===null)x='';
 check(typeof x==='string'&&x.length<=n&&!/[\u0000-\u001f\u007f]/.test(x),400,'invalid_input','Revisa los datos ingresados.');
 const v=x.trim();check(!required||v,400,'required','Completa los campos obligatorios.');return v;
};
const email=x=>{const v=text(x,160);check(!v||/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v),400,'invalid_email','Revisa el correo.');return v;};
const insta=x=>{const v=text(x,31).replace(/^@/,'');check(!v||/^[a-z0-9._]{1,30}$/i.test(v),400,'invalid_instagram','Usa solo el usuario de Instagram.');return v;};
function city(x){const v=x||'santiago';check(['santiago','antofagasta'].includes(v),400,'invalid_city','Selecciona Santiago o Antofagasta.');return v;}
export function localToISO(value){
 check(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value),400,'invalid_local','Ingresa fecha y hora de Chile.');
 const m=['-03:00','-04:00'].map(o=>new Date(value+o)).filter(d=>!Number.isNaN(+d)&&tz.format(d).replace(' ','T')===value);
 check(m.length===1,400,'dst_time','Esa hora no existe o está repetida por el cambio de hora de Chile. Selecciona otra.');
 return m[0].toISOString();
}
export function createState({demo=false}={}){
 const state={agenda:A.newAgenda(),academy:C.createAcademyState(),requests:[],purchases:[],access:[],rate:[]};
 if(demo){
  A.putService(state.agenda,{id:'microblading-demo',name:'Microblading · caso ficticio',priceCLP:140000,depositPercent:30,durationMinutes:120});
  A.configureAgenda(state.agenda,{transfer:{name:'Titular de demostración',bank:'Ejemplo (NO TRANSFERIR)',accountType:'Cuenta ficticia',account:'SOLO-DEMO'}});
  C.saveCourse(state.academy,C.demoCourse);
 }
 return state;
}
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{
 'content-type':'application/json; charset=utf-8','cache-control':'private, no-store, max-age=0','x-content-type-options':'nosniff','x-robots-tag':'noindex, nofollow','referrer-policy':'no-referrer'
}});
async function payload(req){
 check((req.headers.get('content-type')||'').split(';')[0].trim()==='application/json',415,'json_required','Envía JSON.');
 check(!(Number(req.headers.get('content-length'))>MAX_BODY),413,'too_large','Archivo demasiado grande.');
 check(req.body,400,'missing_body','Faltan datos.');
 const read=req.body.getReader(), chunks=[];let length=0;
 for(;;){const {value,done}=await read.read();if(done)break;length+=value.byteLength;if(length>MAX_BODY){await read.cancel();throw new Fault(413,'too_large','Archivo demasiado grande.');}chunks.push(value);}
 try{
  const out=new Uint8Array(length);let offset=0;for(const x of chunks){out.set(x,offset);offset+=x.length;}
  const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(out));
  check(data&&typeof data==='object'&&!Array.isArray(data),400,'bad_json','El JSON debe ser un objeto.');return data;
 }catch(e){if(e instanceof Fault)throw e;throw new Fault(400,'bad_json','JSON no válido.');}
}
const paymentLink=(origin,kind,token)=>origin+'/estudio/#'+kind+'='+token;
function accessDeadline(t,now){return t.expiresAt>now;}
function requireAccess(state,hash,now){
 const a=hash&&state.access.find(x=>x.hash===hash&&accessDeadline(x,now)&&!x.revokedAt);
 check(a,401,'student_auth','El acceso del alumno no está activo.');return a;
}
function examBlocked(state,p){
 const e=state.academy.enrollments.find(x=>x.studentId===p.studentId&&x.courseId===p.courseId),f=e?.final;
 return !!f&&f.history.filter(x=>x.cycle===f.cycle&&!x.passed).length>=3&&!f.history.some(x=>x.passed);
}
function publicPurchase(state,token,now){
 const p=state.purchases.find(x=>x.token===token);if(!p)return null;
 const status=p.status==='pending'&&p.expiresAt<=now?'expired':p.status;
 return {status,courseTitle:p.courseTitle,amountCLP:p.amountCLP,expiresAt:p.expiresAt,transfer:status==='pending'?p.transferSnapshot:null};
}
function withLinks(s,b,origin,now){
 const pin=b.token?paymentLink(origin,'abono',b.token):null;
 let whatsappUrl=null;
 if(pin&&b.reminderConsent&&b.consentAt&&(b.status==='pending'||b.status==='confirmed')){
  const label=b.status==='pending'?'Tu hora aún no está confirmada. Revisa el abono en ':'Tu hora está confirmada. Revisa el detalle en ';
  try{whatsappUrl=makeManualWhatsAppLink({phone:b.phone,consent:{phone:b.phone,channel:'whatsapp',purpose:'booking',granted:true,createdAt:b.consentAt},message:'Hola, somos Jacqueline Barraza. '+label+pin,now});}catch{}
 }
 return {...b,paymentUrl:pin,whatsappUrl};
}
function enforceCapacity(list,n){check(list.length<n,503,'capacity','La capacidad de esta instalación está completa.');}
function requireRecentQuota(state,ip,now){
 const key=ip||'unavailable';const bucket=Math.floor(now/(10*MIN));
 state.rate=state.rate.filter(x=>x.bucket===bucket);
 let r=state.rate.find(x=>x.key===key);
 check(state.rate.length<1500||r,429,'rate_limit','Intenta más tarde.');
 if(!r){r={key,bucket,n:0};state.rate.push(r);}
 check(r.n<8,429,'rate_limit','Demasiadas solicitudes. Intenta más tarde.');
 r.n++;
}
const known=new Set([
 'GET /admin','GET /admin/course','POST /admin/booking','POST /admin/confirm','POST /admin/cancel','POST /admin/service',
 'POST /admin/settings','POST /admin/transfer','POST /admin/accept-request','POST /admin/course','POST /admin/confirm-course',
 'POST /admin/revoke-certificate','POST /admin/reissue-access','POST /admin/close-request','POST /admin/reset-exam',
 'GET /services','GET /catalog','GET /abono','GET /pago-curso','GET /verify','POST /solicitud','POST /purchase',
 'GET /learner','POST /learner/lesson','POST /learner/quiz','POST /learner/certificate','POST /learner/exam-start',
]);
function route(req){
 const path=new URL(req.url).pathname;
 const prefix='/api/estudio';
 if(!path.startsWith(prefix+'/'))return '';
 const s=path.slice(prefix.length);return /^\/admin\/course\/[a-z0-9_-]{1,64}$/i.test(s)?'/admin/course':s;
}

export async function handleStudio(req, transact, {origin,isAdmin=false,demo=false,allowPublic=false,ip='',now=Date.now()}={}){
 try{
  const pathname=route(req), method=req.method, name=method+' '+pathname;
  check(known.has(name),404,'not_found','Esta opción no está disponible.');
  const admin=pathname==='/admin'||pathname.startsWith('/admin/');
  if(admin)check(isAdmin,401,'admin_auth','Inicia sesión para administrar el estudio.');
  else check(allowPublic,503,'not_live','El estudio en línea aún no está habilitado.');
  if(method==='POST'){
   check(req.headers.get('origin')===origin,403,'wrong_origin','Solicitud no permitida.');
   check(req.headers.get('sec-fetch-site')!=='cross-site',403,'wrong_origin','Solicitud no permitida.');
  }
  const body=method==='POST'?await payload(req):{};
  const bearer=req.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  const hash=pathname.startsWith('/learner')&&bearer?await digest(bearer):null;
  const rawToken=req.headers.get('x-booking-token');
  const pub=tokenOK(rawToken)?rawToken:null;
  const generated=tok(), generatedHash=['POST /admin/confirm-course','POST /admin/reissue-access'].includes(name)||(demo&&name==='POST /purchase')?await digest(generated):null;
  const out=await transact(s=>{
   const t=s.agenda.settings.transfer;
   function createAppointment(input){
    const svc=s.agenda.services.find(x=>x.id===input.serviceId&&x.active);
    check(svc,400,'unknown_service','Selecciona un servicio activo.');
    check(t||svc.depositPercent===0,409,'transfer_missing','Configura datos de transferencia antes de generar un abono.');
    enforceCapacity(s.agenda.bookings,1700);
    const b=A.createBooking(s.agenda,{...input,id:uid('hora'),token:generated,startAt:localToISO(input.localStart),reminderConsent:input.whatsappConsent===true},now);
    const ref=s.agenda.bookings.find(x=>x.id===b.id);
    ref.city=city(input.city);
    ref.transferSnapshot=t?structuredClone(t):null;
    ref.consentAt=b.reminderConsent?now:null;
    ref.consentSource=b.reminderConsent?(input.consentSource==='solicitud'?'solicitud':'registrado-por-administradora'):null;
    return withLinks(s,{...b,city:ref.city,consentAt:ref.consentAt},origin,now);
   }
   switch(name){
    case 'GET /services': return {services:s.agenda.services.filter(x=>x.active),demo};
    case 'GET /catalog': return {courses:C.catalog(s.academy).filter(x=>demo||!x.demo),demo};
    case 'GET /abono': {
     const booking=A.getPublicBooking(s.agenda,pub,now);
     check(booking,404,'not_found','El enlace de abono no está disponible.');
     if(booking.status==='pending')booking.transfer=s.agenda.bookings.find(x=>x.token===pub)?.transferSnapshot??null;
     return {booking,demo};
    }
    case 'GET /pago-curso': {
     const purchase=pub&&publicPurchase(s,pub,now);
     check(purchase,404,'not_found','El enlace de abono no está disponible.');return {purchase,demo};
    }
    case 'GET /verify':{
     const certificate=C.verifySerial(s.academy,req.headers.get('x-certificate-serial'),{allowDemo:demo});
     check(certificate,404,'not_found','No encontramos un diploma con ese número de serie.');
     return {certificate,demo};
    }
    case 'POST /solicitud': {
     requireRecentQuota(s,ip,now);enforceCapacity(s.requests,1500);
     const svc=s.agenda.services.find(x=>x.id===body.serviceId&&x.active);
     check(svc,400,'unknown_service','Selecciona un servicio activo.');
     if(body.localStart)check(Date.parse(localToISO(body.localStart))>now,400,'past_time','Elige una hora futura.');
     const request={id:uid('sol'),status:'received',serviceId:svc.id,serviceName:svc.name,name:text(body.name,120,true),
      phone:A.normalizePhone(body.phone),email:email(body.email),instagram:insta(body.instagram),
      city:city(body.city),localStart:text(body.localStart,16),createdAt:now,whatsappConsent:body.whatsappConsent===true};
     s.requests.push(request);return {request:{id:request.id,status:request.status},demo};
    }
    case 'POST /purchase': {
     requireRecentQuota(s,ip,now);enforceCapacity(s.purchases,1100);
     const course=C.catalog(s.academy).find(x=>x.id===body.courseId&&(demo||!x.demo));
     check(course,404,'course_unavailable','El curso no está disponible.');
     if(demo&&course.demo&&course.priceCLP===0){
      const name=text(body.name,120,true),contact=email(body.email);
      check(contact,400,'required','Completa tu correo ficticio.');
      const studentId=uid('alumno'),purchaseId=uid('demo');
      C.enroll(s.academy,{studentId,courseId:course.id,displayName:name});
      s.access=s.access.filter(x=>x.expiresAt>now);
      s.access.push({hash:generatedHash,studentId,courseId:course.id,purchaseId,expiresAt:now+DAY});
      s.purchases.push({id:purchaseId,studentId,courseId:course.id,courseTitle:course.title,name,email:contact,amountCLP:0,
       status:'confirmed',token:generated,expiresAt:now+DAY,createdAt:now,confirmedAt:now});
      return {purchase:{status:'confirmed',courseTitle:course.title,amountCLP:0},studentUrl:paymentLink(origin,'alumno',generated),demo};
     }
     check(t&&Number.isSafeInteger(course.priceCLP)&&course.priceCLP>0,409,'payment_unavailable','El curso aún no recibe pagos en línea.');
     const p={id:uid('venta'),status:'pending',token:generated,courseId:course.id,courseTitle:course.title,
      name:text(body.name,120,true),email:email(body.email),amountCLP:course.priceCLP,transferSnapshot:structuredClone(t),expiresAt:now+2*DAY,createdAt:now};
     check(p.email,400,'required','Completa tu correo.');
     s.purchases.push(p);return {purchase:publicPurchase(s,p.token,now),paymentUrl:paymentLink(origin,'pago-curso',p.token),demo};
    }
    case 'GET /admin': return {
     services:s.agenda.services,bookings:A.listBookings(s.agenda,now).map(b=>withLinks(s,b,origin,now)),
     transfer:t,settings:{holdMinutes:s.agenda.settings.holdMinutes,reminderOffsets:s.agenda.settings.reminderOffsets},
     requests:s.requests,purchases:s.purchases.map(({token,transferSnapshot,...p})=>({...p,examBlocked:examBlocked(s,p),paymentUrl:paymentLink(origin,'pago-curso',token),status:p.status==='pending'&&p.expiresAt<=now?'expired':p.status})),
     courses:s.academy.courses.map(({id,title,description,published,priceCLP,version})=>({id,title,description,published,priceCLP,version})),
     reminders:A.dueReminders(s.agenda,now).map(({id,bookingId,dueAt})=>({id,bookingId,dueAt})),
     remindersEnabled:false,demo,
    };
    case 'GET /admin/course':{
     const id=new URL(req.url).pathname.split('/').at(-1);const course=s.academy.courses.find(x=>x.id===id);
     check(course,404,'not_found','Curso no encontrado.');return {course};
    }
    case 'POST /admin/service': {
     if(!s.agenda.services.some(x=>x.id===body.id))enforceCapacity(s.agenda.services,100);
     return {service:A.putService(s.agenda,body)};
    }
    case 'POST /admin/transfer':return {settings:A.configureAgenda(s.agenda,{transfer:body})};
    case 'POST /admin/settings':return {settings:A.configureAgenda(s.agenda,{holdMinutes:body.holdMinutes,reminderOffsets:body.reminderOffsets})};
    case 'POST /admin/booking':{
     const booking=createAppointment(body);return {booking,paymentUrl:booking.paymentUrl,demo};
    }
    case 'POST /admin/confirm': {
     const booking=withLinks(s,A.confirmDeposit(s.agenda,{id:body.id,receivedCLP:body.receivedCLP,reference:body.reference},now),origin,now);
     return {booking};
    }
    case 'POST /admin/cancel':return {booking:A.cancelBooking(s.agenda,body.id,now)};
    case 'POST /admin/close-request': {
     const r=s.requests.find(x=>x.id===body.id&&x.status==='received');
     check(r,404,'not_found','La solicitud no está pendiente.');r.status='closed';return {request:r};
    }
    case 'POST /admin/accept-request': {
     const r=s.requests.find(x=>x.id===body.id&&x.status==='received');
     check(r,404,'not_found','La solicitud no está pendiente.');
     const booking=createAppointment({...r,localStart:body.localStart||r.localStart,consentSource:'solicitud'});
     r.status='converted';r.bookingId=booking.id;return {booking,paymentUrl:booking.paymentUrl};
    }
    case 'POST /admin/course':{
     if(!s.academy.courses.some(x=>x.id===body.id))enforceCapacity(s.academy.courses,50);
     return {course:C.saveCourse(s.academy,{...body,demo:demo===true})};
    }
    case 'POST /admin/confirm-course':case 'POST /admin/reissue-access': {
     const p=s.purchases.find(x=>x.id===body.id);
     check(p,404,'not_found','Compra no encontrada.');
     if(name==='POST /admin/confirm-course'){
      check(p.status==='pending'&&p.expiresAt>now,409,'purchase_not_pending','La compra no está pendiente o venció.');
      check(Number.isSafeInteger(body.receivedCLP)&&body.receivedCLP===p.amountCLP,400,'wrong_amount','Confirma el monto completo y exacto que verificaste en el banco.');
      p.studentId=uid('alumno');
      C.enroll(s.academy,{studentId:p.studentId,courseId:p.courseId,displayName:p.name});
      p.status='confirmed';p.confirmedAt=now;
     }else check(p.status==='confirmed',409,'not_paid','El curso todavía no está pagado.');
     s.access=s.access.filter(x=>x.purchaseId!==p.id&&x.expiresAt>now);
     s.access.push({hash:generatedHash,studentId:p.studentId,courseId:p.courseId,purchaseId:p.id,expiresAt:now+365*DAY});
     return {studentUrl:paymentLink(origin,'alumno',generated),accessExpiresAt:now+365*DAY,demo};
    }
    case 'POST /admin/revoke-certificate': case 'POST /admin/reset-exam': {
     const p=s.purchases.find(x=>x.id===body.id&&x.status==='confirmed');
     check(p,404,'not_found','Matrícula no encontrada.');
     return name.endsWith('/reset-exam')?{exam:C.resetFinal(s.academy,p)}:{certificate:C.revokeCertificate(s.academy,p)};
    }
    default:{
     const access=requireAccess(s,hash,now), {studentId,courseId}=access, who={studentId,courseId};
     let result=null, attempt=null;
     if(name==='POST /learner/exam-start')attempt=C.beginFinal(s.academy,who);
     if(name==='POST /learner/lesson')C.completeLesson(s.academy,{...who,lessonId:body.lessonId});
     if(name==='POST /learner/quiz'){
      access.quizAttempts=(access.quizAttempts??[]).filter(x=>x.time>now-30*MIN);
      check(access.quizAttempts.filter(x=>x.id===body.quizId).length<5,429,'quiz_cooldown','Hiciste cinco intentos. Espera 30 minutos para volver a rendir.');
      result=C.submitQuiz(s.academy,{...who,quizId:body.quizId,answers:body.answers,attemptId:body.attemptId});
      if(!result.passed)access.quizAttempts.push({id:body.quizId,time:now});
      else if(C.learnerView(s.academy,who).completed&&!C.certificateView(s.academy,who))C.issueCertificate(s.academy,who,{now,randomToken:tok});
     }
     if(name==='POST /learner/certificate')C.issueCertificate(s.academy,who,{now,randomToken:tok});
     return {course:C.learnerView(s.academy,who),result,attempt,demo};
    }
   }
  },{readOnly:method==='GET'});
  return json(out);
 }catch(e){
  if(e instanceof Fault||e instanceof A.AgendaError||e instanceof C.AcademyError){
   const status=e.status??(e.code==='booking_conflict'||e.code==='booking_unavailable'?409:400);
   return json({error:e.message,code:e.code},status);
  }
  return json({error:'El sistema no pudo completar la operación. No vuelvas a confirmar un abono sin revisar el estado.',code:'unavailable'},503);
 }
}
