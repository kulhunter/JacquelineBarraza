import test from 'node:test';
import assert from 'node:assert/strict';
import {
 createAcademyState,saveCourse,catalog,enroll,learnerView,completeLesson,submitQuiz,beginFinal,resetFinal,
 certificateView,issueCertificate,verifySerial,revokeCertificate,demoCourse
} from './academy.mjs';
const student={studentId:'student-1',courseId:demoCourse.id,displayName:'Nombre ficticio'};
const alternate={...student,studentId:'student-2',displayName:'Otra persona'};
const seed='b1c2d3e4f5a6b7c8d9ea';
const clock={now:()=>new Date('2026-12-28T04:30:00Z'),randomToken:()=>seed};
const fixture=()=>{const db=createAcademyState();saveCourse(db,demoCourse);enroll(db,student);return db;};
const quiz=(db,quizId,answers,who=student,attemptId)=>submitQuiz(db,{...who,quizId,answers,attemptId});
const done=(db,lessonId,who=student)=>completeLesson(db,{...who,lessonId});
const code=value=>e=>e.code===value;
const draw=(db,who=student,randomOrder=(ids)=>ids)=>beginFinal(db,who,{randomOrder});
function advance(db,who=student){
 done(db,'consulta-objetivos',who);quiz(db,'quiz-consulta',{q1:0},who);
 done(db,'privacidad-fotos',who);quiz(db,'quiz-privacidad',{q2:1},who);
}
const answers=(attempt,pass=true)=>Object.fromEntries(attempt.questions.map(q=>[q.id,pass?Number(q.id==='f3'):Number(q.id!=='f3')]));
function finish(db,who=student){
 const a=draw(db,who);return quiz(db,a.id,answers(a),who,a.attemptId);
}
test('catalog contains metadata only; only published courses allow trusted enrollment',()=>{
 const db=createAcademyState();
 saveCourse(db,{...demoCourse,published:false});
 assert.deepEqual(catalog(db),[]);
 assert.throws(()=>enroll(db,student),code('course_unavailable'));
 saveCourse(db,demoCourse);
 assert.equal(catalog(db)[0].moduleCount,2);
 assert.equal(catalog(db)[0].priceCLP,0);
 assert.equal('modules' in catalog(db)[0],false);
 const result=enroll(db,student);
 assert.equal(result.modules[0].lessons[0].locked,false);
 assert.equal(result.modules[1].lessons[0].body,undefined);
 assert.equal(result.finalExam.locked,true);
 assert.equal(result.certificate,null);
 assert.throws(()=>learnerView(db,{...student,studentId:'stranger'}),code('not_enrolled'));
});
test('strict gates require prior lessons, passing quizzes and an issued final attempt',()=>{
 const db=fixture();
 assert.throws(()=>draw(db),code('quiz_locked'));
 assert.throws(()=>quiz(db,'examen-demo',{f1:0,f2:0}),code('quiz_locked'));
 assert.throws(()=>quiz(db,'quiz-consulta',{q1:0}),code('quiz_locked'));
 assert.throws(()=>done(db,'privacidad-fotos'),code('lesson_locked'));
 done(db,'consulta-objetivos');done(db,'consulta-objetivos');
 const what=learnerView(db,student).modules[0].quiz;
 assert.equal(what.questions[0].correctIndex,undefined);
 assert.throws(()=>quiz(db,'quiz-consulta',{q1:0,extra:1}),code('invalid_answers'));
 assert.throws(()=>quiz(db,'quiz-consulta',{q1:'0'}),code('invalid_answers'));
 assert.equal(quiz(db,'quiz-consulta',{q1:1}).passed,false);
 assert.equal(learnerView(db,student).modules[1].locked,true);
 assert.equal(quiz(db,'quiz-consulta',{q1:0}).passed,true);
 assert.equal(quiz(db,'quiz-consulta',{q1:1}).alreadyPassed,true);
 done(db,'privacidad-fotos');quiz(db,'quiz-privacidad',{q2:1});
 assert.equal(learnerView(db,student).finalExam.locked,false);
 assert.deepEqual(learnerView(db,student).finalExam.questions,[]);
 assert.throws(()=>quiz(db,'examen-demo',{f1:0,f2:0}),code('final_attempt_required'));
 assert.throws(()=>issueCertificate(db,student,clock),code('exam_required'));
 const exam=draw(db);
 assert.equal(exam.attemptsRemaining,3);
 assert.equal(exam.questionCount,2);
 assert.equal(exam.questions[0].correctIndex,undefined);
 assert.deepEqual(draw(db),exam,'refresh does not generate another paper');
 assert.equal(JSON.stringify(exam).includes('correctIndex'),false);
 assert.throws(()=>quiz(db,'examen-demo',answers(exam),student,'forged'),code('final_attempt_required'));
 assert.throws(()=>quiz(db,'examen-demo',{f1:0,f2:0,f3:1},student,exam.attemptId),code('invalid_answers'));
 assert.equal(learnerView(db,student).finalExam.attemptsRemaining,3);
 assert.equal(quiz(db,'examen-demo',answers(exam),student,exam.attemptId).passed,true);
 assert.equal(learnerView(db,student).completed,true);
 assert.throws(()=>draw(db),code('final_passed'));
});
test('three failed grades lock exam, no repeat of viable selections; admin reset opens next cycle',()=>{
 const db=fixture();advance(db);
 assert.throws(()=>resetFinal(db,student),code('final_reset_unavailable'));
 const sets=new Set();
 for(let i=0;i<3;i++){
  const a=draw(db);sets.add(a.questions.map(q=>q.id).sort().join(','));
  const r=quiz(db,a.id,answers(a,false),student,a.attemptId);
  assert.equal(r.attemptsRemaining,2-i);
  assert.equal(r.attemptsUsed,i+1);
  assert.equal(r.blocked,i===2);
  assert.equal(r.passed,false);
  assert.deepEqual(quiz(db,a.id,answers(a),student,a.attemptId),r,'replayed attempt cannot be regraded');
 }
 assert.equal(sets.size,3,'all three possible distinct pairs used even with deterministic shuffle');
 assert.throws(()=>draw(db),code('final_attempt_limit'));
 assert.throws(()=>quiz(db,'examen-demo',{},student,'new-attempt'),code('final_attempt_limit'));
 const next=resetFinal(db,student);assert.equal(next.cycle,2);assert.equal(next.attemptsRemaining,3);
 assert.equal(next.blocked,false);
 assert.equal(finish(db).passed,true);
 assert.throws(()=>resetFinal(db,student),code('final_reset_unavailable'));
});
test('exact pass threshold cannot be rounded upward',()=>{
 const db=createAcademyState(),course=structuredClone(demoCourse);
 course.finalExam={id:'examen-demo',title:'Examen',passPercent:67,questionCount:3,questions:Array.from({length:4},(_,i)=>({id:'f'+i,prompt:'Pregunta '+i,options:['Primera','Segunda'],correctIndex:0}))};
 saveCourse(db,course);enroll(db,student);advance(db);
 const a=draw(db);
 const r=quiz(db,a.id,{f0:0,f1:0,f2:1},student,a.attemptId);
 assert.equal(r.scorePercent,67);
 assert.equal(r.passed,false);
 assert.throws(()=>issueCertificate(db,student,clock),code('exam_required'));
});
test('certificates stay private, validator serial is typed and privacy-minimal; demo never validates in production',()=>{
 const db=fixture();advance(db);finish(db);
 const first=issueCertificate(db,student,clock);
 assert.equal(first.displayName,student.displayName);
 assert.equal(first.demo,true);
 assert.equal(first.serial,'JB-B1C2-D3E4-F5A6-B7C8-D9EA');
 assert.equal(first.token,undefined);
 assert.deepEqual(issueCertificate(db,student,clock),first);
 assert.equal(db.certificates.length,1);
 assert.equal(verifySerial(db,first.serial),null);
 assert.equal(verifySerial(db,'JB-00000000000000000000',{allowDemo:true}),null);
 const verified=verifySerial(db,'jb b1c2 d3e4 f5a6 b7c8 d9ea',{allowDemo:true});
 assert.deepEqual(verified,{status:'valid',courseTitle:demoCourse.title,issuedAt:'2026-12-28T04:30:00.000Z'});
 revokeCertificate(db,student);
 assert.equal(verifySerial(db,first.serial,{allowDemo:true}).status,'revoked');
 assert.equal(certificateView(db,student).revoked,true);
 assert.throws(()=>certificateView(db,{...student,studentId:'stranger'}),code('not_enrolled'));
});
test('serial collisions, shared immutable versions and legacy snapshots',()=>{
 const db=fixture();advance(db);finish(db);
 const first=issueCertificate(db,student,clock);
 enroll(db,alternate);
 assert.equal(db.revisions.length,1);
 assert.ok(db.enrollments.every(e=>!Object.hasOwn(e,'course')));
 assert.ok(db.enrollments.every(e=>e.courseVersion===1));
 const newCourse={...demoCourse,title:'Curso actualizado'};
 saveCourse(db,newCourse);
 assert.equal(learnerView(db,student).title,demoCourse.title);
 const other={...student,studentId:'student-3'};
 enroll(db,other);
 assert.equal(db.revisions.length,2);
 assert.equal(learnerView(db,other).title,newCourse.title);
 assert.equal(learnerView(db,other).completed,false);
 advance(db,other);finish(db,other);
 assert.throws(()=>issueCertificate(db,other,clock),code('serial_unavailable'));
 const draws=[seed,'f'.repeat(20)];
 const second=issueCertificate(db,other,{...clock,randomToken:()=>draws.shift()});
 assert.notEqual(first.serial,second.serial);
 assert.notEqual(verifySerial(db,first.serial,{allowDemo:true}).courseTitle,verifySerial(db,second.serial,{allowDemo:true}).courseTitle);
 const persisted=JSON.parse(JSON.stringify(db));
 persisted.enrollments[0].course=persisted.revisions.shift();
 assert.equal(learnerView(persisted,student).title,demoCourse.title);
 assert.equal(learnerView(persisted,other).title,newCourse.title);
});
test('published course needs 20 individual videos and quizzes; drafts and fixture can be shorter',()=>{
 const db=createAcademyState();
 const real={...demoCourse,demo:false,id:'real',title:'Curso real'};
 assert.throws(()=>saveCourse(db,real),code('publish_structure'));
 assert.doesNotThrow(()=>saveCourse(db,{...real,published:false}));
 const chapters=Array.from({length:20},(_,i)=>({
  id:'mod-'+i,title:'Capítulo '+i,
  lessons:[{id:'lesson-'+i,title:'Video '+i,body:'Contenido del capítulo.',mediaUrl:'https://media.example.invalid/'+i+'.mp4'}],
  quiz:{id:'quiz-'+i,title:'Control '+i,passPercent:100,questions:[{id:'q',prompt:'¿Sí o no?',options:['Sí','No'],correctIndex:0}]}
 }));
 assert.equal(saveCourse(db,{...real,modules:chapters}).modules.length,20);
 delete chapters[19].lessons[0].mediaUrl;
 assert.throws(()=>saveCourse(db,{...real,modules:chapters}),code('publish_structure'));
});
test('authoring rejects duplicate IDs, wrong grading keys, insufficient final bank, and unsafe media',()=>{
 const db=createAcademyState();
 const dup=structuredClone(demoCourse);dup.modules[0].lessons[0].id=dup.finalExam.id;
 assert.throws(()=>saveCourse(db,dup),code('duplicate_id'));
 const bad=structuredClone(demoCourse);bad.finalExam.questions[0].correctIndex=3;
 assert.throws(()=>saveCourse(db,bad),code('invalid_options'));
 const bank=structuredClone(demoCourse);bank.finalExam.questionCount=3;
 assert.throws(()=>saveCourse(db,bank),code('invalid_final_bank'));
 const media=structuredClone(demoCourse);media.modules[0].lessons[0].mediaUrl='javascript:alert(1)';
 assert.throws(()=>saveCourse(db,media),code('invalid_media'));
 assert.deepEqual(db.courses,[]);
});
