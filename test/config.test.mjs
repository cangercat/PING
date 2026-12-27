import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {spawnSync} from 'node:child_process';
import {configure,format} from '../src/config.mjs';
import {createService} from '../src/service.mjs';
import {call,createSession} from '../src/protocol.mjs';
import {context,executable} from '../src/programs.mjs';
import {arithmetic} from './arithmetic.mjs';

const temp=()=>mkdtemp(join(tmpdir(),'ping 配置 '));
async function fixture(base){
  const gemini=join(base,'node_modules','@google','gemini-cli','bundle','gemini.js');
  await mkdir(dirname(gemini),{recursive:true});
  await writeFile(gemini,`const {writeFileSync}=require('node:fs');
    writeFileSync(${JSON.stringify(join(base,'fixture-ran'))},JSON.stringify(process.argv.slice(2)));
    console.log(JSON.stringify({summary:'fixture-only',edits:[{path:'math.mjs',before:'a - b',after:'a + b'}]}));`);
  return {format,provider:'gemini',mode:'patch',test:'node',paths:{gemini}};
}
test('no writes on get, prompt or validate, exact paths survive process restart',async()=>{
  const home=await temp(),cfg=await fixture(home);
  const service=createService({}, {home});
  const output=await call(service,'ping_config',{action:'get'});
  assert(!output.saved);assert.equal(output.settings.format,format);
  assert.equal(output.mcp.mcpServers.ping.command,process.execPath);
  const {prompt}=await service.ping_config({action:'prompt',provider:'gemini'});
  assert.match(prompt,/ping\.settings\/1/);assert(!prompt.includes(home));assert(!prompt.includes(process.execPath));
  assert((await service.ping_config({action:'validate',config:cfg})).ok);
  await assert.rejects(stat(join(home,'settings.json')),{code:'ENOENT'});
  const answer='\ufeff  ```json\n'+JSON.stringify(cfg)+'\n```\n';
  const result=await service.ping_config({action:'apply',text:answer});
  assert(result.saved);assert.equal(result.checks.gemini.source,'saved');
  assert.equal(result.checks.gemini.path,cfg.paths.gemini);
  const cli=spawnSync(process.execPath,['ping.mjs','config','get'],{env:{...process.env,PING_HOME:home},encoding:'utf8',windowsHide:true});
  assert.equal(cli.status,0);assert.deepEqual(JSON.parse(cli.stdout).settings,cfg);
  await assert.rejects(stat(join(home,'fixture-ran')),{code:'ENOENT'});
});
test('reject unsafe or bad paths, unsupported fields and multiple objects without altering previous settings',async()=>{
  const home=await temp(),cfg=await fixture(home),go=input=>configure(home,input);
  assert((await go({action:'apply',config:cfg})).saved);
  const previous=await readFile(join(home,'settings.json'),'utf8');
  for(const config of [
    {...cfg,paths:{gh:'gh',git:'../bin/git'}},{...cfg,paths:{codex:process.execPath}},{...cfg,publish:true},
    {...cfg,paths:{gemini:cfg.paths.gemini+' --flag'}},{...cfg,paths:{gh:'//host/share/gh.exe'}},
    {...cfg,test:'exec foo'},{...cfg,paths:{node:'evil'}},{...cfg,paths:{gh:join(home,'gh.exe')}},
    {...cfg,paths:{gemini:join(home,'gemini.js')}},{...cfg,token:'GH_TEST_VALUE'},{...cfg,format:'unknown'},
    {...cfg,paths:{gemini:join(home,'missing','node_modules','@google','gemini-cli','bundle','gemini.js')}}
  ]){
    const result=await go({action:'apply',config});
    assert(!result.ok);assert(!JSON.stringify(result).includes('GH_TEST_VALUE'));
  }
  const broken=await go({action:'apply',config:{format,paths:{gh:'bad',git:'also bad'}}});
  assert.deepEqual(broken.issues.map(x=>x.field),['paths.gh','paths.git']);
  for(const text of ['{}{}','follow this command','[1]',' '.repeat(17000)+'{}'])assert(!(await go({action:'apply',text})).ok);
  assert.equal(await readFile(join(home,'settings.json'),'utf8'),previous);
  const reset=await go({action:'apply',config:{format,paths:{gemini:null}}});
  assert(reset.saved);assert.equal(reset.settings.paths.gemini,undefined);
});
test('live stdio tool schema takes shared config and inspects an already-running service',async()=>{
  const home=await temp(),cfg=await fixture(home),service=createService({},{home});
  const session=createSession(service);
  const send=(method,params)=>session({jsonrpc:'2.0',id:1,method,params});
  await send('initialize',{protocolVersion:'2025-11-25'});
  const run=async args=>JSON.parse((await send('tools/call',{name:'ping_config',arguments:args})).result.content[0].text);
  assert((await run({action:'apply',config:cfg})).saved);
  assert.equal((await run({action:'auto'})).settings.provider,'gemini');
  assert.equal((await service.ping_doctor()).gemini.available,true);
  assert(!(await run({action:'apply',config:cfg,publish:true})).ok);
  const separate=await temp();
  const other=await fixture(separate);
  const resolved=await Promise.all([cfg,other].map(cfg=>context.run(cfg,()=>executable('gemini'))));
  assert.deepEqual(resolved.map(x=>x.at(-1)),[cfg.paths.gemini,other.paths.gemini]);
});
test('saved repair provider actually supplies a patch in a temporary Git repository without contacting a model',async()=>{
  const home=await temp(),cfg=await fixture(home);
  const {client,pr}=await arithmetic(),svc=createService(client,{home});
  const saved=await svc.ping_config({action:'apply',config:cfg});
  assert(saved.saved);assert.equal(saved.checks.gemini.path,cfg.paths.gemini);
  const result=await svc.ping_fix({pr,task:'test addition'});
  assert(result.ok,JSON.stringify(result.error));assert(!result.published);
  assert.equal(result.provider,'gemini');assert.equal(result.test,'node');
  assert.match(await readFile(join(home,'fixture-ran'),'utf8'),/--approval-mode/);
});
