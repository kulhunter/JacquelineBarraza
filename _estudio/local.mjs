import http from 'node:http';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createState, handleStudio } from './studio.mjs';

const ROOT=dirname(fileURLToPath(import.meta.url));
const API='/api/estudio/';
const LIMIT=1024*1024;
const DEMO_MEDIA=new Map([
  ['/demo-media/consulta-objetivos.mp4','consulta-objetivos.mp4'],
  ['/demo-media/privacidad-fotos.mp4','privacidad-fotos.mp4'],
]);

const CSP="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; media-src 'self' blob:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'";
const MIME=new Map([
  ['.html','text/html; charset=utf-8'],['.css','text/css; charset=utf-8'],['.js','text/javascript; charset=utf-8'],
  ['.mjs','text/javascript; charset=utf-8'],['.json','application/json; charset=utf-8'],
  ['.svg','image/svg+xml'],['.webp','image/webp'],['.png','image/png'],['.jpg','image/jpeg'],['.jpeg','image/jpeg'],
  ['.ico','image/x-icon'],['.woff2','font/woff2'],['.woff','font/woff'],['.mp4','video/mp4']
]);
const ROUTES=new Map([
  ['/cursos', '/cursos.html'], ['/cursos/', '/cursos.html'],
  ['/productos', '/productos.html'], ['/productos/', '/productos.html'],
  ['/certificaciones', '/certificaciones.html'], ['/certificaciones/', '/certificaciones.html'],
  ['/privacidad', '/privacidad.html'], ['/privacidad/', '/privacidad.html'],
  ['/premios', '/premios.html'], ['/premios/', '/premios.html'],
  ['/codigos-de-validacion', '/index.html'], ['/codigos-de-validacion/', '/index.html'],
  ['/academia', '/cursos.html'], ['/academia/', '/cursos.html'],
  ['/agendar', '/index.html'], ['/agendar/', '/index.html'],
  ['/','/home.html'],
  ['/estudio','/index.html'], ['/estudio/','/index.html'],
  ['/estudio/admin','/index.html'], ['/estudio/admin/','/index.html'],
  ['/microblading-santiago','/santiago.html'], ['/microblading-santiago/','/santiago.html'],
  ['/microblading-antofagasta','/antofagasta.html'], ['/microblading-antofagasta/','/antofagasta.html']
]);
function secureHeaders(out) {
  out.setHeader('Content-Security-Policy',CSP);
  out.setHeader('X-Content-Type-Options','nosniff');
  out.setHeader('Referrer-Policy','no-referrer');
  out.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');
  out.setHeader('X-Frame-Options','DENY');
  out.setHeader('X-Robots-Tag','noindex, nofollow');
}
function fail(out,status,error) {
  if(out.headersSent){out.destroy();return;}
  out.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});
  out.end(JSON.stringify({error}));
}
function authorize(header,token) {
  if(typeof header!=='string'||!header.startsWith('Bearer '))return false;
  const input=Buffer.from(header.slice(7));
  return input.length===token.length&&timingSafeEqual(input,token);
}
async function collect(req) {
  if(req.method==='GET'||req.method==='HEAD')return null;
  if(Number(req.headers['content-length'])>LIMIT){req.resume();return undefined;}
  const chunks=[];
  let total=0;
  for await(const chunk of req.iterator({destroyOnReturn:false})){
    total+=chunk.length;
    if(total>LIMIT){req.resume();return undefined;}
    chunks.push(chunk);
  }
  return Buffer.concat(chunks,total);
}
async function serveDemoMedia(req,out,file) {
  const path=join(ROOT,'demo-media',file), info=await stat(path), size=info.size;
  let start=0,end=size-1;
  const headers={'Content-Type':'video/mp4','Accept-Ranges':'bytes','Cache-Control':'no-store'};
  let status=200;
  // iOS media probes with Range requests before enabling native controls.
  if(req.headers.range!==undefined){
    const m=/^bytes=(\d{0,16})-(\d{0,16})$/.exec(req.headers.range);
    const a=m?.[1],b=m?.[2];
    if(m&&(a||b)){
      if(a){start=Number(a);end=b?Math.min(size-1,Number(b)):size-1;}
      else{start=Math.max(0,size-Number(b));}
    }
    if(!m||(!a&&!b)||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||
      (a&&Number(a)>size-1)||start>end){
      out.writeHead(416,{...headers,'Content-Range':'bytes */'+size,'Content-Length':0});out.end();return;
    }
    status=206;
    headers['Content-Range']='bytes '+start+'-'+end+'/'+size;
  }
  out.writeHead(status,{...headers,'Content-Length':end-start+1});
  if(req.method==='HEAD'){out.end();return;}
  await pipeline(createReadStream(path,{start,end}),out);
}
function stateManager(path,initial) {
  let active=initial, queue=Promise.resolve();
  async function persist(value) {
    if(path===':memory:')return;
    const temp=path+'.'+randomBytes(12).toString('hex')+'.tmp';
    await mkdir(dirname(path),{recursive:true,mode:0o700});
    try{
      await writeFile(temp,JSON.stringify(value),{mode:0o600,flag:'wx'});
      await rename(temp,path);
    }catch(e){await unlink(temp).catch(()=>{});throw e;}
  }
  return (op,{readOnly=false}={})=>{
    const invoke=async()=>{
      const draft=structuredClone(active);
      const result=op(draft);
      if(result&&typeof result.then==='function')throw new Error('Studio transaction callback must be synchronous');
      if(!readOnly&&!(result instanceof Response&&!result.ok)&&JSON.stringify(active)!==JSON.stringify(draft)){
        await persist(draft);
        active=draft;
      }
      return result;
    };
    const current=queue.then(invoke);
    queue=current.catch(()=>{});
    return current;
  };
}

export async function startLocal({
  port=Number(process.env.STUDIO_PORT??8787),
  stateFile=process.env.STUDIO_LOCAL_STATE??join(ROOT,'.local','studio-state.json'),
  token=process.env.STUDIO_LOCAL_TOKEN??randomBytes(32).toString('base64url'),
  publicDir=join(ROOT,'public'),
}={}) {
  if(!Number.isInteger(port)||port<0||port>65535)throw new Error('STUDIO_PORT no válido');
  if(typeof token!=='string'||!/^[A-Za-z0-9_-]{32,160}$/.test(token))throw new Error('STUDIO_LOCAL_TOKEN debe tener al menos 32 caracteres seguros');
  const tokenBytes=Buffer.from(token);
  const dir=await realpath(publicDir);
  const path=stateFile===':memory:'?stateFile:resolve(stateFile);
  let initial;
  if(path!==':memory:')try{initial=JSON.parse(await readFile(path,'utf8'));}
  catch(e){if(e.code!=='ENOENT')throw e;}
  const transact=stateManager(path,initial??createState({demo:true}));
  const server=http.createServer(async(req,out)=>{
    secureHeaders(out);
    try {
      const boundPort=server.address()?.port;
      const host=req.headers.host;
      if(host!==`127.0.0.1:${boundPort}`&&host!==`localhost:${boundPort}`)return fail(out,403,'El entorno de prueba solo acepta accesos locales.');
      if(!req.url?.startsWith('/')||req.url.startsWith('//'))return fail(out,400,'URL no válida.');
      const url=new URL(req.url,'http://'+host), currentPath=url.pathname;
      if(currentPath===API.slice(0,-1)||currentPath.startsWith(API)){
        const admin=currentPath.startsWith(API+'admin'),isAdmin=authorize(req.headers.authorization,tokenBytes);
        if(admin&&!isAdmin)return fail(out,401,'Usa el token local de administración.');
        const headers=new Headers();
        for(const [key,val] of Object.entries(req.headers)){
          if(val!==undefined&&!['authorization','cookie','content-length'].includes(key))headers.set(key,Array.isArray(val)?val.join(', '):val);
        }
        if((currentPath===API+'learner'||currentPath.startsWith(API+'learner/'))&&typeof req.headers.authorization==='string')headers.set('authorization',req.headers.authorization);
        const body=await collect(req);
        if(body===undefined)return fail(out,413,'Solicitud demasiado grande.');
        const result=await handleStudio(new Request(url,{method:req.method,headers,body}),transact,{
          origin:url.origin,isAdmin:admin&&isAdmin,demo:true,allowPublic:true,ip:''
        });
        for(const [key,val] of result.headers) if(!out.hasHeader(key))out.setHeader(key,val);
        out.setHeader('Cache-Control','no-store');
        out.writeHead(result.status);
        if(!result.body||req.method==='HEAD'){out.end();return;}
        await pipeline(Readable.fromWeb(result.body),out);
        return;
      }
      if(req.method!=='GET'&&req.method!=='HEAD')return fail(out,405,'Método no permitido.');
      if(DEMO_MEDIA.has(currentPath))return await serveDemoMedia(req,out,DEMO_MEDIA.get(currentPath));
      const wanted=ROUTES.get(currentPath)??currentPath;
      const decoded=decodeURIComponent(wanted);
      if(decoded.includes('\\')||decoded.includes('\0')||decoded.split('/').slice(1).some(part=>part.startsWith('.')))
        return fail(out,404,'No encontrado.');
      const target=await realpath(join(dir,decoded)).catch(()=>null);
      if(!target||!target.startsWith(dir+sep))return fail(out,404,'No encontrado.');
      const type=MIME.get(extname(target).toLowerCase()), info=await stat(target);
      if(!type||!info.isFile())return fail(out,404,'No encontrado.');
      out.writeHead(200,{'content-type':type,'content-length':info.size,'cache-control':'no-store'});
      if(req.method==='HEAD'){out.end();return;}
      await pipeline(createReadStream(target),out);
    }catch(e) {
      if(e instanceof URIError)return fail(out,400,'URL no válida.');
      fail(out,500,'No se pudo completar la solicitud.');
    }
  });
  await new Promise((resolveListen,reject)=>{
    server.once('error',reject);
    server.listen(port,'127.0.0.1',()=>{server.off('error',reject);resolveListen();});
  });
  return {server,url:'http://127.0.0.1:'+server.address().port,token};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const local=await startLocal();
  console.log('Entorno de prueba local (datos ficticios): '+local.url+'/estudio/');
  console.log('Token de administración local (solo localhost): '+local.token);
}
