'use strict';
const page=document.querySelector('main'), $=id=>document.getElementById(id);
const cash=new Intl.NumberFormat('es-CL',{style:'currency',currency:'CLP',maximumFractionDigits:0});
const dates=new Intl.DateTimeFormat('es-CL',{dateStyle:'full',timeStyle:'short',timeZone:'America/Santiago'});
let adminToken='', paymentLinks=new Map(), studentLinks=new Map(), active=0;
const statuses={pending:'Pendiente de abono',confirmed:'Confirmada',cancelled:'Cancelada',expired:'Vencida',paid:'Pagado',approved:'Aprobada',new:'Por revisar',received:'Por revisar',accepted:'Agendada',converted:'Agendada',closed:'Cerrada'};
const formValue=(f,n)=>f.elements.namedItem(n)?.value||'';
const checked=(f,n)=>f.elements.namedItem(n)?.checked===true;
const money=n=>typeof n==='number'&&Number.isFinite(n)?cash.format(n):'Por definir';
const when=value=>{const t=new Date(value);return (value&&Number.isFinite(t.getTime()))?dates.format(t):'Por coordinar';};
const validationPath='/codigos-de-validacion/';
const fieldName=id=>({name:'Nombre',phone:'Celular',email:'Correo',instagram:'Instagram',bank:'Banco',account:'Número de cuenta',accountType:'Tipo de cuenta',rut:'RUT',holder:'Titular'})[id]||id;
function e(tag,cls,text){const t=document.createElement(tag);if(cls)t.className=cls;if(text!==undefined)t.textContent=String(text);return t;}
function add(root,...xs){root.append(...xs.filter(Boolean));return root;}
function hero(k,t,copy){return add(e('section','hero'),e('div','eyebrow',k),e('h1','',t),e('p','',copy));}
function panel(t,copy){return add(e('section','panel'),t?e('h2','',t):null,copy?e('p','muted',copy):null);}
function link(text,href,cls='btn ghost'){const a=e('a',cls,text);a.href=href;return a;}
function btn(text,func,cls='btn'){const b=e('button',cls,text);b.type='button';b.addEventListener('click',func);return b;}
function submit(text){const b=e('button','btn',text);b.type='submit';return b;}
function note(text,kind=''){return e('p','notice '+kind,text);}
function status(t){return e('span','chip '+(['confirmed','paid','approved','accepted'].includes(t)?'good':''),statuses[t]||t||'Pendiente');}
function label(name,id,type='text',settings={}){
 const row=e('label','field',name), field=e(type==='textarea'?'textarea':'input');
 field.name=id;
 if(type!=='textarea')field.type=type;
 for(const [k,v] of Object.entries(settings))if(k!=='value'&&v!==undefined)field[k]=v;
 if(settings.value!==undefined&&settings.value!==null)field.value=settings.value;
 return add(row,field);
}
function tick(text,name,value=false){const i=e('input');i.type='checkbox';i.name=name;i.checked=value;return add(e('label','tick'),i,e('span','',text));}
function options(text,name,list,selected=''){const s=e('select');s.name=name;s.required=true;s.setAttribute('aria-label',text);const placeholder=e('option','','Selecciona una opción');placeholder.value='';s.append(placeholder);for(const v of list){const o=e('option','',v.label);o.value=v.id;s.append(o);}s.value=selected;return add(e('label','field',text),s);}
function facts(entries){const l=e('dl','facts');for(const [name,value] of entries){if(value===undefined||value===null||value==='')continue;l.append(e('dt','',name),e('dd','',value));}return l;}
function routeUrl(key,token){return new URL('#'+key+'='+encodeURIComponent(token),location.href).href;}
function routeLink(value,key,token){if(typeof value==='string'){const u=new URL(value,location.href);if(u.origin===location.origin&&u.hash.startsWith('#'+key+'='))return u.href;}return token?routeUrl(key,token):'';}
async function api(endpoint,{data,token,header}={}){
 const headers=new Headers({'Accept':'application/json'});
 if(token)headers.set(header||'Authorization',header?token:'Bearer '+token);
 if(data!==undefined)headers.set('Content-Type','application/json');
 let response;
 try{response=await fetch('/api/estudio'+endpoint,{method:data===undefined?'GET':'POST',headers,body:data===undefined?undefined:JSON.stringify(data),cache:'no-store',credentials:'same-origin',referrerPolicy:'no-referrer'});}catch{throw new Error('No se pudo conectar al estudio. Revisa la conexión y vuelve a intentar.');}
 const parsed=await response.json().catch(()=>null);
 if(!response.ok){const error=new Error(parsed?.message||parsed?.error?.message||(typeof parsed?.error==='string'?parsed.error:response.status===401?'Acceso no válido. Revisa tu clave o enlace.':'El estudio no pudo completar la solicitud.'));error.status=response.status;throw error;}
 if(!parsed)throw new Error('El estudio no entregó una respuesta válida.');
 return parsed;
}
function asyncForm(form,f){
 const messages=e('div');messages.setAttribute('role','status');form.append(messages);
 form.addEventListener('submit',async ev=>{
  ev.preventDefault();const action=form.querySelector('[type=submit]');if(action?.disabled)return;
  messages.replaceChildren();if(action)action.disabled=true;
  try{await f(form,messages);}catch(err){messages.replaceChildren(note(err.message,'error'));}finally{if(action)action.disabled=false;}
 });
 return form;
}
async function copy(value,target){
 try{await navigator.clipboard.writeText(value);target.textContent='Copiado.';}
 catch{const field=e('textarea');field.value=value;field.readOnly=true;field.ariaLabel='Texto para copiar manualmente';target.replaceChildren(e('p','muted','Selecciona y copia el texto.'),field);field.focus();field.select();}
}
function copyAction(value,caption='Copiar enlace'){if(!value)return null;const out=e('div','muted');out.setAttribute('role','status');return add(e('div','actions'),btn(caption,()=>copy(value,out),'btn ghost'),out);}
function onceButton(text,task,cls='btn ghost'){
 const wrapper=e('div'),msg=e('div');msg.setAttribute('role','status');
 const b=btn(text,async()=>{b.disabled=true;msg.replaceChildren();try{await task(msg);}catch(err){msg.replaceChildren(note(err.message,'error'));}finally{b.disabled=false;}},cls);
 return add(wrapper,b,msg);
}
function transferView(t){
 if(!t)return note('Los datos de transferencia aún no están disponibles. No transfieras hasta que el estudio te los confirme.');
 const holder=t.holder||t.name||t.titular;
 const rows=[['Titular',holder],['RUT',t.rut],['Banco',t.bank],['Tipo de cuenta',t.accountType],['Número de cuenta',t.account],['Correo',t.email]];
 const formatted=rows.filter(x=>x[1]).map(x=>x.join(': ')).join('\n');
 return add(e('section','card'),e('h3','','Datos de transferencia'),facts(rows),copyAction(formatted,'Copiar datos de transferencia'));
}
function readHash(){
 const fragment=location.hash.slice(1);const m=/^(agenda|academia|alumno|abono|pago-curso|verificar|solicitud)(?:=([^#]+))?$/.exec(fragment)||[];
 const key=m[1]||'home';let token='';try{token=decodeURIComponent(m[2]||'');}catch{}
 const pathname=location.pathname.split('/').filter(Boolean).pop();
 if(pathname==='codigos-de-validacion')return ['verificar',''];
 if(key==='home'&&pathname==='admin')return ['agenda',''];
 if(key==='home'&&pathname==='agendar')return ['solicitud',''];
 return [key,token];
}
function home(){
 const intro=hero('Estudio · Chile','Belleza y formación.','Reserva tu atención o entra a la academia de Jacqueline Barraza.');
 const request=add(panel('Solicitar una hora','Cuéntanos qué servicio buscas. La hora se confirma después de revisar tu solicitud y, si corresponde, el abono.'),link('Solicitar una hora','#solicitud','btn'));
 const courses=add(panel('Academia','Lecciones por niveles, evaluaciones y diploma verificable para quienes aprueben.'),link('Explorar cursos','#academia','btn'));
 const management=add(panel('Acceso del estudio','Panel privado de reservas, abonos y cursos.'),link('Abrir agenda','#agenda'));
 return [intro,add(e('div','grid'),request,courses,management)];
}
const localPortal=['localhost','127.0.0.1','[::1]'].includes(location.hostname);
const cities=[{id:'santiago',label:'Santiago'},{id:'antofagasta',label:'Antofagasta'}];
const cityText=id=>cities.find(x=>x.id===id)?.label;
const venue=()=>{const v=new URLSearchParams(location.search).get('sede');return cities.some(x=>x.id===v)?v:'santiago';};
function loginAdmin(){
 if(!localPortal){
  const p=panel('Acceso del estudio','Las reservas y datos de clientas no son públicos.');
  if(/^\/estudio\/admin\/?$/.test(location.pathname))return add(p,note('La configuración del acceso del estudio está pendiente o tu cuenta todavía no está autorizada.'));
  return add(p,link('Abrir acceso protegido','/estudio/admin/#agenda','btn'));
 }
 const p=panel('Acceso del estudio','La clave local se usa solo durante esta sesión del navegador. Usa exclusivamente datos ficticios.');
 const form=asyncForm(add(e('form','form'),label('Clave de administración','secret','password',{required:true,autocomplete:'current-password'}),submit('Entrar a la agenda')),async f=>{
  const token=formValue(f,'secret').trim();const result=await api('/admin',{token});adminToken=token;showAgenda(result);
 });
 return add(p,form);
}
const privateCall=(path,data)=>api(path,{data,token:adminToken});
async function reloadAgenda(result){const a=await privateCall('/admin');showAgenda(a);if(result){const statusRegion=$('admin-result');statusRegion.replaceChildren(...result);statusRegion.focus();}}
function appointmentForm(services,transfer){
 const p=panel('Nueva reserva','La hora se ingresa en horario de Santiago. Si requiere abono, queda pendiente hasta que Jacqueline verifique el pago.');
 if(!services.length)return add(p,note('Configura al menos un servicio activo para tomar reservas.'));
 const form=add(e('form','form'),options('Servicio','serviceId',services.map(s=>({id:s.id,label:s.name+' · '+money(s.priceCLP)}))),options('Sede','city',cities,venue()),label('Fecha y hora de inicio · Chile','localStart','datetime-local',{required:true}),...contactFields(),tick('La clienta aceptó recibir recordatorios por WhatsApp.','whatsappConsent'),submit('Guardar reserva'));
 if(!transfer)add(p,note('Los servicios que exigen abono necesitan datos de transferencia antes de generar una reserva.'));
 return add(p,asyncForm(form,async f=>{
  const svc=services.find(s=>s.id===formValue(f,'serviceId'));
  if(Number(svc?.depositPercent)>0&&!transfer)throw new Error('Configura datos de transferencia antes de reservar un servicio con abono.');
  const res=await privateCall('/admin/booking',{...contactData(f),localStart:formValue(f,'localStart')});
  const b=res.booking||res;const href=routeLink(res.paymentUrl,'abono',b.token);
  if(href)paymentLinks.set(b.id,href);
  await reloadAgenda([note('Reserva guardada.'+(href?' Ya puedes compartir el enlace de abono.':''),'good'),copyAction(href)].filter(Boolean));
 }));
}
const contactFields=()=>[label('Nombre de la clienta o cliente','name','text',{required:true,maxLength:120,autocomplete:'name'}),label('Celular','phone','tel',{required:true,placeholder:'+56 9 …',autocomplete:'tel'}),add(e('div','fields'),label('Instagram (opcional)','instagram','text',{maxLength:40,placeholder:'@usuario'}),label('Correo (opcional)','email','email',{maxLength:254,autocomplete:'email'}))];
const contactData=f=>({city:formValue(f,'city')||venue(),serviceId:formValue(f,'serviceId'),name:formValue(f,'name').trim(),phone:formValue(f,'phone'),instagram:formValue(f,'instagram'),email:formValue(f,'email'),whatsappConsent:checked(f,'whatsappConsent')});
function manualWhatsapp(booking){
 if(!booking.whatsappUrl)return null;
 try{
  const u=new URL(booking.whatsappUrl);
  if(u.origin!=='https://wa.me'||!/^\/[0-9]{8,15}$/.test(u.pathname))return null;
  const a=link('Abrir WhatsApp (manual)',u.href);a.target='_blank';a.rel='noopener noreferrer';return a;
 }catch{return null;}
}
function bookingCard(b){
 const card=e('article','card');
 const href=paymentLinks.get(b.id)||routeLink(b.paymentUrl,'abono',b.token);
 add(card,add(e('div','toolbar'),e('strong','',b.name||'Reserva'),status(b.status)),e('p','',[b.serviceName||'Servicio',cityText(b.city)].filter(Boolean).join(' · ')),e('p','muted',when(b.startAt)),e('p','muted','Abono: '+money(b.depositCLP)+' · Total: '+money(b.amountCLP)),b.status==='pending'&&b.expiresAt?e('p','muted','Retenida hasta '+when(b.expiresAt)):null);
 if(b.phone)add(card,e('p','muted',b.phone+(b.instagram?' · '+b.instagram:'')));
 if(b.status==='pending'){
  const d=add(e('details','opened'),e('summary','','Verificar y confirmar abono'));
  const f=add(e('form','form'),e('p','muted','Confirma solo después de revisar el abono en tu banco.'),label('Monto efectivamente recibido (CLP)','receivedCLP','number',{min:0,step:1,required:true,value:b.depositCLP}),submit('Confirmar hora'));
  add(d,asyncForm(f,async f=>{await privateCall('/admin/confirm',{id:b.id,receivedCLP:Number(formValue(f,'receivedCLP'))});await reloadAgenda([note('Hora confirmada. No se envió ningún mensaje desde este panel.','good')]);}));
  add(card,add(e('div','actions'),copyAction(href,'Copiar link de abono'),manualWhatsapp(b)),d);
 }
 if(b.status==='confirmed')add(card,manualWhatsapp(b));
 if(['pending','confirmed'].includes(b.status))add(card,onceButton('Cancelar reserva',async()=>{if(!window.confirm('¿Cancelar esta reserva y liberar el horario?'))return;await privateCall('/admin/cancel',{id:b.id});await reloadAgenda([note('Reserva cancelada.')]);}));
 return card;
}
function requestCard(r){
 const card=add(e('article','card'),add(e('div','toolbar'),e('strong','',r.name||'Solicitud'),status(r.status||'new')),e('p','muted',[r.serviceName,cityText(r.city),r.phone].filter(Boolean).join(' · ')));
 if(!['received','new','pending','requested',''].includes(r.status||''))return card;
 const f=add(e('form','form'),label('Hora que Jacqueline propone · Chile','localStart','datetime-local',{required:true,value:r.localStart||r.desiredLocalStart||''}),submit('Crear reserva pendiente'));
 add(card,asyncForm(f,async f=>{const result=await privateCall('/admin/accept-request',{id:r.id,localStart:formValue(f,'localStart')});const b=result.booking;const href=routeLink(result.paymentUrl,'abono',b?.token);if(href&&b?.id)paymentLinks.set(b.id,href);await reloadAgenda([note('Solicitud convertida en reserva.','good'),copyAction(href)].filter(Boolean));}),
 onceButton('Cerrar solicitud',async()=>{if(!window.confirm('¿Cerrar la solicitud sin ocupar una hora?'))return;await privateCall('/admin/close-request',{id:r.id});await reloadAgenda([note('Solicitud cerrada.')]);}));return card;
}
function configuredList(pageData){
 const services=pageData.services||[],p=panel('Ajustes del estudio','Los datos bancarios se muestran solo en los enlaces de abono pendientes.');
 const bank=add(e('details','opened'),e('summary','','Datos para transferencias'));
 const t=pageData.transfer||pageData.settings?.transfer||{};
 const bankFields=[['holder','text',t.holder||t.name],['rut','text',t.rut],['bank','text',t.bank],['accountType','text',t.accountType],['account','text',t.account],['email','email',t.email]];
 const bf=add(e('form','form'),add(e('div','fields'),...bankFields.map(([id,type,value])=>label(fieldName(id),id,type,{required:!['rut','email'].includes(id),value,maxLength:120}))),submit('Guardar datos bancarios'));
 add(bank,asyncForm(bf,async f=>{await privateCall('/admin/transfer',Object.fromEntries(bankFields.map(([id])=>[id,formValue(f,id)])));await reloadAgenda([note('Datos de transferencia guardados.','good')]);}));
 const settings=add(e('details','opened'),e('summary','','Vencimiento y recordatorios'));
 const sf=add(e('form','form'),label('Minutos para recibir el abono','holdMinutes','number',{value:pageData.settings?.holdMinutes??120,min:1,step:1,required:true}),label('Minutos de anticipación, separados por comas','reminderOffsets','text',{value:(pageData.settings?.reminderOffsets||[1440,180]).join(', '),placeholder:'1440, 180'}),e('p','muted','1.440 minutos son 24 horas. Esta configuración no activa el envío automático por sí sola.'),submit('Guardar horarios'));
 add(settings,asyncForm(sf,async f=>{const raw=formValue(f,'reminderOffsets').trim();const vals=raw?raw.split(',').map(s=>Number(s.trim())):[];if(vals.some(n=>!Number.isInteger(n)||n<1))throw new Error('Usa solo números enteros positivos separados por comas.');await privateCall('/admin/settings',{holdMinutes:Number(formValue(f,'holdMinutes')),reminderOffsets:vals});await reloadAgenda([note('Horarios guardados.','good')]);}));
 const service=add(e('details','opened'),e('summary','','Agregar o actualizar servicios'));
 const sl=add(e('div','stack'),...services.map(s=>e('p','muted',s.name+' · '+money(s.priceCLP)+' · '+s.durationMinutes+' min · '+s.depositPercent+'% de abono · código '+s.id)));
 const sv=add(e('form','form'),label('Nombre del servicio','name','text',{required:true,maxLength:120}),label('Código único (ej. diseno-cejas)','id','text',{placeholder:'Se genera desde el nombre si se omite',maxLength:48}),add(e('div','fields'),label('Precio (CLP)','priceCLP','number',{min:0,step:1,required:true}),label('Abono (%)','depositPercent','number',{min:0,max:100,step:1,required:true,value:30}),label('Duración (minutos)','durationMinutes','number',{min:1,step:1,required:true,value:60})),submit('Guardar servicio'));
 add(service,sl,asyncForm(sv,async f=>{const name=formValue(f,'name').trim();const id=formValue(f,'id').trim()||name.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,48);await privateCall('/admin/service',{id,name,priceCLP:Number(formValue(f,'priceCLP')),depositPercent:Number(formValue(f,'depositPercent')),durationMinutes:Number(formValue(f,'durationMinutes'))});await reloadAgenda([note('Servicio guardado.','good')]);}));
 return add(p,bank,settings,service);
}
function courseManagement(data){
 const p=panel('Cursos y matrículas','Aprueba las compras solo cuando hayas confirmado el pago correspondiente.');
 const purchases=Array.isArray(data.purchases)?data.purchases:[];
 const cards=purchases.map(x=>{
  const c=add(e('article','card'),add(e('div','toolbar'),e('strong','',x.name||'Alumno'),status(x.status)),e('p','muted',(x.courseTitle||x.courseId||'Curso')+' · '+money(x.priceCLP??x.amountCLP)));
  const known=studentLinks.get(x.id)||routeLink(x.studentUrl,'alumno',x.studentToken);
  if(known)add(c,copyAction(known,'Copiar acceso del alumno'));
  if(x.status==='pending'){
   const form=add(e('form','form'),label('Monto verificado (CLP)','receivedCLP','number',{value:x.priceCLP??x.amountCLP,required:true,min:0,step:1}),submit('Confirmar matrícula'));
   add(c,asyncForm(form,async f=>{const r=await privateCall('/admin/confirm-course',{id:x.id,receivedCLP:Number(formValue(f,'receivedCLP'))});const href=routeLink(r.studentUrl,'alumno',r.studentToken);if(href)studentLinks.set(x.id,href);await reloadAgenda([note('Matrícula confirmada.','good'),copyAction(href,'Copiar acceso del alumno')].filter(Boolean));}));
  }
  if(x.status==='confirmed'&&x.examBlocked!==false)add(c,onceButton('Habilitar tres nuevos intentos',async()=>{
   if(!window.confirm('¿Abrir un nuevo ciclo de examen? Esto solo procede si se agotaron los tres intentos.'))return;
   await privateCall('/admin/reset-exam',{id:x.id});
   await reloadAgenda([note('Nuevo ciclo de examen habilitado.','good')]);
  }));
  return c;
 });
 add(p,cards.length?add(e('div','stack'),...cards):e('p','muted','Todavía no hay matrículas.'));
 const models=Array.isArray(data.courses)?data.courses:[];
 add(p,visualCourseEditor(models));
 const editor=add(e('details','opened'),e('summary','','Avanzado: importar o editar JSON'));
 const plain=label('Contenido del curso (JSON)','course','textarea',{required:true,rows:14,spellcheck:false});
 const editorForm=add(e('form','form'),e('p','muted','Carga un curso para editarlo o empieza desde la estructura de ejemplo. Las respuestas correctas permanecen en el panel privado.'),plain,submit('Guardar curso'));
 const tool=e('div','actions');
 tool.append(btn('Cargar estructura de ejemplo',()=>{editorForm.elements.course.value=JSON.stringify(courseTemplate,null,2);},'btn ghost'));
 for(const lesson of models)if(lesson.id)tool.append(onceButton('Abrir '+(lesson.title||lesson.id),async()=>{const response=await privateCall('/admin/course/'+encodeURIComponent(lesson.id));editorForm.elements.course.value=JSON.stringify(response.course||response,null,2);}));
 add(editor,tool,asyncForm(editorForm,async f=>{let course;try{course=JSON.parse(formValue(f,'course'));}catch{throw new Error('El contenido no tiene un formato JSON válido.');}await privateCall('/admin/course',course);await reloadAgenda([note('Curso guardado.','good')]);}));
 return add(p,editor);
}
const courseTemplate={id:'curso-ejemplo',title:'Curso de ejemplo',description:'Describe qué aprenderá el alumno.',priceCLP:19900,published:false,modules:[{id:'nivel-uno',title:'Nivel 1',lessons:[{id:'leccion-uno',title:'Primera lección',body:'Escribe el contenido de la lección.'}],quiz:{id:'quiz-uno',title:'Control del nivel',passPercent:100,questions:[{id:'pregunta-uno',prompt:'Primera pregunta de ejemplo',options:['Alternativa A','Alternativa B'],correctIndex:0}]}}],finalExam:{id:'examen-final',title:'Examen final',passPercent:100,questionCount:2,questions:[1,2,3].map(n=>({id:'pregunta-final-'+n,prompt:'Pregunta final de ejemplo '+n,options:['Alternativa A','Alternativa B'],correctIndex:0}))}};

const editorId=(part)=>part+'-'+crypto.randomUUID();
const emptyLesson=()=>({id:editorId('leccion'),title:'',body:''});
const emptyQuestion=()=>({id:editorId('pregunta'),prompt:'',options:['',''],correctIndex:0});
const emptyQuiz=(title)=>({id:editorId('quiz'),title,passPercent:70,questions:[emptyQuestion()]});
const emptyModule=()=>({id:editorId('nivel'),title:'',lessons:[emptyLesson()],quiz:emptyQuiz('Control del nivel')});
const emptyFinalQuiz=()=>({...emptyQuiz('Examen final'),questionCount:2,questions:Array.from({length:3},emptyQuestion)});
const emptyCourse=()=>({id:editorId('curso'),title:'',description:'',priceCLP:19900,published:false,modules:[emptyModule()],finalExam:emptyFinalQuiz()});
function bindDraft(parent,key,title,type='text',opts={}){
 const box=label(title,key,type,{...opts,value:parent[key]??''});
 const input=box.lastElementChild;
 input.addEventListener('input',()=>{parent[key]=type==='number'?(input.value===''?null:input.valueAsNumber):input.value;});
 return box;
}
function editorItems(heading,list,make,newItem,maximum,minimum=1){
 const wrap=add(e('section','builder-list'),e('h3','',heading));
 const entries=e('div','stack');
 function insert(item){
  const element=make(item,()=>{
   if(list.length<=minimum){window.alert('Deben quedar al menos '+minimum+' elementos.');return;}
   list.splice(list.indexOf(item),1);element.remove();
  });
  entries.append(element);return element;
 }
 for(const item of list)insert(item);
 const more=btn('Agregar '+({Capítulos:'capítulo',Lecciones:'lección',Preguntas:'pregunta'}[heading]||'elemento'),()=>{
  if(list.length>=maximum){window.alert('Ya alcanzaste el máximo de '+maximum+'.');return;}
  const item=newItem();list.push(item);const part=insert(item);
  if(part instanceof HTMLDetailsElement)part.open=true;
  part.querySelector('input,textarea')?.focus();
 },'btn ghost');
 const bulk=heading==='Capítulos'?btn('Completar estructura de 20 capítulos',()=>{
  while(list.length<20){const item=newItem();item.title='Capítulo '+(list.length+1);list.push(item);insert(item);}
 },'btn ghost'):null;
 return add(wrap,entries,add(e('div','actions'),more,bulk));
}
function titledEditor(obj,field,title,remove){
 const titleRow=bindDraft(obj,field,title,'text',{maxLength:200,required:true});
 const summary=e('summary','',obj[field]||title);
 titleRow.lastElementChild.addEventListener('input',()=>{summary.textContent=obj[field]||title;});
 return {element:add(e('details','opened'),summary,titleRow),remove:btn('Quitar '+title.toLowerCase(),remove,'btn ghost')};
}
function editorLesson(l,remove){
 const v=titledEditor(l,'title','Lección',remove);
 return add(v.element,bindDraft(l,'body','Contenido de la lección','textarea',{required:true,maxLength:12000,rows:4}),bindDraft(l,'mediaUrl','Enlace HTTPS a video o material (opcional)','url',{maxLength:2048}),v.remove);
}
function editorQuestion(q,remove){
 const f=add(e('fieldset'),e('legend','','Pregunta'),bindDraft(q,'prompt','Enunciado','textarea',{required:true,maxLength:600,rows:2}));
 const optionsArea=e('div','stack');
 function rerenderChoices(){
  optionsArea.replaceChildren();
  q.options.forEach((value,i)=>{
   const details=bindDraft(q.options,i,'Alternativa '+(i+1),'text',{required:true,maxLength:350});
   optionsArea.append(add(e('div','builder-choice'),details,q.options.length>2?btn('Quitar alternativa '+(i+1),()=>{
    q.options.splice(i,1);
    if(q.correctIndex===i)q.correctIndex=0;else if(q.correctIndex>i)q.correctIndex--;
    rerenderChoices();
   },'btn ghost'):null));
  });
  const correct=options('Respuesta correcta','correctIndex',q.options.map((_,i)=>({id:String(i),label:'Alternativa '+(1+i)})),String(q.correctIndex));
  correct.lastElementChild.addEventListener('change',ev=>{q.correctIndex=Number(ev.target.value);});optionsArea.append(correct);
  if(q.options.length<8)optionsArea.append(btn('Agregar alternativa',()=>{q.options.push('');rerenderChoices();},'btn ghost'));
 }
 rerenderChoices();return add(f,optionsArea,remove?btn('Quitar pregunta',remove,'btn ghost'):null);
}
function editorQuiz(quiz,heading,final=false){
 const entry=add(e('details','opened'),e('summary','',heading),bindDraft(quiz,'title','Título de la evaluación','text',{required:true,maxLength:200}),bindDraft(quiz,'passPercent','Porcentaje mínimo de aprobación','number',{required:true,min:1,max:100,step:1}));
 if(final)add(entry,bindDraft(quiz,'questionCount','Preguntas por intento','number',{required:true,min:2,max:39,step:1}),e('p','muted','El banco debe tener al menos una pregunta más que el número por intento. Cada intento selecciona sus preguntas del banco.'));
 return add(entry,editorItems('Preguntas',quiz.questions,editorQuestion,emptyQuestion,40,final?3:1));
}
function editorModule(m,remove){
 const v=titledEditor(m,'title','Capítulo',remove);
 return add(v.element,editorItems('Lecciones',m.lessons,editorLesson,emptyLesson,25),editorQuiz(m.quiz,'Evaluación del capítulo'),v.remove);
}
function visualCourseEditor(courses){
 const container=add(e('details','opened'),e('summary','','Crear o editar un curso'));
 const activeEditor=e('div','builder');
 function load(draft){
  const f=add(e('form','form'),bindDraft(draft,'title','Nombre del curso','text',{required:true,maxLength:200}),bindDraft(draft,'description','Descripción para el catálogo','textarea',{required:true,maxLength:2400,rows:3}),bindDraft(draft,'priceCLP','Precio del curso (CLP)','number',{min:0,max:100000000,step:1,required:true}));
  const publish=tick('Mostrar este curso en el catálogo.','published',draft.published);
  publish.firstElementChild.addEventListener('change',ev=>{draft.published=ev.target.checked;});
  add(f,publish,e('p','muted','Guarda como borrador mientras trabajas. Para publicar: 20 capítulos, una lección con video HTTPS y una evaluación por capítulo, más un examen final. Los alumnos ya matriculados conservan su versión.'),editorItems('Capítulos',draft.modules,editorModule,emptyModule,20),editorQuiz(draft.finalExam,'Examen final',true),submit('Guardar curso visual'));
  f.addEventListener('invalid',ev=>{for(let n=ev.target.parentElement;n&&n!==f;n=n.parentElement)if(n instanceof HTMLDetailsElement)n.open=true;},true);
  activeEditor.replaceChildren(asyncForm(f,async()=>{
   await privateCall('/admin/course',draft);await reloadAgenda([note('Curso guardado.','good')]);
  }));
 }
 const nav=e('div','actions');
 add(nav,btn('Nuevo curso',()=>load(emptyCourse()),'btn soft'));
 for(const c of courses)if(c.id)add(nav,onceButton('Editar '+c.title,async()=>{const r=await privateCall('/admin/course/'+encodeURIComponent(c.id));load(structuredClone(r.course||r));}));
 return add(container,nav,activeEditor);
}
function showAgenda(data){
 if(readHash()[0]!=='agenda')return;
 const services=(data.services||[]).filter(x=>x.active!==false),bookings=Array.isArray(data.bookings)?data.bookings:[];
 const board=panel('Próximas horas');
 add(board,bookings.length?add(e('div','stack'),...bookings.map(bookingCard)):e('p','muted','Todavía no hay reservas.'));
 const requests=Array.isArray(data.requests)?data.requests:[];
 const incoming=add(panel('Solicitudes de clientas','Una solicitud no bloquea el horario por sí sola.'),requests.length?add(e('div','stack'),...requests.map(requestCard)):e('p','muted','No hay solicitudes nuevas.'));
 const zone=e('div');zone.id='admin-result';zone.tabIndex=-1;zone.setAttribute('role','status');
 page.replaceChildren(hero('Panel privado','Agenda del estudio.',data.demo?'Entorno de prueba: utiliza solo datos ficticios.':'Gestiona solicitudes, abonos y matrículas desde un solo lugar.'),add(e('div','toolbar'),e('span','eyebrow','HORARIO AMERICA/SANTIAGO'),localPortal?btn('Cerrar sesión',()=>{adminToken='';paymentLinks.clear();studentLinks.clear();openRoute();},'btn ghost'):null),zone,add(e('div','grid'),appointmentForm(services,data.transfer||data.settings?.transfer),board,incoming,configuredList(data),courseManagement(data)));
}
async function inquiry(){
 const {services}=await api('/services');
 const p=panel('Solicita una hora','Enviaremos tu solicitud al estudio. No es una reserva confirmada y no debes transferir todavía.');
 if(!services?.length)return [hero('Atención','Solicita una hora.','El estudio confirma cada solicitud personalmente.'),add(p,note('No hay servicios disponibles en este momento.'))];
 const f=add(e('form','form'),options('Servicio','serviceId',services.map(s=>({id:s.id,label:s.name+' · '+money(s.priceCLP)}))),...contactFields(),options('Sede','city',cities,venue()),label('Fecha y hora sugeridas (opcional) · Chile','localStart','datetime-local'),tick('Acepto que el estudio me contacte por WhatsApp y me envíe recordatorios de esta hora.','whatsappConsent'),submit('Enviar solicitud'));
 add(p,asyncForm(f,async f=>{await api('/solicitud',{data:{...contactData(f),city:formValue(f,'city'),localStart:formValue(f,'localStart')||undefined}});p.replaceChildren(e('h2','','Solicitud recibida'),note('El estudio revisará tu solicitud. Tu hora y abono aún no están confirmados.','good'));}));
 return [hero('Atención','Solicita una hora.','Cuéntanos qué necesitas y el estudio revisará tu solicitud.'),add(e('div','narrow'),p)];
}
async function deposit(token,course=false){
 if(!token)return [add(panel('Enlace incompleto','Abre el enlace de abono que te compartió el estudio.'),link('Volver al inicio','/estudio/'))];
 const response=await api(course?'/pago-curso':'/abono',{token,header:'X-Booking-Token'});
 const b=response.booking||response.purchase;if(!b)throw new Error('Este enlace de abono no está disponible.');
 const p=panel(course?'Pago del curso':'Abono de tu hora');
 add(p,status(b.status||'pending'));if(response.demo)add(p,note('Demostración: no realices ninguna transferencia.'));
 if(['expired','cancelled'].includes(b.status))return [hero('Estudio','Abono no disponible.','Consulta directamente con el estudio para revisar otra opción.'),add(p,note('No realices la transferencia.'))];
 const amount=course?(b.priceCLP??b.amountCLP??b.depositCLP):b.depositCLP;
 add(p,e('p','amount',money(amount)),facts([['Servicio o curso',b.courseTitle||b.serviceName||b.title],['Fecha y hora · Chile',course?null:when(b.startAt)],['Valor total',!course&&b.amountCLP!==undefined?money(b.amountCLP):null],['Retenida hasta',b.status==='pending'&&b.expiresAt?when(b.expiresAt):null]]));
 if(['confirmed','paid','approved'].includes(b.status))add(p,note(course?'El estudio verificó tu pago. Usa el acceso de alumno que te comparta.':'Tu hora está confirmada.','good'));
 else add(p,transferView(b.transfer||response.transfer),e('p','muted','Después de transferir, envía el comprobante por el canal donde acordaste la atención. El estudio confirmará el pago tras revisarlo.'));
 return [hero('Reserva · Estudio',course?'Tu matrícula.':'Tu reserva.','Revisa el monto y estado antes de transferir.'),add(e('div','narrow'),p)];
}
async function academy(){
 const {courses,demo}=await api('/catalog');const cards=(courses||[]).map(c=>{
  const p=add(panel(c.title,c.description),facts([['Niveles',c.moduleCount],['Lecciones',c.lessonCount],['Valor',c.demo?'Muestra de la plataforma':money(c.priceCLP)]]));
  if(c.demo)add(p,note('Curso ficticio, sin acreditación profesional. Usa datos inventados como alumno@example.invalid; la demo no cobra ni envía correo.'));
  const f=add(e('form','form'),label('Tu nombre','name','text',{required:true,maxLength:140,autocomplete:'name'}),label('Tu correo','email','email',{required:true,maxLength:254,autocomplete:'email'}),submit(c.demo?'Solicitar acceso de prueba':'Solicitar matrícula'));
  return add(p,asyncForm(f,async(f,msg)=>{
   const r=await api('/purchase',{data:{courseId:c.id,name:formValue(f,'name'),email:formValue(f,'email')}});const x=r.purchase||r;
   const href=routeLink(r.studentUrl,'alumno',x.studentToken)||routeLink(r.paymentUrl,'pago-curso',x.token);msg.replaceChildren(note('Solicitud registrada.','good'));if(href)msg.append(link(r.studentUrl?'Entrar al curso':'Ver datos de pago',href,'btn'));
  }));
 });
 const student=add(panel('¿Ya tienes acceso?','Abre el enlace personal que te entregó el estudio. No compartas ese enlace. Para comprobar la vigencia de un diploma, usa su código de validación.'),demo?e('p','muted','En el entorno de prueba usa exclusivamente información inventada.'):null);
 return [hero('Academia','Aprende por etapas.','Lecciones, controles de progreso y un diploma al aprobar el examen final.'),add(e('div','grid'),...cards,student)];
}
function safeExternal(url){
 try{const u=new URL(url);return u.protocol==='https:'&&!u.username&&!u.password?u.href:null;}catch{return null;}
}
function quizView(q,token,text,final=false){
 if(!q)return null;
 const box=add(e('section','card'),e('h3','',q.title||text));
 if(final){box.id='final-check';box.tabIndex=-1;}
 if(q.passed)return add(box,note('Aprobado.','good'));
 if(q.locked&&!q.blocked)return add(box,e('p','muted','Se habilita cuando termines las etapas anteriores.'));
 if(final){
  const remain=q.attemptsRemaining??q.remainingAttempts;
  const limit=q.attemptLimit??q.maxAttempts??3;
  if(typeof remain==='number')add(box,e('p','muted','Intentos disponibles: '+remain+' de '+limit+'.'));
  if(!q.attemptId||!q.questions?.length){
   if(remain===0||q.blocked)return add(box,note('Agotaste los intentos disponibles. Pídele al estudio que revise tu caso.'));
   return add(box,e('p','muted','Las preguntas se ordenan al comenzar.'),onceButton((q.attemptsUsed??q.attempts??0)>0?'Nuevo intento':'Comenzar examen',async()=>{
    const r=await api('/learner/exam-start',{data:{},token});
    if(readHash()[0]==='alumno'){displayLearner(r.course,token);$('final-check')?.focus();}
   },'btn'));
  }
 }
 const f=e('form','form');add(f,e('p','muted','Puntaje mínimo: '+q.passPercent+'%.'));
 if(q.questions?.length)for(const v of q.questions){
  const set=add(e('fieldset'),e('legend','',v.prompt));v.options.forEach((option,i)=>{const input=e('input');input.type='radio';input.name=v.id;input.value=String(i);input.required=true;set.append(add(e('label','choice'),input,e('span','',option)));});f.append(set);
 }
 add(f,submit(final?'Enviar examen':'Enviar evaluación'));
 return add(box,asyncForm(f,async f=>{
  const answers=Object.fromEntries([...new FormData(f)].map(([id,v])=>[id,Number(v)]));
  const r=await api('/learner/quiz',{data:{quizId:q.id,answers,...final?{attemptId:q.attemptId}:{}},token});
  if(readHash()[0]==='alumno'){
   displayLearner(r.course,token,r.result||r.attempt);
   if(final)$('final-check')?.focus();
  }
 }));
}
function diplomaView(c,token){
 const p=panel('Diploma privado');
 const cert=c.certificate;
 if(!cert&&!c.completed)return add(p,e('p','muted','Se desbloquea al aprobar el examen final.'));
 if(!cert)return add(p,e('p','muted','Aprobaste el examen final. Emite tu diploma para guardarlo o imprimirlo.'),onceButton('Emitir diploma',async()=>{
  const r=await api('/learner/certificate',{data:{},token});displayLearner(r.course,token);
 },'btn'));
 if(cert.revoked)return add(p,note('Este diploma ya no está vigente.','error'));
 const online=new URL(validationPath,location.origin).href;
 const verifiedOn=link(online,validationPath,'validation-url');
 const d=add(e('section','diploma'),e('p','eyebrow',cert.demo?'Muestra · sin validez profesional':'Jacqueline Barraza · Academia'),e('h3','','Diploma de aprobación'),e('p','amount',cert.displayName),e('p','',cert.courseTitle),e('p','muted','Código de validación: '+String(cert.serial||'')),e('p','muted',when(cert.issuedAt)),add(e('p','muted'),e('span','','Comprueba el código en '),verifiedOn));
 return add(p,d,add(e('div','actions no-print'),btn('Imprimir diploma',()=>window.print()),copyAction(cert.serial,'Copiar código de validación')),e('p','muted','El diploma solo aparece en tu cuenta. La consulta pública no muestra tu nombre ni el documento.'));
}
const demoClips=new Map([
 ['consulta-objetivos','/demo-media/consulta-objetivos.mp4'],
 ['privacidad-fotos','/demo-media/privacidad-fotos.mp4'],
]);
function playableDemo(course,lesson){
 if(!localPortal||!course.demo||course.id!=='demo-consulta'||!demoClips.has(lesson.id))return null;
 const video=e('video','sample-video');video.controls=true;video.playsInline=true;
 video.preload='metadata';video.src=demoClips.get(lesson.id);
 video.setAttribute('aria-label',lesson.title+' · video de muestra sin audio');
 return add(e('figure','sample-clip'),video,e('figcaption','muted','Video de muestra sin audio. La lección escrita está arriba.'));
}
function displayLearner(c,token,result){
 if(!c||readHash()[0]!=='alumno')return;
 const count=(c.modules||[]).filter(x=>x.passed).length,total=c.modules?.length||0;
 const bar=e('div','progress');bar.setAttribute('role','progressbar');bar.setAttribute('aria-label','Niveles aprobados');bar.setAttribute('aria-valuenow',count);bar.setAttribute('aria-valuemax',total||1);const fill=e('span');fill.style.width=(total?100*count/total:0)+'%';bar.append(fill);
 const feedback=result?note(result.passed?'Evaluación aprobada.':'No alcanzaste el mínimo. Revisa el contenido y vuelve a intentar.',result.passed?'good':''):null;
 const curriculum=add(panel('Tu avance',count+' de '+total+' niveles aprobados.'),bar,feedback);
 for(const m of c.modules||[]){
  const section=add(e('section','card'),e('h3','',m.title));
  if(m.locked)section.append(e('p','muted','Completa el nivel anterior para acceder.'));
  else{
   for(const l of m.lessons||[]){
    const d=add(e('details','opened'),e('summary','',l.title+(l.completed?' · Completada':'')));
    if(l.locked)d.append(e('p','muted','Completa la lección anterior.'));
    else{
     if(l.body)d.append(e('p','',l.body));const video=safeExternal(l.mediaUrl);
     if(video){const a=link('Ver material de la lección',video);a.target='_blank';a.rel='noopener noreferrer';d.append(a);}
     else add(d,playableDemo(c,l));
     if(!l.completed){d.open=true;d.append(onceButton('Marcar lección como completada',async()=>{const r=await api('/learner/lesson',{data:{lessonId:l.id},token});displayLearner(r.course,token);},'btn'));}
    }
    section.append(d);
   }
   add(section,quizView(m.quiz,token,'Control del nivel'));
  }
  curriculum.append(section);
 }
 add(curriculum,quizView(c.finalExam,token,'Examen final',true));
 page.replaceChildren(hero(c.demo?'Academia · Muestra':'Academia · Alumno',c.title,c.description),add(e('div','grid'),curriculum,diplomaView(c,token)));
}
function verifier(){
 const p=panel('Consulta de código','Escribe el número de serie impreso en el diploma. Verás su estado, curso y fecha; nunca el documento ni los datos de la persona.');
 const f=add(e('form','form'),label('Código de validación','serial','text',{required:true,maxLength:80,autocomplete:'off',autocapitalize:'characters',spellcheck:false,placeholder:'Código impreso en el diploma'}),submit('Consultar código'));
 return [hero('Academia · Registro','Códigos de validación.','Comprueba la vigencia de un diploma de la academia sin exponer información personal.'),add(e('div','narrow'),add(p,asyncForm(f,async(f,result)=>{
  const serial=formValue(f,'serial').trim().toUpperCase();
  if(!serial||!/^JB[A-F0-9]{20}$/.test(serial.replace(/[\s-]/g,'')))throw new Error('Ingresa el número de serie tal como aparece en el diploma.');
  let c,demo=false;
  try{const r=await api('/verify',{token:serial,header:'X-Certificate-Serial'});c=r.certificate||r.verification||r;demo=r.demo===true||c.demo===true;}
  catch(err){if(err.status===404){result.replaceChildren(note('No encontramos un diploma vigente con ese código.'));return;}throw err;}
  if(c?.status==='revoked'){result.replaceChildren(note('Este código corresponde a un diploma revocado.','error'),facts([['Curso',c.courseTitle],['Fecha de emisión',when(c.issuedAt)]]));return;}
  if(!c?.valid&&c?.status!=='valid'&&c?.status!=='vigente'){result.replaceChildren(note('No encontramos un diploma vigente con ese código.'));return;}
  result.replaceChildren(note(demo?'Código de muestra válido. Sin acreditación profesional.':'Código válido.','good'),facts([['Curso',c.courseTitle||c.course],['Fecha de emisión',when(c.issuedAt||c.date)]]));
 })))];
}
async function openRoute(){
 const serial=++active,[key,token]=readHash();
 for(const a of document.querySelectorAll('.mast nav a')){if(a.hash==='#'+key)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');}
 page.replaceChildren(e('p','panel','Cargando el estudio…'));
 try{
  let output;
  if(key==='home')output=home();
  else if(key==='agenda'){
   try{
    const r=await privateCall('/admin');
    if(serial===active)showAgenda(r);
    return;
   }catch(err){
    if(err.status!==401&&!String(err.message).includes('conectar'))throw err;
    if(adminToken)adminToken='';
   }
   output=[hero('Panel privado','Agenda del estudio.','Reserva y confirma horas, administra abonos y revisa matrículas.'),add(e('div','narrow'),loginAdmin())];
  }else if(key==='solicitud')output=await inquiry();
  else if(key==='abono'||key==='pago-curso')output=await deposit(token,key==='pago-curso');
  else if(key==='academia')output=await academy();
  else if(key==='alumno'){
   if(!token)output=[hero('Academia','Acceso de alumno.','Abre el enlace personal que te compartió el estudio.')];
   else{const r=await api('/learner',{token});if(serial===active)displayLearner(r.course,token);return;}
  }else if(key==='verificar')output=verifier();
  if(serial===active&&output)page.replaceChildren(...output);
 }catch(err){
  if(serial!==active)return;
  if(key==='agenda'&&err.status===401){adminToken='';paymentLinks.clear();studentLinks.clear();openRoute();return;}
  const p=panel(key==='verificar'?'No se pudo verificar':'No se pudo abrir esta sección');
  page.replaceChildren(add(p,note(err.message,'error'),link('Volver al inicio','/estudio/')));
 }
}
window.addEventListener('hashchange',()=>{if(location.hash==='#contenido'){page.focus();return;}openRoute();window.scrollTo(0,0);});
openRoute();
