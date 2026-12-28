#!/usr/bin/env node
/**
 * Static, inert GitHub Pages preview. The output folder is the CONTENTS of the
 * public URL supplied via --base (not a mirror of the leading URL directories).
 * node build-preview.mjs --out /tmp/jb-pages --base /JacquelineBarraza/prueba/
 */
import { access, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log('Usage: node build-preview.mjs [--out /tmp/jb-pages] [--base /JacquelineBarraza/prueba/] [--source ./public]');
  process.exit(0);
}
const opt = {};
for (let i=0;i<args.length;i+=2) {
  if (!['--out','--base','--source','--blog-overlay'].includes(args[i]) || !args[i+1] || args[i+1].startsWith('--') || opt[args[i]]) throw Error('Argumentos inválidos. Usa --help.');
  opt[args[i]]=args[i+1];
}
const out = resolve(opt['--out'] ?? '/tmp/jb-pages');
const blogOverlay=opt['--blog-overlay']?resolve(opt['--blog-overlay']):null;
const source = resolve(opt['--source'] ?? join(dirname(fileURLToPath(import.meta.url)), 'public'));
const rawBase = opt['--base'] ?? '/JacquelineBarraza/prueba/';
if (!/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]*\/?$/.test(rawBase) || rawBase.includes('//')) throw Error('Base inválida: usa una ruta absoluta sin URL, parámetros ni fragmentos.');
const base = rawBase.endsWith('/') ? rawBase : rawBase+'/';
const outsideSource = relative(source,out);
if (!outsideSource.startsWith('..'+sep) && !isAbsolute(outsideSource)) throw Error('La salida no puede estar en la fuente.');
if (out === dirname(out) || out === '/tmp') throw Error('Usa una carpeta de salida dedicada.');
const origin = 'https://jacquelinebarraza.cl';
const bannerText = 'Demostración: no recibe datos, no reserva horas y no realiza cobros.';
const esc = str => String(str).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const decodeAttr = s => s.replaceAll('&amp;','&');
const files = new Map();
function file(p,s) {
  if (files.has(p)) throw Error('Archivo repetido: '+p);
  files.set(p,s);
}
const fixedAttrs = 'default-src \'none\'; img-src \'self\'; style-src \'self\'; connect-src \'none\'; base-uri \'none\'; form-action \'none\'; object-src \'none\'';
const csp = `<meta http-equiv="Content-Security-Policy" content="${fixedAttrs}">`;
const noindex = '<meta name="robots" content="noindex,nofollow,noarchive"><meta name="referrer" content="no-referrer">';
const previewCss = `<link rel="stylesheet" href="${base}preview.css">`;
const banner = `<aside class="preview-banner" aria-label="Modo demostración"><p>${bannerText}</p></aside>`;
const href = route => base + (route ? route+'/' : '');
const a = (route,title,style='pill')=>`<a class="${style}" href="${href(route)}">${esc(title)}</a>`;
const htmlPath = route => (route ? route+'/' : '')+'index.html';
const productionHost = new Set(['jacquelinebarraza.cl','www.jacquelinebarraza.cl']);
const forbidden = new Set(['api','app.js','worker.mjs','local.mjs','studio.mjs']);
function toPreview(value,attr) {
  if (!value || value.startsWith('#')) return value;
  const p = new URL(value.startsWith('//')?'https:'+value:value,origin+'/');
  if (!['http:','https:'].includes(p.protocol)) {
    if (attr==='href'&&['mailto:','tel:'].includes(p.protocol))return value;
    throw Error('URL no permitida: '+value);
  }
  if (!productionHost.has(p.hostname)) {
    if(attr==='href')return value;
    throw Error('Recurso externo no permitido en el preview: '+value);
  }
  if (p.pathname.slice(1).split('/').some(part=>forbidden.has(part.toLowerCase()))) throw Error('Recurso interno privado: '+value);
  if (p.pathname==='/estudio' || p.pathname==='/estudio/') {
    if (p.hash==='#solicitud' || p.hash==='#agenda') p.pathname='/agendar/';
    else if (p.hash==='#academia') p.pathname='/academia/';
    else if (p.hash==='#verificar') p.pathname='/codigos-de-validacion/';
  }
  return base+p.pathname.slice(1)+p.search+p.hash;
}
async function sourceHtml(name) {
  let html=await readFile(join(source,name),'utf8');
  html=html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi,'')
    .replace(/<link\b(?=[^>]*\brel\s*=\s*["']?canonical\b)[^>]*>/gi,'')
    .replace(/<meta\b(?=[^>]*\b(?:name|property)\s*=\s*["'](?:robots|referrer|og:url|og:image)["'])[^>]*>/gi,'')
    .replace(/<section\b[^>]*\baria-label=["']Reconocimientos["'][^>]*>[\s\S]*?<\/section\s*>/gi,'')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi,'')
    .replace(/\b(href|src)\s*=\s*(["'])([^"']*)\2/gi,(_,attr,q,url)=>attr+'='+q+esc(toPreview(decodeAttr(url),attr.toLowerCase()))+q);
  if(!/<head>/i.test(html)||!/<body(?:\s[^>]*)?>/i.test(html))throw Error('Falta estructura HTML: '+name);
  return html.replace(/<head>/i,'<head>'+csp+noindex+previewCss)
    .replace(/<body(?:\s[^>]*)?>/i,m=>m+banner)
    .replace(/<\/footer>/i,`<nav class="preview-footer wrap" aria-label="Secciones de prueba">${a('cursos','Cursos','text-link')} ${a('productos','Productos','text-link')} ${a('certificaciones','Certificaciones','text-link')} ${a('premios','Certámenes','text-link')} ${a('blog','Blog','text-link')} ${a('codigos-de-validacion','Validar código','text-link')} ${a('agendar','Agenda','text-link')}</nav></footer>`);
}
function page(title,eyebrow,description,content) {
  return `<!doctype html>
<html lang="es-CL"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · Jacqueline Barraza · Demo</title>${csp}${noindex}
<link rel="stylesheet" href="${base}marketing.css">${previewCss}</head>
<body>${banner}<a class="skip" href="#contenido">Saltar al contenido</a>
<header class="top"><div class="wrap top-inner">
<a class="brand" href="${base}" aria-label="Jacqueline Barraza, inicio"><span class="brand-badge" aria-hidden="true">JB</span><span><span class="brand-text">Jacqueline Barraza</span><span class="brand-role">Estudio y academia</span></span></a>
<nav class="main-nav" aria-label="Navegación principal">${a('estudio','Estudio','text-link')} ${a('academia','Academia','text-link')} ${a('agendar','Agenda','text-link')}</nav></div></header>
<main id="contenido" class="wrap preview-main">
<p class="eyebrow">${esc(eyebrow)}</p><h1>${esc(title)}</h1><p class="lead">${esc(description)}</p>
${content}</main>
<footer class="footer"><nav class="wrap preview-footer" aria-label="Secciones de prueba">${a('','Inicio','text-link')} ${a('santiago','Santiago','text-link')} ${a('antofagasta','Antofagasta','text-link')} ${a('cursos','Cursos','text-link')} ${a('productos','Productos','text-link')} ${a('certificaciones','Certificaciones','text-link')} ${a('premios','Certámenes','text-link')} ${a('blog','Blog','text-link')} ${a('codigos-de-validacion','Validar código','text-link')} ${a('verificar','Verificación','text-link')}</nav></footer></body></html>
`;
}
const card=(title,body)=>`<article class="treatment preview-card"><h2>${esc(title)}</h2>${body}</article>`;
const p=str=>`<p>${esc(str)}</p>`;
const cards=(...xs)=>`<div class="split preview-cards">${xs.join('')}</div>`;
const step=(title,body)=>`<details><summary>${esc(title)}</summary>${p(body)}</details>`;

file(htmlPath(''),await sourceHtml('home.html'));
for (const city of ['santiago','antofagasta']) {
  const html = await sourceHtml(city+'.html');
  file(htmlPath(city),html);
  file(htmlPath('microblading-'+city),html);
}
file(htmlPath('estudio'),page('Estudio y academia','Portal · Vista de demostración',
  'Explora los ejemplos. Esta vista no conecta el sistema de agenda, alumnos ni pagos.',
  cards(card('Agenda móvil',p('Ve el recorrido de una reserva y el estado del abono con datos ficticios.')+a('agendar','Ver agenda')),
    card('Academia',p('Revisa cómo se organizan los módulos, evaluaciones y verificación de diplomas.')+a('academia','Ver academia')))));
file(htmlPath('agendar'),page('Agenda de citas','Estudio · Ejemplo sin datos reales',
  'En el sistema real, Jacqueline debe revisar el horario y verificar la transferencia para confirmar. Aquí no es posible enviar una solicitud ni pagar.',
  `<section id="solicitud" class="preview-section"><h2>Así se verá una reserva</h2>${cards(
    card('01 · Solicitud',p('Ejemplo de clienta: Persona de demostración. Servicio: evaluación de cejas. Sede de ejemplo: Santiago. No se pide teléfono ni correo.')),
    card('02 · Abono pendiente',p('El enlace de abono muestra el importe y permite copiar los datos autorizados. Esta pantalla no incluye datos bancarios.')),
    card('03 · Hora confirmada',p('Solo después de verificar el ingreso. Los recordatorios no se envían en esta demostración.'))
  )}</section>`));
file(htmlPath('academia'),page('Academia','Formación · Vista de demostración',
  'Curso de 20 videos cortos, uno por capítulo. No hay cursos reales a la venta en esta página de prueba.',
  '<section class="preview-section" id="academia"><h2>De la primera lección al examen</h2><div class="faqs">'+
   step('01 · Avanza capítulo a capítulo','Cada video termina con una prueba. El siguiente capítulo se habilita al aprobar la prueba anterior.')+
   step('02 · Rinde el examen final','Se habilita después de aprobar los 20 capítulos. Los intentos combinan preguntas de un banco en otro orden; tres intentos por ciclo, con reapertura por la academia.')+
   step('03 · Obtén tu diploma en privado','Si apruebas, puedes imprimirlo desde tu cuenta. No existe galería pública de diplomas.')+
   '</div><div class="actions">'+a('cursos','Ver cursos')+a('codigos-de-validacion','Validar por código','text-link')+'</div></section>'));
for (const [route,name] of [['cursos','cursos.html'],['productos','productos.html'],['certificaciones','certificaciones.html'],['premios','premios.html'],['privacidad','privacidad.html']]){
  file(htmlPath(route),await sourceHtml(name));
}
const verification=page('Validar código de certificación','Academia · Vista de demostración',
  'Cuando el sistema esté habilitado podrás ingresar el número de serie impreso para consultar el estado, el curso y la fecha de emisión. No se mostrará el diploma ni datos de la alumna.',
  '<section class="preview-section" id="verificar">'+card('Cómo se verá el resultado',p('Estado: vigente, revocado o no encontrado. Se identifica el curso y la fecha cuando corresponde. En esta maqueta la consulta no está conectada y no hay códigos reales.'))+'</section>');
file(htmlPath('codigos-de-validacion'),verification);
file(htmlPath('verificar'),verification);
if(blogOverlay){
  const safeFiles=await readdir(join(blogOverlay,'blog'),{withFileTypes:true});
  for(const a of safeFiles){
    if(a.isFile()&&a.name==='index.html')file('blog/index.html',await readFile(join(blogOverlay,'blog',a.name),'utf8'));
    else if(a.isDirectory()&&/^[a-z0-9-]{1,100}$/.test(a.name))file('blog/'+a.name+'/index.html',await readFile(join(blogOverlay,'blog',a.name,'index.html'),'utf8'));
    else throw Error('Archivo no esperado del blog: '+a.name);
  }
  file('blog-preview.css',await readFile(join(blogOverlay,'blog-preview.css'),'utf8'));
}else file(htmlPath('blog'),page('Blog','Guías en revisión','Hay un inventario editorial priorizado después de la investigación.',p('Los artículos se revisan y publican sin indexación como parte de la maqueta.')));
const authoredCss=await readFile(join(source,'marketing.css'),'utf8');
if (/@import|url\s*\(/i.test(authoredCss))throw Error('Revisa recursos externos o rutas de marketing.css antes de copiarlos.');
file('marketing.css',authoredCss);
file('trayectoria.css',await readFile(join(source,'trayectoria.css'),'utf8'));
file('preview.css',`.preview-banner{display:block;background:#432835;color:#fff9f2;text-align:center;padding:.6rem 1rem}
.preview-banner p{margin:0;font:600 .9rem/1.4 system-ui,sans-serif}
.preview-main{padding-block:clamp(2rem,7vw,5rem);min-height:65vh}.preview-main .lead{max-width:60ch}
.preview-section,.preview-cards{margin-top:2rem}.preview-card h2{font-size:clamp(1.5rem,3vw,2.2rem)}
.preview-footer{display:flex;flex-wrap:wrap;gap:1rem;padding-block:1rem}.preview-footer a{min-height:2.7rem}
`);
file('assets/jb/jacqueline.webp',await readFile(join(source,'assets/jb/jacqueline.webp')));
file('.nojekyll','');

function destination(link,current) {
  const currentPath=base+current.replace(/index\.html$/,'');
  const u=new URL(decodeAttr(link),'https://preview.invalid'+currentPath);
  if (u.origin!=='https://preview.invalid')return;
  if (!u.pathname.startsWith(base))throw Error(current+' sale de la base con '+link);
  const r=u.pathname.slice(base.length);
  const path=files.has(r)?r:(r.endsWith('/')||!r?r+'index.html':r+'/index.html');
  if (!files.has(path))throw Error(current+' → no existe '+link);
  if (u.hash && path.endsWith('.html')) {
    const anchor=decodeURIComponent(u.hash.slice(1));
    const ids=[...files.get(path).matchAll(/\bid=(["'])([^"']+)\1/gi)].map(m=>m[2]);
    if (!ids.includes(anchor))throw Error(current+' → no existe el ancla '+link);
  }
}
for(const [name,html] of files) if(name.endsWith('.html')) {
  if (/<(?:script|iframe|object|embed|form|input|textarea|select|base)\b|\son[a-z]+=|\brel\s*=\s*["']canonical|name="robots"[^>]+index,follow/i.test(html))throw Error('HTML no permitido: '+name);
  const refs=[...html.matchAll(/\b(?:href|src)\s*=\s*(["'])([^"']+)\1/gi)];
  for(const [, ,link] of refs)destination(link,name);
}
async function ensureDedicated(path,prefix='') {
  try { await access(path); }
  catch(e) { if(e.code==='ENOENT')return;throw e; }
  for(const entry of await readdir(path,{withFileTypes:true})) {
    const local=prefix+entry.name;
    if (entry.isDirectory() && [...files.keys()].some(x=>x.startsWith(local+'/'))) {
      await ensureDedicated(join(path,entry.name),local+'/');
    } else if(!entry.isFile()||!files.has(local)) throw Error('La carpeta de salida contiene un elemento ajeno: '+local);
  }
}
await ensureDedicated(out);
for(const [name,data] of files){
  const target=join(out,name);
  await mkdir(dirname(target),{recursive:true});
  await writeFile(target,data);
}
console.log(`Vista estática verificada: ${[...files.keys()].filter(x=>x.endsWith('.html')).length} rutas · ${files.size} archivos · base ${base} · salida ${out}`);
