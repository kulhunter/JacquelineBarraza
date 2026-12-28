#!/usr/bin/env node
/** Static, noindex editorial review. Output is an overlay for the preview base root. */
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {join,resolve,dirname,relative,sep} from 'node:path';
import {fileURLToPath} from 'node:url';

const args=process.argv.slice(2),opt={};
if(args.includes('--help')){console.log('node render-blog-preview.mjs [--out /tmp/jb-blog-preview] [--base /JacquelineBarraza/prueba/] [--source ./blog-drafts]');process.exit(0);}
for(let i=0;i<args.length;i+=2){
 if(!['--out','--base','--source'].includes(args[i])||!args[i+1]||args[i+1].startsWith('--')||opt[args[i]])throw Error('Argumento inválido. Usa --help.');
 opt[args[i]]=args[i+1];
}
const source=resolve(opt['--source']??join(dirname(fileURLToPath(import.meta.url)),'blog-drafts'));
const out=resolve(opt['--out']??'/tmp/jb-blog-preview');
const rawBase=opt['--base']??'/JacquelineBarraza/prueba/';
if(!/^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]*\/?$/.test(rawBase)||rawBase.includes('//'))throw Error('Ruta base inválida.');
const base=rawBase.endsWith('/')?rawBase:rawBase+'/';
const sr=relative(source,out);
if(out===dirname(out)||out==='/tmp'||sr===''||(!sr.startsWith('..'+sep)&&sr!=='..'&&resolve(source,sr)===out&&sr[0]!==sep))throw Error('La ruta de salida debe ser dedicada y ajena a la fuente.');
const sources=['local.md','criterio.md','informativos.md','academia-concursos.md'];
const categoryLabels={
 local:['01','Decidir, cotizar y agendar','Mayor cercanía a una consulta real. Priorizar tras verificar oferta y condiciones.'],
 criterio:['02','Comparar especialistas y propuestas','Ayuda a decidir y reduce incertidumbre antes de solicitar hora.'],
 informativos:['03','Diseño de cejas, imágenes y vocabulario','Útil como apoyo. Consolidar intenciones repetidas antes de indexar.'],
 academia:['04','Cursos, evaluación y diplomas','La intención depende de que exista un programa real, no solo un prototipo.'],
 concursos:['05','Concursos y credenciales','Son búsquedas principalmente informativas; no equivalen a matrículas.']
};
const duplicates={
 'portafolio':['como-leer-portafolio-microblading','leer-variedad-portafolio-microblading','revisar-portafolio-cejas-santiago'],
 'antes/después':['comparar-fotos-antes-despues-cejas','comparar-fotos-antes-y-despues-cejas'],
 'resultado reciente/cicatrizado':['fotos-mismo-dia-seguimiento-micropigmentacion','resultado-cicatrizado-cejas-que-mirar'],
 'preparar referencias':['preparar-referencias-evaluacion-cejas','preparar-referencias-de-cejas','referencias-cejas-distintas-adaptar-estilo'],
 'leer reseñas':['leer-resenas-micropigmentacion','como-leer-resenas-de-microblading'],
 'comparar cotizaciones':['comparar-presupuestos-micropigmentacion','comparar-propuestas-cejas-con-criterio','cotizar-microblading-providencia'],
 'revisar antes de abonar':['antes-de-transferir-abono-micropigmentacion','comprobar-datos-abono-cita-cejas'],
 'trabajo previo':['evaluacion-micropigmentacion-trabajo-anterior','consultar-cejas-trabajo-anterior-antofagasta'],
 'fotografías y privacidad':['permiso-fotografias-portafolio-cejas','fotos-de-cejas-consentimiento-y-privacidad'],
 'verificar alcance de un premio':['premios-microblading-como-interpretarlos','verificar-premio-microblading-fase-categoria'],
 'agendar una jornada en Antofagasta':['pedir-hora-cejas-viaje-antofagasta','cita-cejas-antofagasta-turnos']
};
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const genuineHosts=new Set(['www.wulop.com','wulop.com','www.sernac.cl','www.red.cl','www.fda.gov','www.nj.gov']);
const internalPaths=new Set(['/','/microblading-santiago/','/microblading-antofagasta/','/estudio/','/agendar/','/academia/','/cursos/','/productos/','/certificaciones/','/verificar/','/santiago/','/antofagasta/','/blog/']);
function safeHref(value){
 if(value.startsWith('/')&&!value.startsWith('//')){
  const u=new URL(value,'https://preview.invalid');
  if(u.origin!=='https://preview.invalid')return null;
  if(u.pathname==='/privacidad/')return base+'blog/#privacidad-preview';
  if(u.pathname==='/estudio/'&&u.hash==='#solicitud')u.pathname='/agendar/';
  if(!internalPaths.has(u.pathname))throw Error('Destino editorial no reconocido: '+value);
  return base+u.pathname.slice(1)+u.search+u.hash;
 }
 let u;try{u=new URL(value);}catch{return null;}
 if(u.protocol!=='https:'||u.username||u.password||u.port||!genuineHosts.has(u.hostname))return null;
 return u.href;
}
function inline(str){
 let html='',curr=0;
 const rx=/\[([^\]\n]{1,200})\]\(([^)\s]+)\)|\*\*([^*\n]+)\*\*/g;
 for(const m of str.matchAll(rx)){
  html+=esc(str.slice(curr,m.index));curr=m.index+m[0].length;
  if(m[3]){html+='<strong>'+esc(m[3])+'</strong>';continue;}
  const url=safeHref(m[2]);
  html+=url?`<a href="${esc(url)}"${url.startsWith('https:')?' rel="noopener noreferrer"':''}>${esc(m[1])}</a>`:esc(m[1]);
 }
 return html+esc(str.slice(curr));
}
function blocks(body){return body.trim().split(/\r?\n\s*\r?\n/).filter(Boolean).map(x=>'<p>'+inline(x.replace(/\r?\n/g,' '))+'</p>').join('\n');}
const cards=[];
const normalize=s=>s.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
for(const f of sources){
 const raw=await readFile(join(source,f),'utf8');
 const sections=[...raw.matchAll(/^## ([^\n]+)\r?\n([\s\S]*?)(?=^## |(?![\s\S]))/gm)];
 for(const [,header,data] of sections){
  const title=header.replace(/^\d+\s*·\s*/,'').trim();
  let slug='',intent='',cta='';
  const body=[];
  for(const line of data.split(/\r?\n/)){
   const meta=line.trim().replace(/^[-*]\s+/,'').replaceAll('**','');
   const field=meta.match(/^(slug|intención|cta|siguiente paso):\s*(.*?)\s*$/i);
   if(!field){body.push(line);continue;}
   const k=normalize(field[1]),v=field[2];
   if(k==='slug'){if(slug)throw Error('Slug repetido en '+title);slug=v;}
   else if(k==='intencion'){if(intent)throw Error('Intención repetida en '+title);intent=v;}
   else {if(cta)throw Error('CTA repetido en '+title);cta=v;}
  }
  const txt=body.join('\n').trim();
  if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)||slug.length>95||!title||!intent||!cta||txt.length<500)throw Error('Artículo incompleto: '+title);
  if (/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b|\+56[\s-]*\d(?:[\s-]*\d){8}|\b\d{7,8}-[\dk]\b|\b(?:rut|cuenta corriente|cuenta vista)\s*[:#]\s*\d/i.test(title+' '+txt))throw Error('Posible dato personal o bancario: '+slug);
  if (/jacqueline[^.\n]{0,100}\b(?:gan[oó]|campeona|\d(?:\.er|\.º|º)\s*lugar)/i.test(title+' '+txt))throw Error('Afirmación de premio sin verificación: '+slug);
  const cat=f==='academia-concursos.md'?(/wulop|puntajes-concurso|congreso-demostracion|verificar-premio/.test(slug)?'concursos':'academia'):f.replace('.md','');
  const flags=[];
  if(/cicatriz|piel|tatuaje|contraindicaci|riesgo|salud|fda|procedimient/i.test(title+' '+txt))flags.push('Revisión de lenguaje y alcance: no ofrece diagnóstico, instrucciones clínicas ni promesas de resultado.');
  if(/wulop|winart|premi|podio|campeon|acredit|diploma/i.test(title+' '+txt))flags.push('Verificar emisor, fase, categoría y documentos antes de afirmar premios o acreditaciones.');
  if(/abono|pag[oa]|transf[ei]r|sernac/i.test(title+' '+txt))flags.push('Validar condiciones y flujo de abono con Jacqueline; no incluir datos bancarios en la vista previa.');
  const overlap=Object.entries(duplicates).filter(([,items])=>items.includes(slug)).map(([name])=>name);
  cards.push({title,slug,intent,cta,txt,cat,flags,overlap});
 }
}
if(cards.length!==50||new Set(cards.map(a=>a.slug)).size!==50||new Set(cards.map(a=>normalize(a.title))).size!==50)throw Error('El paquete debe contener exactamente 50 slugs y títulos distintos.');
const findSlug=slug=>cards.find(x=>x.slug===slug);
for(const group of Object.values(duplicates)) for(const slug of group) if(!findSlug(slug))throw Error('Referencia de duplicado sin artículo: '+slug);
const nIntents=new Set(cards.map(c=>normalize(c.intent))).size;
if(nIntents!==50)throw Error('Hay intenciones editoriales idénticas. Revisa el archivo de origen.');
const pathOf=c=>base+'blog/'+c.slug+'/';
const link=(href,title)=>`<a href="${esc(href)}">${esc(title)}</a>`;
function page(title,html,index=false){
 return `<!doctype html>
<html lang="es-CL"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · borrador editorial · Jacqueline Barraza</title><meta name="robots" content="noindex,nofollow,noarchive"><meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'">
<link rel="stylesheet" href="${base}blog-preview.css"></head>
<body><a class="skip" href="#contenido">Saltar al contenido</a>
<header class="top"><div class="wrap"><p class="brand">Jacqueline Barraza <span>· revisión editorial</span></p><nav aria-label="Navegación">${link(base,'Inicio')} ${link(base+'blog/','Borradores')} ${link(base+'cursos/','Academia')} ${link(base+'agendar/','Agenda demo')}</nav></div></header>
<main id="contenido" class="wrap ${index?'index':'article'}">
<p class="eyebrow">BORRADOR EDITORIAL · NO INDEXAR</p>
<h1>${esc(title)}</h1>${html}</main>
<footer><div class="wrap">Demostración por enlace, sin cobro ni registro de datos. No es una página comercial final. ${link(base+'blog/','Volver al índice')}</div></footer>
</body></html>
`;
}
const indexBody=`<p class="intro">50 textos para revisión. Ninguno está aprobado para indexación. Lee primero las guías que ayudan a tomar una decisión, cotizar o solicitar una evaluación.</p>
<nav class="jumplinks" aria-label="Temas">${Object.entries(categoryLabels).map(([k,[,v]])=>link('#'+k,v)).join(' ')} ${link('#auditoria','Cruces de intención')}</nav>
${Object.entries(categoryLabels).map(([k,[n,title,desc]])=>`<section class="group" id="${k}"><p class="eyebrow">Prioridad ${n}</p><h2>${esc(title)}</h2><p>${esc(desc)}</p><ul>${cards.filter(c=>c.cat===k).map(c=>`<li>${link(pathOf(c),c.title)}<small>${esc(c.intent)}</small></li>`).join('')}</ul></section>`).join('')}
<section class="group audit" id="auditoria"><h2>Cruces de intención: no publicar ambos por defecto</h2><p>Se validaron 50 slugs, títulos e intenciones declaradas sin repeticiones exactas. Aun así, estas búsquedas pueden competir entre sí. Fusiona los mejores ejemplos o demuestra que atienden decisiones distintas.</p><dl>
${Object.entries(duplicates).map(([name,ids])=>`<dt>${esc(name)}</dt><dd>${ids.map(id=>link(pathOf(findSlug(id)),findSlug(id).title)).join(' · ')}</dd>`).join('')}
</dl></section><section class="group" id="privacidad-preview"><h2>Privacidad de esta vista</h2><p>No hay formularios ni recopilación de datos en el preview. El borrador de privacidad no reemplaza los términos ni la política que debe publicar el estudio antes de aceptar datos o imágenes.</p></section>`;
const css=`:root{color:#2f2428;background:#fbf6f0;font:16px/1.65 system-ui,sans-serif}*{box-sizing:border-box}body{margin:0}.wrap{max-width:68rem;margin:auto;padding-inline:clamp(1rem,4vw,2rem)}.top{background:#3d2933;color:#fff9f3}.top .wrap{display:flex;align-items:center;justify-content:space-between;gap:1rem;flex-wrap:wrap;padding-block:1rem}.top p{margin:0;font-weight:800}.top a{color:#fff9f3}.top nav,.jumplinks{display:flex;gap:.7rem 1rem;flex-wrap:wrap}.top nav a,.jumplinks a{line-height:2.6}.brand span{font-weight:400}.eyebrow{color:#853f56;font-size:.77rem;font-weight:850;letter-spacing:.08em}main{padding-block:clamp(1.7rem,5vw,4.2rem)}h1,h2{line-height:1.12;font-family:Georgia,serif;margin:0 0 1rem}h1{font-size:clamp(2.15rem,7vw,4rem);letter-spacing:-.03em}h2{font-size:clamp(1.5rem,4vw,2.1rem)}a{color:#813149;text-underline-offset:.18em;overflow-wrap:anywhere}a:focus-visible{outline:3px solid #ac6452;outline-offset:3px}.skip{position:absolute;left:-9999px}.skip:focus{left:1rem;top:1rem;background:#fff;padding:.5rem;z-index:3}.intro,.intent{max-width:66ch}.group{border-top:1px solid #d9c7cb;margin-top:2rem;padding-top:1.25rem}.group:first-of-type{margin-top:1.3rem}.group ul{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,18rem),1fr));gap:.6rem}.group li{background:#fffaf5;border:1px solid #eadadf;border-radius:.55rem;padding:.75rem}.group li a{font-weight:690}.group small{display:block;color:#5e4950;margin-top:.24rem}.article{max-width:48rem}.body{font-size:1.075rem}.notes{background:#f5e8e3;border-left:4px solid #9f5062;padding:.75rem 1rem;margin:1.35rem 0}.notes ul{padding-left:1.1rem;margin:0}.notes h2{font-family:system-ui,sans-serif;font-size:1rem;margin-bottom:.35rem}.next{border-top:1px solid #d9c7cb;margin-top:1.5rem;padding:1rem 0}.audit dt{font-weight:800;margin-top:.6rem}.audit dd{margin-left:0}footer{background:#eee0d9;padding:1rem 0;color:#4e3c43;font-size:.9rem}`;

const files=new Map([['blog-preview.css',css],['blog/index.html',page('Borradores del blog',indexBody,true)]]);
for(const c of cards){
 const alerts=[...c.flags,...c.overlap.map(x=>'Intención cercana a otros textos: '+x+'. Considerar fusión antes de publicar.')];
 const body=`<p class="intent"><strong>Intención:</strong> ${esc(c.intent)}</p>
 ${alerts.length?`<aside class="notes"><h2>Antes de aprobar este borrador</h2><ul>${alerts.map(x=>'<li>'+esc(x)+'</li>').join('')}</ul></aside>`:''}
 <article class="body">${blocks(c.txt)}</article><div class="next"><strong>Siguiente paso (enlace de demo):</strong> ${inline(c.cta)}</div>`;
 files.set('blog/'+c.slug+'/index.html',page(c.title,body));
}
for(const [name,html] of files){
 if(name.endsWith('.html')){
  if(!html.includes('noindex,nofollow,noarchive')||/<(?:script|iframe|object|embed|form|input|textarea|img|base)\b|\s+on[a-z]+=/i.test(html))throw Error('Salida editorial insegura: '+name);
  for(const [,url] of html.matchAll(/href="([^"]+)"/g)){
   if(url.startsWith(base+'blog/')){
    const dir=url.split(/[?#]/)[0].slice(base.length);
    if(!files.has(dir+'index.html'))throw Error('Enlace editorial roto: '+url);
   }
  }
 }
 const target=join(out,name);
 await mkdir(dirname(target),{recursive:true});
 await writeFile(target,html);
}
console.log(`50 borradores, índice, estilado y auditoría de ${Object.keys(duplicates).length} cruces · ${base}blog/ · ${out}`);
