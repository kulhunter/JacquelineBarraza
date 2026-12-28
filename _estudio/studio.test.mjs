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

test('acceptance: paid 20-chapter curriculum, three final attempts, private diploma and public verification',async()=>{
 const {call,state}=harness(false);
 const priceCLP=49000, id='curso-aceptacion';
 const person={name:'Alumna ficticia para control de calidad',email:'qa@example.test',courseId:id};
 const modules=Array.from({length:20},(_,i)=>({
  id:'mod-'+i,title:'Capítulo '+(i+1),
  lessons:[{id:'video-'+i,title:'Video '+(i+1),body:'Ficha de demostración.',mediaUrl:'https://media.example.invalid/'+i+'.mp4'}],
  quiz:{id:'quiz-'+i,title:'Control '+(i+1),passPercent:100,questions:[{id:'q',prompt:'Elige la opción uno',options:['Uno','Dos'],correctIndex:0}]}
 }));
 const finalExam={id:'examen-20',title:'Examen final',passPercent:80,questionCount:4,questions:Array.from({length:12},(_,i)=>({
  id:'final-'+i,prompt:'Pregunta '+(i+1),options:['Uno','Dos'],correctIndex:0
 }))};
 const saved=await call('/admin/course',{admin:true,data:{id,title:'Fixture QA: veinte capítulos',description:'Curso ficticio para verificar la operación.',published:true,priceCLP,modules,finalExam}}); assert.equal(saved.status,200,JSON.stringify(saved.data));
 assert.equal((await call('/purchase',{data:person})).status,409,'no checkout before configuring transfer');
 assert.equal((await call('/admin/transfer',{admin:true,data:transfer})).status,200);
 const order=await call('/purchase',{data:person});
 assert.equal(order.status,200);
 assert.equal(order.data.studentUrl,undefined);
 const payment=linkToken(order.data.paymentUrl);
 const bank=await call('/pago-curso',{token:payment});
 assert.equal(bank.status,200);
 assert.ok(!JSON.stringify(bank.data).includes(person.email));
 const orderId=state().purchases[0].id;
 assert.equal((await call('/admin/confirm-course',{admin:true,data:{id:orderId,receivedCLP:priceCLP-1}})).status,400);
 assert.equal((await call('/admin/confirm-course',{data:{id:orderId,receivedCLP:priceCLP}})).status,401);
 const access=await call('/admin/confirm-course',{admin:true,data:{id:orderId,receivedCLP:priceCLP}});
 assert.equal(access.status,200);
 const bearer=linkToken(access.data.studentUrl);
 const step=(path,data)=>call('/learner'+path,{bearer,data});
 const read=()=>step('');
 const current=await read();
 assert.equal(current.data.course.modules.length,20);
 assert.equal(current.data.course.modules[19].lessons[0].mediaUrl,undefined);
 assert.notEqual((await step('/quiz',{quizId:'quiz-0',answers:{q:0}})).status,200);
 for(let i=0;i<20;i++){
  assert.notEqual((await step('/exam-start',{})).status,200,'final locked until all twenty pass');
  assert.equal((await step('/lesson',{lessonId:'video-'+i})).status,200);
  const result=await step('/quiz',{quizId:'quiz-'+i,answers:{q:0}});
  assert.equal(result.data.result.passed,true);
 }
 const draws=new Set();
 for(let i=0;i<3;i++){
  const {data:{attempt}}=await step('/exam-start',{});
  assert.equal(attempt.questions.length,4);
  assert.ok(!JSON.stringify(attempt).includes('correctIndex'));
  draws.add(attempt.questions.map(q=>q.id).sort().join(','));
  const response=await step('/quiz',{quizId:finalExam.id,attemptId:attempt.attemptId,answers:Object.fromEntries(attempt.questions.map(q=>[q.id,1]))});
  assert.equal(response.data.result.passed,false);
  assert.equal(response.data.course.certificate,null);
 }
 assert.equal(draws.size,3);
 assert.notEqual((await step('/exam-start',{})).status,200);
 assert.equal((await call('/admin/reset-exam',{admin:true,data:{id:orderId}})).status,200);
 const {data:{attempt}}=await step('/exam-start',{});
 const pass=await step('/quiz',{quizId:finalExam.id,attemptId:attempt.attemptId,answers:Object.fromEntries(attempt.questions.map(q=>[q.id,0]))});
 assert.equal(pass.data.result.passed,true);
 const diploma=pass.data.course.certificate;
 assert.equal(diploma.displayName,person.name);
 assert.equal((await call('/learner',{bearer:payment})).status,401);
 const verify=await call('/verify',{certificate:diploma.serial});
 assert.equal(verify.status,200);
 assert.equal(verify.data.demo,false);
 assert.deepEqual(Object.keys(verify.data.certificate).sort(),['courseTitle','issuedAt','status']);
 assert.equal(verify.data.certificate.status,'valid');
 assert.ok(!JSON.stringify(verify.data).includes(person.name));
 assert.equal((await call('/admin/revoke-certificate',{admin:true,data:{id:orderId}})).status,200);
 assert.equal((await call('/verify',{certificate:diploma.serial})).data.certificate.status,'revoked');
});
