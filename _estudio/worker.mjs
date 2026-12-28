import { DurableObject } from 'cloudflare:workers';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { createState, handleStudio } from './studio.mjs';

const API = '/api/estudio/';
const LIMIT = 1024 * 1024;
const STATE_KEY = 'studio-state-v1';
const ADMIN_HEADER = 'x-studio-internal-admin';
const PUBLIC_HEADER = 'x-studio-internal-public';
const ORIGIN_HEADER = 'x-studio-internal-origin';
const IP_HEADER = 'x-studio-internal-ip';
const JWKS = new Map();
const RATE_BUCKET_MS = 10 * 60_000;

const htmlRoutes = new Map([
  ['/cursos', '/cursos.html'], ['/cursos/', '/cursos.html'],
  ['/productos', '/productos.html'], ['/productos/', '/productos.html'],
  ['/certificaciones', '/certificaciones.html'], ['/certificaciones/', '/certificaciones.html'],
  ['/privacidad', '/privacidad.html'], ['/privacidad/', '/privacidad.html'],
  ['/premios', '/premios.html'], ['/premios/', '/premios.html'],
  ['/codigos-de-validacion', '/index.html'], ['/codigos-de-validacion/', '/index.html'],
  ['/academia', '/cursos.html'], ['/academia/', '/cursos.html'],
  ['/agendar', '/index.html'], ['/agendar/', '/index.html'],
  ['/', '/home.html'],
  ['/estudio', '/index.html'], ['/estudio/', '/index.html'],
  ['/estudio/admin', '/index.html'], ['/estudio/admin/', '/index.html'],
  ['/microblading-santiago', '/santiago.html'], ['/microblading-santiago/', '/santiago.html'],
  ['/microblading-antofagasta', '/antofagasta.html'], ['/microblading-antofagasta/', '/antofagasta.html']
]);

function mediaSources(value = '') {
  return (typeof value === 'string' ? value.trim().split(/\s+/) : []).filter(v => /^https:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i.test(v)).slice(0, 10).join(' ');
}
function secure(response,env={},forceNoIndex=false) {
  const h=new Headers(response.headers);
  h.set('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; media-src 'self' blob: " + mediaSources(env.MEDIA_ORIGINS) + "; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'");
  h.set('X-Content-Type-Options','nosniff');
  h.set('Referrer-Policy','no-referrer');
  h.set('Permissions-Policy','camera=(), microphone=(), geolocation=()');
  h.set('X-Frame-Options','DENY');
  if(forceNoIndex||env.VERIFIED_CUSTOM_DOMAIN!=='true')h.set('X-Robots-Tag','noindex, nofollow');
  return new Response(response.body,{status:response.status,statusText:response.statusText,headers:h});
}
function jsonError(status,error) {
  return new Response(JSON.stringify({error}),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
}
function adminRoute(path) {
  return path.startsWith(API+'admin');
}
function learnerRoute(path) {
  return path===API+'learner'||path.startsWith(API+'learner/');
}
function apiRoute(path) {
  return path===API.slice(0,-1)||path.startsWith(API);
}
function expectedOrigin(env,url) {
  if(!env.PUBLIC_ORIGIN)return url.origin;
  try{
    const u=new URL(env.PUBLIC_ORIGIN);
    return u.protocol==='https:'&&u.origin===env.PUBLIC_ORIGIN&&u.origin===url.origin ? u.origin : null;
  }catch{return null;}
}

async function pseudonym(req,env,path) {
  if(req.method!=='POST'||![API+'solicitud',API+'purchase'].includes(path))return '';
  const secret=env.RATE_LIMIT_SECRET, address=req.headers.get('cf-connecting-ip');
  if(typeof secret!=='string'||secret.length<32||secret.length>512||!address||!/^[-.a-fA-F0-9:]{3,64}$/.test(address))return '';
  const enc=new TextEncoder(), bucket=Math.floor(Date.now()/RATE_BUCKET_MS);
  const key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const bytes=new Uint8Array(await crypto.subtle.sign('HMAC',key,enc.encode('studio-rate-v1|'+bucket+'|'+address)));
  return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
}

async function isAccessAdmin(req,env) {
  const team=typeof env.CF_ACCESS_TEAM_DOMAIN==='string'?env.CF_ACCESS_TEAM_DOMAIN.trim():'';
  const audience=typeof env.CF_ACCESS_AUDIENCE==='string'?env.CF_ACCESS_AUDIENCE.trim():'';
  const admins=new Set(typeof env.ADMIN_EMAILS==='string' ? env.ADMIN_EMAILS.split(/[\s,;]+/).map(x=>x.trim().toLowerCase()).filter(Boolean) : []);
  const assertion=req.headers.get('cf-access-jwt-assertion');
  if(!/^https:\/\/[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.cloudflareaccess\.com$/.test(team)||!audience||!admins.size||!assertion||assertion.length>12_000)return false;
  try{
    if(!JWKS.has(team))JWKS.set(team,createRemoteJWKSet(new URL('/cdn-cgi/access/certs',team),{timeoutDuration:5000}));
    const {payload}=await jwtVerify(assertion,JWKS.get(team),{
      issuer:team,audience,algorithms:['RS256'],requiredClaims:['exp','iat','sub','email'],
    });
    return typeof payload.email==='string'&&admins.has(payload.email.trim().toLowerCase());
  }catch{return false;}
}
async function bufferedBody(req) {
  if(req.method==='GET'||req.method==='HEAD'||!req.body)return null;
  if(Number(req.headers.get('content-length'))>LIMIT)throw new Error('too_large');
  const reader=req.body.getReader(), chunks=[];
  let total=0;
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      total+=value.byteLength;
      if(total>LIMIT){await reader.cancel();throw new Error('too_large');}
      chunks.push(value);
    }
  }finally{reader.releaseLock();}
  const bytes=new Uint8Array(total);
  let at=0;for(const chunk of chunks){bytes.set(chunk,at);at+=chunk.byteLength;}
  return bytes;
}
export class StudioState extends DurableObject {
  async fetch(req) {
    const transact=(op,{readOnly=false}={})=>this.ctx.storage.transaction(async txn=>{
      const current=(await txn.get(STATE_KEY))??createState({demo:false});
      const draft=structuredClone(current);
      const result=op(draft);
      if(result&&typeof result.then==='function')throw new Error('Studio transaction callback must be synchronous');
      if(!readOnly&&!(result instanceof Response&&!result.ok)&&JSON.stringify(current)!==JSON.stringify(draft))await txn.put(STATE_KEY,draft);
      return result;
    });
    return handleStudio(req,transact,{
      origin:req.headers.get(ORIGIN_HEADER)||'',isAdmin:req.headers.get(ADMIN_HEADER)==='yes',
      allowPublic:req.headers.get(PUBLIC_HEADER)==='yes',ip:req.headers.get(IP_HEADER)||'',demo:false
    });
  }
}
export default {
  async fetch(req,env) {
    const url=new URL(req.url);
    const path=url.pathname;
    try {
      if(apiRoute(path)){
        const origin=expectedOrigin(env,url);
        if(!origin)return secure(jsonError(403,'Origen no autorizado.'),env);
        const admin=adminRoute(path);
        if(admin&&!await isAccessAdmin(req,env))return secure(jsonError(401,'Acceso administrativo no autorizado.'),env);
        const headers=new Headers(req.headers);
        for(const h of [ADMIN_HEADER,PUBLIC_HEADER,ORIGIN_HEADER,IP_HEADER,'cf-access-jwt-assertion','cf-access-authenticated-user-email','cf-connecting-ip','cf-connecting-ipv6','true-client-ip','x-forwarded-for','cookie','content-length'])headers.delete(h);
        if(!learnerRoute(path))headers.delete('authorization');
        headers.set(ADMIN_HEADER,admin?'yes':'no');
        headers.set(PUBLIC_HEADER,env.ALLOW_PUBLIC==='true'&&env.PUBLIC_ORIGIN===origin&&origin.startsWith('https://')?'yes':'no');
        headers.set(ORIGIN_HEADER,origin);
        headers.set(IP_HEADER,await pseudonym(req,env,path));
        let body;
        try{body=await bufferedBody(req);}catch{return secure(jsonError(413,'Solicitud demasiado grande.'),env);}
        const stub=env.STUDIO.get(env.STUDIO.idFromName('primary'));
        const mutable=await stub.fetch(new Request(url,{method:req.method,headers,body}));
        const wrapped=secure(mutable,env,true);
        wrapped.headers.set('Cache-Control','no-store');
        return wrapped;
      }
      if(req.method!=='GET'&&req.method!=='HEAD')return secure(jsonError(405,'Método no permitido.'),env);
      if ((path==='/estudio/admin'||path==='/estudio/admin/')&&!await isAccessAdmin(req,env)) {
        const denial=jsonError(401,'Acceso administrativo no autorizado.');
        return secure(req.method==='HEAD'?new Response(null,{status:denial.status,headers:denial.headers}):denial,env,true);
      }
      if(htmlRoutes.has(path))url.pathname=htmlRoutes.get(path);
      return secure(await env.ASSETS.fetch(new Request(url, {method:req.method})),env,path==='/index.html'||path==='/estudio'||path.startsWith('/estudio/')||path.startsWith('/codigos-de-validacion')||path==='/index.html');
    } catch {
      return secure(jsonError(500,'No se pudo completar la solicitud.'),env);
    }
  }
};
