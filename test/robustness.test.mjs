import test from 'node:test';
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {mkdtemp,mkdir,writeFile,readFile} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {spawnSync} from 'node:child_process';
import {npmLauncher} from '../src/runners.mjs';
import {applyEdits} from '../src/repair.mjs';
import {arithmetic} from './arithmetic.mjs';
import {createService} from '../src/service.mjs';
import {run} from '../src/actions.mjs';

test('find current and previous official Windows npm entry points without launching them',async()=>{
 for(const [name,file] of [['gemini','@google/gemini-cli/bundle/gemini.js'],['gemini','@google/gemini-cli/dist/index.js'],
   ['claude','@anthropic-ai/claude-code/bin/claude.exe'],['claude','@anthropic-ai/claude-code/cli.js'],['codex','@openai/codex/bin/codex.js']]){
   const root=await mkdtemp(join(tmpdir(),'ping-bin-')),path=join(root,'node_modules',file);
   await mkdir(dirname(path),{recursive:true});await writeFile(path,'',{mode:0o700});
   assert.equal((await npmLauncher(root,name)).at(-1),path);
 }
});
test('line-delimited MCP round trip excludes log output and notifications',()=>{
 const lines=[{id:1,method:'initialize',params:{protocolVersion:'2025-06-18'}},{method:'notifications/initialized'},{id:2,method:'tools/list'},
  {id:3,method:'tools/call',params:{name:'ping_doctor',arguments:{}}},{id:4,method:'tools/call',params:{name:'ping_run',arguments:{pr:'x/y#12',steps:[{type:'shell'}]}}}];
 const r=spawnSync(process.execPath,['ping.mjs','mcp'],{input:lines.map(x=>JSON.stringify({jsonrpc:'2.0',...x})).join('\n')+'\n',encoding:'utf8',windowsHide:true});
 assert.equal(r.status,0);const replies=r.stdout.trim().split('\n').map(x=>JSON.parse(x));
 assert.deepEqual(replies.map(x=>x.id),[1,2,3,4]);assert.equal(replies[1].result.tools.length,9);
 assert.equal(replies[2].result.isError,false);assert.equal(replies[3].result.isError,true);
});
test('all replacement locations are checked before editing files',async()=>{
 const {dir,head}=await arithmetic();
 const path='math.mjs',original=await readFile(join(dir,path),'utf8');
 const good={path,before:'a - b',after:'a + b'};
 await assert.rejects(applyEdits(dir,head,JSON.stringify({edits:[good,{path,before:'a',after:'X'}]})),{code:'AMBIGUOUS_PATCH'});
 await assert.rejects(applyEdits(dir,head,JSON.stringify({edits:[{...good,path:'../file'}]})),{code:'INVALID_INPUT'});
 await assert.rejects(applyEdits(dir,head,'{"edits":[],"summary":"no suitable change"}'),{code:'NO_CHANGES'});
 assert.equal(await readFile(join(dir,path),'utf8'),original);
});
test('create PR via existing head and reject a mismatched rerun or failed check before merge',async()=>{
 const pr='org/project#1',sha='a'.repeat(40);
 let writes=0;
 const client={
   async api(method,path,body){
     if(method==='POST'){writes++;assert.equal(path,'repos/org/project/pulls');assert.equal(body.draft,true);return {number:1,head:{sha}}}
     if(path.includes('actions/runs'))return {head_sha:'f'.repeat(40)};
     assert.equal(method,'GET');return {state:'open',head:{sha}};
   },
   async gql(){
     const commit={oid:sha,statusCheckRollup:{state:'FAILURE'}};
     return {repository:{pullRequest:{headRefOid:sha,commits:{nodes:[{commit}]}}}};
   }
 };
 const data=await createService(client).ping_create({repo:'org/project',title:'Fix',body:'Example',draft:true,base:'main',head:'fix'});
 assert.equal(data.pr,pr);
 assert.equal((await run(client,{pr,steps:[{type:'rerun',runId:4}]})).stopped.code,'RUN_MISMATCH');
 assert.equal((await run(client,{pr,steps:[{type:'wait',seconds:1},{type:'merge',method:'squash'}]})).stopped.code,'CHECKS_FAILED');
 assert.equal(writes,1);
});
