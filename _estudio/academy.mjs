/** Academy domain. Keep this file, its state, and answer keys server-side. */
const idPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/;
const FINAL_LIMIT=3;
export class AcademyError extends Error {
  constructor(code,message,status=400){super(message);this.name='AcademyError';this.code=code;this.status=status;}
}
function insist(ok,code,message,status){if(!ok)throw new AcademyError(code,message,status);}
const copy = x=>structuredClone(x);
function id(x){insist(typeof x==='string'&&idPattern.test(x),'invalid_id','Identificador inválido.');return x;}
function text(x,max=200){
  insist(typeof x==='string'&&x.trim()&&x.trim().length<=max,'invalid_text','Completa el texto sin superar el límite.');
  return x.trim();
}
function list(xs,max){
  insist(Array.isArray(xs)&&xs.length>0&&xs.length<=max,'invalid_structure','El curso debe incluir una cantidad válida de elementos.');
  return xs;
}
function unique(xs){
  insist(new Set(xs).size===xs.length,'duplicate_id','El curso contiene identificadores repetidos.');
}
function normalizeQuiz(q){
  insist(q&&typeof q==='object','invalid_quiz','Completa la evaluación.');
  insist(Number.isInteger(q.passPercent)&&q.passPercent>=1&&q.passPercent<=100,'invalid_threshold','El porcentaje de aprobación debe ser de 1 a 100.');
  const questions=list(q.questions,40).map(o=>{
    insist(o&&typeof o==='object','invalid_question','Completa las preguntas.');
    const options=list(o.options,8).map(x=>text(x,350));
    insist(options.length>=2&&new Set(options).size===options.length&&Number.isInteger(o.correctIndex)&&o.correctIndex>=0&&o.correctIndex<options.length,'invalid_options','Cada pregunta necesita alternativas distintas y una correcta.');
    return {id:id(o.id),prompt:text(o.prompt,600),options,correctIndex:o.correctIndex};
  });
  unique(questions.map(x=>x.id));
  return {id:id(q.id),title:text(q.title),passPercent:q.passPercent,questions};
}
function normalizeCourse(course){
  insist(course&&typeof course==='object','invalid_course','Completa los datos del curso.');
  const priceCLP=course.priceCLP??0;
  insist(Number.isSafeInteger(priceCLP)&&priceCLP>=0&&priceCLP<=100000000,'invalid_price','Usa un valor entero en pesos chilenos.');
  const modules=list(course.modules,20).map(m=>{
    insist(m&&typeof m==='object','invalid_module','Completa los módulos.');
    return {id:id(m.id),title:text(m.title),lessons:list(m.lessons,25).map(l=>{
      insist(l&&typeof l==='object','invalid_lesson','Completa las lecciones.');
      const lesson={id:id(l.id),title:text(l.title),body:text(l.body,12000)};
      if(l.mediaUrl!==undefined&&l.mediaUrl!==''){
        let url;try{url=new URL(l.mediaUrl)}catch{}
        insist(url?.protocol==='https:'&&!url.username&&!url.password,'invalid_media','Usa un enlace HTTPS para el material.');
        lesson.mediaUrl=url.href;
      }
      return lesson;
    }),quiz:normalizeQuiz(m.quiz)};
  });
  const finalExam=normalizeQuiz(course.finalExam);
  finalExam.questionCount=course.finalExam.questionCount??(finalExam.questions.length-1);
  insist(Number.isSafeInteger(finalExam.questionCount)&&finalExam.questionCount>=2&&finalExam.questionCount<finalExam.questions.length,
    'invalid_final_bank','El examen debe mostrar al menos dos preguntas y tener al menos una adicional en el banco.');
  if(course.published===true&&course.demo!==true){
    insist(modules.length===20&&modules.every(m=>m.lessons.length===1&&m.lessons[0].mediaUrl),
      'publish_structure','Para publicar, agrega 20 capítulos, cada uno con un video HTTPS y su evaluación.');
  }
  unique([...modules.map(m=>m.id),...modules.flatMap(m=>[m.quiz.id,...m.lessons.map(l=>l.id)]),finalExam.id]);
  const out={id:id(course.id),title:text(course.title),description:text(course.description,2400),published:course.published===true,priceCLP,modules,finalExam};
  if(course.demo===true)out.demo=true;
  return out;
}
export function createAcademyState(){return {courses:[],revisions:[],enrollments:[],certificates:[]};}
/** Trusted administrator only. Keep the returned normalized course private. */
export function saveCourse(db,course){
  const normalized=normalizeCourse(course);
  const idx=db.courses.findIndex(c=>c.id===normalized.id);
  const saved={...normalized,version:(db.courses[idx]?.version??0)+1};
  if(idx<0)db.courses.push(saved);else db.courses[idx]=saved;
  return copy(saved);
}
export function catalog(db){
  return db.courses.filter(c=>c.published).map(c=>({
    id:c.id,title:c.title,description:c.description,priceCLP:c.priceCLP,
    moduleCount:c.modules.length,lessonCount:c.modules.reduce((n,m)=>n+m.lessons.length,0),demo:c.demo===true
  }));
}
function findEnrollment(db,{studentId,courseId}){
  id(studentId);id(courseId);
  const e=db.enrollments.find(v=>v.studentId===studentId&&v.courseId===courseId);
  insist(e,'not_enrolled','No hay acceso a este curso.',404);
  return e;
}
/** Enrollment is a privileged operation; never expose it as proof of payment. */
export function enroll(db,{studentId,courseId,displayName}){
  id(studentId);id(courseId);
  const previous=db.enrollments.find(e=>e.studentId===studentId&&e.courseId===courseId);
  if(previous)return learnerView(db,{studentId,courseId});
  const course=db.courses.find(c=>c.id===courseId&&c.published);
  insist(course,'course_unavailable','El curso no está disponible.',404);
  const studentName=text(displayName,140);
  const revisions=db.revisions??(db.revisions=[]);
  if(!revisions.some(r=>r.id===course.id&&r.version===course.version))revisions.push(copy(course));
  db.enrollments.push({studentId,courseId,displayName:studentName,courseVersion:course.version,lessons:[],attempts:[],final:emptyFinal()});
  return learnerView(db,{studentId,courseId});
}
const passed=(e,q)=>e.attempts.some(a=>a.quizId===q.id&&a.passed);
const moduleReady=(e,course,i)=>course.modules.slice(0,i).every(m=>passed(e,m.quiz));
const allLessons=(e,m)=>m.lessons.every(l=>e.lessons.includes(l.id));
const finalReady=(e,course)=>course.modules.every(m=>passed(e,m.quiz));
function courseOf(db,e){
  const course=e.course??db.revisions?.find(r=>r.id===e.courseId&&r.version===e.courseVersion);
  insist(course,'course_unavailable','No se encontró la versión de este curso.',404);
  return course;
}
function quizView(e,q,locked){
  return {
    id:q.id,title:q.title,passPercent:q.passPercent,locked,passed:passed(e,q),
    attempts:e.attempts.filter(a=>a.quizId===q.id).length,
    questions:locked?[]:q.questions.map(({id,prompt,options})=>({id,prompt,options:[...options]}))
  };
}
const publicQuestion=({id,prompt,options})=>({id,prompt,options:[...options]});
const emptyFinal=()=>({cycle:1,active:null,history:[]});
function finalView(e,course){
  const q=course.finalExam,f=e.final??emptyFinal();
  const complete=passed(e,q);
  const used=f.history.filter(a=>a.cycle===f.cycle).length;
  const locked=!finalReady(e,course),blocked=!complete&&used>=FINAL_LIMIT;
  const a=f.active;
  return {
    id:q.id,title:q.title,passPercent:q.passPercent,locked,blocked,passed:complete,
    questionCount:q.questionCount,cycle:f.cycle,attempts:used,attemptsUsed:used,
    attemptsRemaining:complete?0:Math.max(0,FINAL_LIMIT-used),attemptId:a?.id??null,
    questions:!locked&&a?a.questionIds.map(id=>publicQuestion(q.questions.find(o=>o.id===id))):[]
  };
}
function uniform(max){
  const high=2**32-(2**32%max),v=new Uint32Array(1);
  do{globalThis.crypto.getRandomValues(v);}while(v[0]>=high);
  return v[0]%max;
}
function shuffle(values){
  const result=[...values];
  for(let i=result.length-1;i>0;i--){const j=uniform(i+1);[result[i],result[j]]=[result[j],result[i]];}
  return result;
}
const sig=xs=>[...xs].sort().join('|');
function orderForAttempt(ids,count,prior,randomOrder){
  function draw(xs){
    const ys=randomOrder([...xs]);
    insist(Array.isArray(ys)&&ys.length===xs.length&&new Set(ys).size===xs.length&&ys.every(x=>xs.includes(x)),
      'invalid_rng','No se pudo preparar el examen.',503);
    return ys;
  }
  const seen=new Set(prior.map(a=>sig(a.questionIds)));
  const random=draw(ids).slice(0,count);
  if(!seen.has(sig(random)))return random;
  for(let i=0;i<12;i++){const next=draw(ids).slice(0,count);if(!seen.has(sig(next)))return next;}
  // Deterministic fallback walks only used sets plus the first unseen set.
  const pos=Array.from({length:count},(_,i)=>i);
  for(let step=0;step<=seen.size;step++){
    const next=pos.map(i=>ids[i]);
    if(!seen.has(sig(next)))return draw(next);
    let k=count-1;
    while(k>=0&&pos[k]===ids.length-count+k)k--;
    if(k<0)break;
    pos[k]++;for(let j=k+1;j<count;j++)pos[j]=pos[j-1]+1;
  }
  // All combinations may have been exhausted after earlier cycles.
  const before=prior.at(-1)?.questionIds??[];
  if(random.every((id,i)=>id===before[i]))[random[0],random[1]]=[random[1],random[0]];
  return random;
}
const randHex=(length=18)=>Array.from(globalThis.crypto.getRandomValues(new Uint8Array(length)),i=>i.toString(16).padStart(2,'0')).join('');
export function beginFinal(db,input,{randomOrder=shuffle}={}){
  const e=findEnrollment(db,input),course=courseOf(db,e),v=finalView(e,course);
  insist(!v.locked,'quiz_locked','Completa las etapas anteriores primero.',409);
  insist(!v.passed,'final_passed','El examen final ya está aprobado.',409);
  insist(!v.blocked,'final_attempt_limit','Usaste tus tres intentos. Pide al estudio que habilite otro ciclo.',429);
  if(v.attemptId)return v;
  const f=e.final??emptyFinal(),q=course.finalExam;
  // Prioritize unused sets in the current cycle rather than excluding earlier-cycle sets unnecessarily.
  const prior=f.history.filter(a=>a.cycle===f.cycle);
  const latest=f.history.at(-1);
  if(latest&&latest.cycle!==f.cycle)prior.push(latest);
  const count=q.questionCount??Math.max(2,q.questions.length-1);
  insist(count>=2&&count<q.questions.length,'invalid_final_bank','Pide al estudio que configure el banco del examen.',409);
  const questionIds=orderForAttempt(q.questions.map(o=>o.id),count,prior,randomOrder);
  f.active={id:randHex(),questionIds};
  e.final=f;
  return finalView(e,course);
}
export function resetFinal(db,input){
  const e=findEnrollment(db,input),course=courseOf(db,e),v=finalView(e,course);
  insist(v.blocked&&!v.passed,'final_reset_unavailable','Solo se puede habilitar otro ciclo después de tres intentos fallidos.',409);
  e.final.cycle++;e.final.active=null;
  return finalView(e,course);
}
export function learnerView(db,input){
  const e=findEnrollment(db,input);
  const course=courseOf(db,e);
  return {
    id:course.id,title:course.title,description:course.description,version:course.version,demo:course.demo===true,
    modules:course.modules.map((m,i)=>{
      const locked=!moduleReady(e,course,i);
      return {id:m.id,title:m.title,locked,passed:passed(e,m.quiz),
        lessons:m.lessons.map((l,j)=>{
          const lessonLocked=locked||m.lessons.slice(0,j).some(prev=>!e.lessons.includes(prev.id));
          return {id:l.id,title:l.title,locked:lessonLocked,completed:e.lessons.includes(l.id),
            ...(!lessonLocked?{body:l.body,...(l.mediaUrl?{mediaUrl:l.mediaUrl}:{})}:{})};
        }),quiz:quizView(e,m.quiz,locked||!allLessons(e,m))};
    }),
    finalExam:finalView(e,course),
    completed:passed(e,course.finalExam)&&finalReady(e,course),
    certificate:certificateView(db,input)
  };
}
export function completeLesson(db,input){
  const e=findEnrollment(db,input),course=courseOf(db,e);id(input.lessonId);
  const i=course.modules.findIndex(m=>m.lessons.some(l=>l.id===input.lessonId));
  insist(i!==-1,'lesson_missing','Lección no encontrada.',404);
  const m=course.modules[i],j=m.lessons.findIndex(l=>l.id===input.lessonId);
  insist(moduleReady(e,course,i)&&m.lessons.slice(0,j).every(l=>e.lessons.includes(l.id)),'lesson_locked','Completa la etapa anterior primero.',409);
  if(!e.lessons.includes(input.lessonId))e.lessons.push(input.lessonId);
  return learnerView(db,input);
}
function grade(questions,answers,threshold){
  insist(answers&&typeof answers==='object'&&!Array.isArray(answers)&&Object.keys(answers).length===questions.length,'invalid_answers','Responde cada pregunta una sola vez.');
  let correct=0;
  for(const o of questions){
    insist(Object.hasOwn(answers,o.id)&&Number.isInteger(answers[o.id])&&answers[o.id]>=0&&answers[o.id]<o.options.length,'invalid_answers','Selecciona una alternativa válida en cada pregunta.');
    if(answers[o.id]===o.correctIndex)correct++;
  }
  return {scorePercent:Math.round(correct*100/questions.length),passed:correct*100>=threshold*questions.length};
}
function finalResult(e,course,result,alreadyPassed){
  const v=finalView(e,course);
  return {...result,alreadyPassed,attemptsRemaining:v.attemptsRemaining,attemptsUsed:v.attemptsUsed,cycle:v.cycle,blocked:v.blocked};
}
/** Produces score/pass only. Never returns answers, even after a pass. */
export function submitQuiz(db,input){
  const e=findEnrollment(db,input),course=courseOf(db,e);id(input.quizId);
  const i=course.modules.findIndex(m=>m.quiz.id===input.quizId);
  const final=input.quizId===course.finalExam.id;
  insist(i>=0||final,'quiz_missing','Evaluación no encontrada.',404);
  const q=final?course.finalExam:course.modules[i].quiz;
  insist(final?finalReady(e,course):(moduleReady(e,course,i)&&allLessons(e,course.modules[i])),'quiz_locked','Completa las etapas anteriores primero.',409);
  if(final){
    const before=finalView(e,course), f=e.final??emptyFinal();
    const replay=f.history.find(a=>a.id===input.attemptId&&a.cycle===f.cycle);
    if(replay)return finalResult(e,course,{quizId:q.id,scorePercent:replay.scorePercent,passed:replay.passed},replay.passed);
    insist(!before.blocked,'final_attempt_limit','Usaste tus tres intentos. Pide al estudio que habilite otro ciclo.',429);
    insist(!before.passed,'final_passed','El examen final ya está aprobado.',409);
    insist(f.active&&input.attemptId===f.active.id,'final_attempt_required','Abre un intento del examen antes de enviar las respuestas.',409);
    const questions=f.active.questionIds.map(id=>q.questions.find(x=>x.id===id));
    const result={quizId:q.id,...grade(questions,input.answers,q.passPercent)};
    f.history.push({...f.active,cycle:f.cycle,scorePercent:result.scorePercent,passed:result.passed});
    f.active=null;
    e.attempts.push(result);
    return finalResult(e,course,result,false);
  }
  const already=e.attempts.find(a=>a.quizId===q.id&&a.passed);
  if(already)return { ...already, alreadyPassed:true };
  const attempts=e.attempts.filter(a=>a.quizId===q.id).length;
  insist(attempts<100,'attempt_limit','Límite de intentos alcanzado. Pide ayuda a la academia.',429);
  const result={quizId:q.id,...grade(q.questions,input.answers,q.passPercent)};
  e.attempts.push(result);
  return {...result,alreadyPassed:false};
}
const forEnrollment=(db,e)=>db.certificates.find(c=>c.studentId===e.studentId&&c.courseId===e.courseId);
function privateCertificate(c){
  return {serial:c.serial,courseTitle:c.courseTitle,displayName:c.displayName,issuedAt:c.issuedAt,revoked:c.revoked,demo:c.demo};
}
export function certificateView(db,input){
  const c=forEnrollment(db,findEnrollment(db,input));
  return c?privateCertificate(c):null;
}
function serialFrom(raw){
  if(typeof raw!=='string'||!/^[a-fA-F0-9]{20,128}$/.test(raw))return '';
  return 'JB-'+raw.slice(0,20).toUpperCase().match(/.{4}/g).join('-');
}
export function issueCertificate(db,input,{now=()=>new Date(),randomToken:generate=()=>randHex(10)}={}){
  const e=findEnrollment(db,input),course=courseOf(db,e);
  insist(finalReady(e,course)&&passed(e,course.finalExam),'exam_required','Aprueba el examen final antes de emitir el diploma.',409);
  const existing=forEnrollment(db,e);
  if(existing)return privateCertificate(existing);
  let serial='';
  for(let i=0;i<6;i++){
    const candidate=serialFrom(generate());
    if(candidate&&!db.certificates.some(c=>c.serial===candidate)){serial=candidate;break;}
  }
  insist(serial,'serial_unavailable','No fue posible emitir el diploma. Intenta de nuevo.',503);
  const cert={
    studentId:e.studentId,courseId:e.courseId,courseTitle:course.title,displayName:e.displayName,
    issuedAt:new Date(typeof now==='function'?now():now).toISOString(),serial,revoked:false,demo:course.demo===true
  };
  db.certificates.push(cert);
  return privateCertificate(cert);
}
/** Kept for old clients; sharing and name exposure are no longer configurable. */
export function setCertificateSharing(db,input){
  const c=certificateView(db,input);
  insist(c&&!c.revoked,'certificate_unavailable','Diploma no disponible.',404);
  return c;
}
/** Trusted administrator only. Keep revoked entries so serials are never recycled. */
export function revokeCertificate(db,input){
  const c=forEnrollment(db,findEnrollment(db,input));
  insist(c,'certificate_unavailable','Diploma no disponible.',404);
  c.revoked=true;
  return privateCertificate(c);
}
/** Opaque serial typed by visitor. Never returns the learner's name or diploma. */
export function verifySerial(db,value,{allowDemo=false}={}){
  if(typeof value!=='string'||value.length>52)return null;
  const raw=value.trim().toUpperCase().replace(/[\s-]/g,'');
  if(!/^JB[A-F0-9]{20}$/.test(raw))return null;
  const serial=serialFrom(raw.slice(2));
  const c=db.certificates.find(x=>x.serial===serial&&(allowDemo||!x.demo));
  return c?{status:c.revoked?'revoked':'valid',courseTitle:c.courseTitle,issuedAt:c.issuedAt}:null;
}
export const verifyCertificate=verifySerial;

export const demoCourse={
 id:'demo-consulta',title:'Demo · Preparar una consulta de cejas',description:'Curso ficticio para probar las lecciones y los exámenes. No acredita competencias ni enseña procedimientos.',priceCLP:0,published:true,demo:true,
 modules:[
  {id:'consulta',title:'Nivel 1 · Preparar la conversación',lessons:[{id:'consulta-objetivos',title:'Acordar expectativas',body:'Antes de la consulta, pregunta qué look busca la persona y anota opciones para conversar. Es legítimo que no esté segura todavía.'}],
   quiz:{id:'quiz-consulta',title:'Control de expectativas',passPercent:100,questions:[{id:'q1',prompt:'¿Qué conviene hacer si la clienta todavía no tiene una preferencia?',options:['Registrar la duda y conversarla.','Elegir por ella sin preguntarle.'],correctIndex:0}]}},
  {id:'privacidad',title:'Nivel 2 · Archivos y consentimiento',lessons:[{id:'privacidad-fotos',title:'Fotos y permiso de uso',body:'Una autorización para tomar una foto no equivale a permiso para publicarla. Separa ambas decisiones y registra la respuesta.'}],
   quiz:{id:'quiz-privacidad',title:'Control de privacidad',passPercent:100,questions:[{id:'q2',prompt:'¿Tomar una foto autoriza publicarla?',options:['Sí, automáticamente.','No, son decisiones distintas.'],correctIndex:1}]}}
 ],
 finalExam:{id:'examen-demo',title:'Evaluación final de la demo',passPercent:100,questionCount:2,questions:[
  {id:'f1',prompt:'Si la clienta tiene dudas, ¿qué se debe registrar?',options:['Su duda pendiente, sin asumir una decisión.','Una aprobación que no dio.'],correctIndex:0},
  {id:'f2',prompt:'¿Qué debe existir antes de compartir la foto públicamente?',options:['Una autorización específica de publicación.','Basta con que la foto esté en el teléfono.'],correctIndex:0},
  {id:'f3',prompt:'¿Qué se debe hacer si no hay permiso sobre el uso de una foto?',options:['Publicarla como ejemplo.','No difundirla.'],correctIndex:1}
 ]}
};
