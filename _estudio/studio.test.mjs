import assert from 'node:assert/strict';
import test from 'node:test';
import {createState,handleStudio,localToISO} from './studio.mjs';

const origin='https://estudio.example';
const now=Date.parse('2027-01-04T18:00Z');
const service={id:'consulta',name:'Consulta',priceCLP:150001,depositPercent:25,durationMinutes:90};
const transfer={holder:'Titular de demostración',bank:'Prueba, NO TRANSFERIR',accountType:'Ficticia',account:'DEMO'};
function harness(demo=true){
 let state=createState({demo}),next=Promise.resolve();
 const transact=(fn,{readOnly=false}={})=>{
  const run=next.then(()=>{const copy=structuredClone(state), result=fn(copy);if(!readOnly)state=copy;return result;});
  next=run.catch(()=>{});return run;
 };
 async function call(path,{admin=false,data,bearer,token,certificate,allowPublic=true,site=origin,t=now}={}){
  const headers={};
  if(data!==undefined){headers['Content-Type']='application/json';headers.Origin=site;}
  if(bearer)headers.Authorization='Bearer '+bearer;
  if(token)headers['X-Booking-Token']=token;
  if(certificate)headers['X-Certificate-Serial']=certificate;
  const response=await handleStudio(new Request(origin+'/api/estudio'+path,{method:data!==undefined?'POST':'GET',headers,body:data!==undefined?JSON.stringify(data):undefined}),transact,{origin,isAdmin:admin,allowPublic,demo,now:t});
  return {status:response.status,data:await response.json(),cache:response.headers.get('cache-control')};
 }
 return {call,state:()=>structuredClone(state)};
}
const linkToken=url=>new URL(url).hash.split('=')[1];
test('no public production seed, no cross-origin mutation, no admin without verification',async()=>{
 const {call}=harness(false);
 assert.equal((await call('/admin')).status,401);
 assert.equal((await call('/catalog',{allowPublic:false})).status,503);
 assert.deepEqual((await call('/catalog')).data.courses,[]);
 const deny=await call('/admin/transfer',{admin:true,site:'https://otro.example',data:transfer});
 assert.equal(deny.status,403);
 assert.equal((await call('/admin',{admin:true})).data.transfer,null);
});
test('one reservation wins, verify exact manual decision, public link omits PII and immutable bank snapshot',async()=>{
 const {call}=harness(false);
 assert.equal((await call('/admin/service',{admin:true,data:service})).status,200);
 assert.equal((await call('/admin/transfer',{admin:true,data:transfer})).status,200);
 const input={serviceId:'consulta',name:"Ana O'Neil",email:'ana@example.test',phone:'+56911111111',localStart:'2027-01-05T14:00',city:'antofagasta'};
 const pair=await Promise.all([call('/admin/booking',{admin:true,data:input}),call('/admin/booking',{admin:true,data:input})]);
 assert.deepEqual(pair.map(x=>x.status).sort(),[200,409]);
 const {booking,paymentUrl}=pair.find(x=>x.status===200).data;
 assert.equal(booking.depositCLP,37501);
 assert.equal(booking.whatsappUrl,null);
 assert.equal(booking.city,'antofagasta');
 const token=linkToken(paymentUrl);
 const publicOffer=await call('/abono',{token});
 assert.match(publicOffer.cache,/no-store/);
 assert.equal(publicOffer.data.booking.status,'pending');
 assert.equal(publicOffer.data.booking.transfer.account,'DEMO');
 assert.ok(!JSON.stringify(publicOffer.data).includes('example.test'));
 assert.equal((await call('/admin/transfer',{admin:true,data:{...transfer,account:'NEWDEMO'}})).status,200);
 assert.equal((await call('/abono',{token})).data.booking.transfer.account,'DEMO');
 assert.equal((await call('/admin/confirm',{data:{id:booking.id,receivedCLP:37501}})).status,401);
 assert.equal((await call('/admin/confirm',{admin:true,data:{id:booking.id,receivedCLP:37500}})).status,400);
 assert.equal((await call('/admin/confirm',{admin:true,data:{id:booking.id,receivedCLP:37501}})).status,200);
 assert.deepEqual((await call('/abono',{token})).data.booking.transfer,null);
 assert.equal((await call('/abono',{token:'a'.repeat(64)})).status,404);
});
test('inquiry is not a hold; verified admin converts and consent only enables manual link',async()=>{
 const {call}=harness();
 const inquiry=await call('/solicitud',{data:{serviceId:'microblading-demo',name:'Cliente de prueba',phone:'911111111',city:'santiago',localStart:'2027-01-06T14:00',whatsappConsent:true}});
 assert.equal(inquiry.status,200);
 assert.deepEqual(Object.keys(inquiry.data.request).sort(),['id','status']);
 assert.equal((await call('/admin',{admin:true})).data.bookings.length,0);
 const create=await call('/admin/accept-request',{admin:true,data:{id:inquiry.data.request.id}});
 assert.equal(create.status,200);
 assert.match(create.data.booking.whatsappUrl,/^https:\/\/wa\.me\//);
 assert.equal((await call('/admin/accept-request',{admin:true,data:{id:inquiry.data.request.id}})).status,404);
});
test('learner auth, quiz gate, serial verification is minimal, revocation remains visible',async()=>{
 const {call,state}=harness();
 const p=await call('/purchase',{data:{courseId:'demo-consulta',name:'Estudiante ficticia',email:'estudiante@example.test'}});
 assert.equal(p.status,200);
 const bearer=linkToken(p.data.studentUrl);
 assert.equal((await call('/learner',{bearer:'b'.repeat(64)})).status,401);
 assert.equal((await call('/admin',{bearer})).status,401);
 let q=await call('/learner',{bearer});
 assert.ok(!JSON.stringify(q.data).includes('correctIndex'));
 assert.equal((await call('/learner/certificate',{bearer,data:{visibility:'public'}})).status,409);
 assert.equal((await call('/learner/quiz',{bearer,data:{quizId:'examen-demo',answers:{f1:0,f2:0}}})).status,409);
 await call('/learner/lesson',{bearer,data:{lessonId:'consulta-objetivos'}});
 for(let i=0;i<5;i++){
  const z=await call('/learner/quiz',{bearer,data:{quizId:'quiz-consulta',answers:{q1:1}}});
  assert.equal(z.data.result.passed,false);
 }
 assert.equal((await call('/learner/quiz',{bearer,data:{quizId:'quiz-consulta',answers:{q1:0}}})).status,429);
 const t=now+31*60000, step=(p,data)=>call('/learner/'+p,{bearer,data,t});
 assert.equal((await step('quiz',{quizId:'quiz-consulta',answers:{q1:0}})).data.result.passed,true);
 assert.equal((await step('lesson',{lessonId:'privacidad-fotos'})).status,200);
 assert.equal((await step('quiz',{quizId:'quiz-privacidad',answers:{q2:1}})).data.result.passed,true);
 const attempt=(await step('exam-start',{})).data.attempt;
 assert.ok(attempt.attemptId);
 const answerKey={f1:0,f2:0,f3:1};
 const answers=Object.fromEntries(attempt.questions.map(q=>[q.id,answerKey[q.id]]));
 const passed=await step('quiz',{quizId:'examen-demo',answers,attemptId:attempt.attemptId});
 assert.equal(passed.data.result.passed,true);
 const diploma=passed.data.course.certificate;
 assert.match(diploma.serial,/^JB(?:-[A-F0-9]{4}){5}$/);
 const publicCert=(await call('/verify',{certificate:diploma.serial,t})).data.certificate;
 assert.deepEqual(Object.keys(publicCert).sort(),['courseTitle','issuedAt','status']);
 assert.equal(publicCert.status,'valid');
 const revoke=await call('/admin/revoke-certificate',{admin:true,data:{id:state().purchases[0].id},t});
 assert.equal(revoke.status,200);
 assert.equal((await call('/verify',{certificate:diploma.serial,t})).data.certificate.status,'revoked');
 assert.equal((await call('/verify',{certificate:'JB-0000-0000-0000-0000-0000',t})).status,404);
});
test('Chilean civil time validated without browser offset assumptions',()=>{
 assert.equal(localToISO('2027-01-05T14:00'),'2027-01-05T17:00:00.000Z');
 assert.equal(localToISO('2027-07-05T14:00'),'2027-07-05T18:00:00.000Z');
 assert.throws(()=>localToISO('2027-02-30T13:00'));
 assert.throws(()=>localToISO('2027-01-05T14:00-03:00'));
});
