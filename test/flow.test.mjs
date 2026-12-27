import test from 'node:test';
import assert from 'node:assert/strict';
import {github,pullRef,cleanError} from '../src/github.mjs';
import {run} from '../src/actions.mjs';
import {getInbox,inspect} from '../src/inbox.mjs';
import {createService} from '../src/service.mjs';
import {createSession} from '../src/protocol.mjs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {arithmetic} from './arithmetic.mjs';
import {fix} from '../src/repair.mjs';
import {invocation} from '../src/runners.mjs';
const pr='sample/project#17',url='https://github.com/sample/project/pull/17';
const old='8'.repeat(40),next='9'.repeat(40),thread='PRRT_Test_001';
const fake=()=>{
  let revision=old;
  const calls=[],api=async(method,path,data)=>{
    calls.push({method,path,data});
    if(method==='GET'&&path.endsWith('/pulls/17'))return {head:{sha:revision,repo:{full_name:'other/fork'},ref:'fix/17'},state:'open'};
    if(method==='GET'&&path.endsWith('/runs/8'))return {head_sha:revision,html_url:url+'/checks'};
    if(path.endsWith('/merge'))return {merged:true,sha:'a'.repeat(40)};
    return {html_url:url+'#comment'};
  };
  return {calls,api,async gql(query,vars){
    calls.push({query,vars});
    if(query.includes('mutation Commit')){revision=next;return {createCommitOnBranch:{commit:{oid:next,url}}}}
    if(query.includes('query Thread'))return {node:{pullRequest:{url},isResolved:false}};
    if(query.includes('mutation Reply'))return {addPullRequestReviewThreadReply:{comment:{url}}};
    if(query.includes('mutation ChangeThread'))return {resolveReviewThread:{thread:{isResolved:true}}};
    if(query.includes('query Checks'))return {repository:{pullRequest:{headRefOid:revision,commits:{nodes:[{commit:{oid:revision,statusCheckRollup:{state:'SUCCESS'}}}]}}}};
    throw Error('Unexpected query');
  }};
};
test('fork commit, review reply, resolution, rerun, wait, comment and merge all use one revision',async()=>{
  const c=fake();
  const actions=[{type:'commit',message:'Fix',files:[{path:'src/a.mjs',text:'// 修复'},{path:'b.txt',delete:true}]},
    {type:'reply',thread,body:'Review addressed'},{type:'resolve',thread},{type:'rerun',runId:8},{type:'wait',seconds:1},
    {type:'comment',body:'Done'},{type:'merge',method:'squash'}];
  const r=await run(c,{pr,expectedHead:old,steps:actions});
  assert.equal(r.ok,true);
  assert.equal(r.completed.length,7);
  assert.equal(r.head,next);
  const commit=c.calls.find(x=>x.query?.includes('mutation Commit')).vars.input;
  assert.equal(commit.branch.repositoryNameWithOwner,'other/fork');
  assert.equal(commit.expectedHeadOid,old);
  assert.equal(Buffer.from(commit.fileChanges.additions[0].contents,'base64').toString(),'// 修复');
  assert.deepEqual(c.calls.at(-1).data,{sha:next,merge_method:'squash'});
});
test('malformed late steps stop before any action',async()=>{
  const c=fake();
  for(const bad of [{type:'exec',args:['git']},{type:'rerun',runId:'wrong'},{type:'commit',files:[{path:'../a',text:''}],message:'fix'},{type:'merge',method:'bad'}]){
    await assert.rejects(run(c,{pr,steps:[{type:'comment',body:'first'},bad]}));
  }
  assert.equal(c.calls.length,0);
  for(const v of ['--repo=xyz','foo/../x#1','a/b#0','https://github.com/a/b/pull/44?q=1'])assert.throws(()=>pullRef(v));
});
test('stale head and cross-PR thread cannot be silently applied, partial actions never auto-retry',async()=>{
  const c=fake();
  assert.equal((await run(c,{pr,steps:[{type:'comment',body:'x'}],expectedHead:next})).stopped.code,'STALE_HEAD');
  assert.equal(c.calls.length,1);
  c.gql=async()=>({node:{pullRequest:{url:url+'1'}}});
  const r=await run(c,{pr,steps:[{type:'comment',body:'hello'},{type:'reply',thread,body:'reply'},{type:'merge',method:'merge'}]});
  assert.equal(r.completed.length,1);
  assert.equal(r.stopped.code,'THREAD_MISMATCH');
  assert.equal(c.calls.filter(x=>x.method==='POST').length,1);
  assert(!c.calls.some(x=>x.path?.endsWith('/merge')));
});
test('HTTP bodies use stdin and secrets are filtered out of error messages',async()=>{
  const g=github(async (args,payload)=>{
    assert(!args.join(' ').includes('arbitrary'));
    assert.equal(payload.body,'arbitrary " $ & ;');return '{"ok":true}';
  });
  assert((await g.api('POST','repos/example/repo',{body:'arbitrary " $ & ;'})).ok);
  assert(!cleanError(Error('ghp_abc123')).message.includes('abc123'));
});
test('paginated inbox handles bots, folds identical checks per repo and retains each URL',async()=>{
  const row=(id,repo='sample/project')=>({
    url:'https://github.com/'+repo+'/pull/'+id,headRefOid:old,repository:{nameWithOwner:repo,isPrivate:false},
    reviewThreads:{nodes:[],pageInfo:{hasNextPage:false}},reviews:{nodes:[]},comments:{nodes:[]},
    commits:{nodes:[{commit:{oid:old,statusCheckRollup:{state:'FAILURE'}}}]}
  });
  const p=row(3);
  p.comments.nodes=[{author:{login:'author',__typename:'User'},url},{author:{__typename:'Bot',login:'ci[bot]'}}];
  const c={async gql(q,{cursor}){return {viewer:{login:'me'},search:{issueCount:4,pageInfo:{hasNextPage:!cursor,endCursor:'x'},nodes:cursor?[p,row(4,'other/project')]:[row(1),row(2)]}}},
    exec:async()=>JSON.stringify([{workflow:'ci',bucket:'fail',name:'node'}])};
  const result=await getInbox(c);
  assert.equal(result.attention,3);
  assert.equal(result.groups[0].priority,'comment');
  assert.equal(result.items[2].botLast,true);
  assert.equal(result.groups[1].refs.length,2);
});
test('stdio handshake, JSON tools and local MOO links carry no account credentials',async()=>{
  const home=await mkdtemp(join(tmpdir(),'ping-links-'));
  const svc=createService(fake(),{home}),session=createSession(svc);
  const ask=(method,params)=>session({jsonrpc:'2.0',id:1,method,params});
  assert.equal((await ask('tools/list')).error.code,-32002);
  assert((await ask('initialize',{protocolVersion:'2025-11-25'})).result.capabilities.tools);
  assert.equal((await ask('tools/list')).result.tools.length,9);
  const res=await ask('tools/call',{name:'ping_link',arguments:{pr,job_id:'job-17'}});
  assert.equal(JSON.parse(res.result.content[0].text).monitor.name,'open_codex_monitor');
  const linked=await ask('tools/call',{name:'ping_link',arguments:{pr,job_id:'job-17',session_id:'moo_123'}});
  const payload=JSON.parse(linked.result.content[0].text);
  assert.deepEqual(payload.status,{name:'codex_status',arguments:{job_id:'job-17',session_id:'moo_123'}});
  assert.deepEqual(payload.monitor.arguments,payload.status.arguments);
  assert((await ask('tools/call',{name:'ping_run',arguments:{pr,steps:[{type:'unknown'}]}})).result.isError);
  assert((await svc.ping_link({pr,remove:true})).removed);
});
test('three headless provider adapters in disposable git, real tests guard publication',async()=>{
  const {client,pr,head,check}=await arithmetic();
  let commits=0;
  const origin=client.gql;
  client.api=async(method,path)=>{assert.equal(method,'GET');return {head:{sha:head,repo:{full_name:'example/arithmetic'},ref:'sample'},state:'open'}};
  client.gql=async(q,vars)=>{
    if(!q.includes('mutation Commit'))return origin(q,vars);
    commits++;assert.equal(vars.input.expectedHeadOid,head);
    return {createCommitOnBranch:{commit:{oid:next,url}}};
  };
  for(const provider of ['codex','claude','gemini']){
    const publish=provider==='gemini';
    const data=await fix(client,{pr,task:'Fix arithmetic',provider,publish,test:'node',message:'Fix addition'},{
      agent:async(name,argv,{input,cwd})=>{
        assert.equal(name,provider);
        assert.deepEqual(argv,invocation(name));
        assert(!argv.join(' ').includes('Fix arithmetic'));assert(input.includes('Fix arithmetic'));
        return JSON.stringify({summary:'fix',edits:[{path:'math.mjs',before:'a - b',after:'a + b'}]});
      }
    });
    assert.equal(data.ok,true,JSON.stringify(data));
    assert.equal(data.published,publish);
  }
  const bad=await fix(client,{pr,task:'Failing patch',mode:'edit',test:'node',publish:true,message:'bad'},{
    agent:async(_,__,{cwd})=>writeFile(join(cwd,'math.mjs'),'export const add=(a,b)=>0;\n')
  });
  assert.equal(bad.error.stage,'tests');
  assert.equal(commits,1);
  assert.equal(bad.published,false);
  await assert.rejects(check(),{code:'PROCESS_FAILED'});
});
