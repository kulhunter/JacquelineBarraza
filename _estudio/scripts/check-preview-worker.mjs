import assert from 'node:assert/strict';
import { unstable_dev } from 'wrangler';
import { fileURLToPath } from 'node:url';

const root = new URL('../',import.meta.url);
const env = await unstable_dev(fileURLToPath(new URL('worker.mjs',root)),{
  config:fileURLToPath(new URL('wrangler.jsonc',root)),ip:'127.0.0.1',
  local:true,persist:false,logLevel:'error',inspect:false,
  // Test the published defaults with no external dotenv files, services or credentials.
  envFiles:[],experimental:{forceLocal:true,disableExperimentalWarning:true,liveReload:false},
});
try {
  for(const route of ['/','/cursos/','/agendar/','/codigos-de-validacion/','/privacidad/']){
    const r=await env.fetch(route);
    assert.equal(r.status,200,route);
    assert.match(r.headers.get('content-type')||'',/^text\/html/i);
    assert.match(r.headers.get('x-robots-tag')||'',/noindex/i);
    assert.match(r.headers.get('content-security-policy')||'',/frame-ancestors 'none'/);
    assert.equal(r.headers.get('referrer-policy'),'no-referrer');
    assert.match(await r.text(),/Jacqueline Barraza/);
  }
  for(const route of ['/api/estudio/admin','/estudio/admin','/estudio/admin/','/api/estudio/admin/course/ficticio']){
    const r=await env.fetch(route);
    assert.equal(r.status,401,route);
    assert.match(r.headers.get('cache-control')||'',/no-store/);
  }
  for(const route of ['/api/estudio/catalog','/api/estudio/services','/api/estudio/verify','/api/estudio/learner']){
    const r=await env.fetch(route);
    assert.equal(r.status,503,route);
    assert.equal((await r.json()).code,'not_live');
    assert.match(r.headers.get('cache-control')||'',/no-store/);
  }
  for(const route of ['/api/estudio/solicitud','/api/estudio/purchase','/api/estudio/admin/booking']){
    const r=await env.fetch(route,{method:'POST',headers:{'content-type':'application/json'},body:'{}'});
    assert.equal(r.status,route.includes('/admin/')?401:503,route);
  }
  for(const route of ['/_estudio/worker.mjs','/studio.mjs','/wrangler.jsonc']){
    const r=await env.fetch(route);
    assert.equal(r.status,404,route);
  }
  console.log('PASS: real Worker in local emulator: five preview routes, admin guarded, data/API disabled and no exposed source files.');
} finally {
  await env.stop();
}
