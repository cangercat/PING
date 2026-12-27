import {mkdtemp,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {fix} from '../src/repair.mjs';
import {executeFile} from '../src/runners.mjs';
export async function arithmetic(){
  const dir=await mkdtemp(join(tmpdir(),'ping-arithmetic-'));
  const git=(...args)=>executeFile('git',args,{cwd:dir,raw:true});
  await git('init','-q','--initial-branch=sample');
  await writeFile(join(dir,'math.mjs'),'export const add = (a,b) => a - b;\n');
  await writeFile(join(dir,'math.test.mjs'),`import {test} from 'node:test';
import assert from 'node:assert/strict';
import {add} from './math.mjs';
test('positive',()=>assert.equal(add(4,3),7));
test('negative',()=>assert.equal(add(-5,2),-3));
test('zero',()=>assert.equal(add(0,-7),-7));
`);
  await git('add','math.mjs','math.test.mjs');
  await git('-c','user.name=Example','-c','user.email=example@example.invalid','-c','commit.gpgsign=false','commit','-q','-m','Example arithmetic');
  const head=(await git('rev-parse','HEAD')).trim();
  const check=()=>executeFile('node',['--test'],{cwd:dir});
  await assert.rejects(check(),{code:'PROCESS_FAILED'});
  const pr={url:'https://github.com/example/arithmetic/pull/1',state:'OPEN',title:'Add function returns incorrect totals',headRefOid:head,headRefName:'sample',headRepository:{nameWithOwner:'example/arithmetic'},comments:{nodes:[]},reviewThreads:{nodes:[],pageInfo:{hasNextPage:false}}};
  const client={
    async gql(q){assert(q.includes('query Inspect'));return {repository:{pullRequest:pr}}},
    async exec(args){
      if(args[0]==='repo'){
        assert.equal(args[1],'clone');
        return git('clone','--quiet','--no-local','--no-hardlinks',dir,args[3]);
      }
      if(args[1]==='diff')return 'diff --git a/math.mjs b/math.mjs\n+++ b/math.mjs\n@@ -0,0 +1 @@\n+export const add = (a,b) => a - b;';
      if(args[1]==='checks')return '[]';
      throw Error('Unexpected action');
    },
    async api(){throw Error('Network writes disabled in this fixture')}
  };
  return {client,dir,head,check,pr:'example/arithmetic#1'};
}

if(process.argv.includes('--live-codex')){
  const {client,pr,check}=await arithmetic();
  console.log('BEFORE · the fresh arithmetic project fails all three tests');
  const result=await fix(client,{provider:'codex',pr,task:'Propose a replacement for the one incorrect operator in math.mjs so add(a,b) returns the sum. The entire current file is provided in the diff. Respond with JSON only. Do not use tools or the network.',test:'node',publish:false},{
    agent:(name,args,opts)=>executeFile(name,[...args.slice(0,-1),'--no-read-memories','--web-search','disabled','--effort','low','-'],{...opts,timeout:180000})
  });
  console.log(JSON.stringify(result));
  assert.equal(result.ok,true);
  assert.deepEqual(result.files,[{path:'math.mjs',deleted:false}]);
  assert.equal(result.published,false);
  assert.match(await readFile(join(result.workspace,'math.mjs'),'utf8'),/\+/);
  assert.match(await executeFile('node',['--test'],{cwd:result.workspace}),/pass 3/);
  await assert.rejects(check(),{code:'PROCESS_FAILED'});
  console.log('AFTER · all three passed in isolated checkout, original still fails, no GitHub writes');
}
