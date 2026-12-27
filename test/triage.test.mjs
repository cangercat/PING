import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {triage} from '../src/triage.mjs';
import {signature,locate} from '../src/ci-evidence.mjs';
import {call,createSession,tools} from '../src/protocol.mjs';
import {createService} from '../src/service.mjs';

const repo='owner/pkg',pr=repo+'#1',second=repo+'#2';
const head='a'.repeat(40),other='b'.repeat(40),base='c'.repeat(40);
const check=(id,conclusion='FAILURE')=>({name:'Test on PyPy',conclusion,
  detailsUrl:'https://github.com/'+repo+'/actions/runs/1/job/'+id,checkSuite:{workflowRun:{workflow:{name:'tests'}}}});
const deploy='https://app.netlify.com/projects/demo/deploys/6b2f2840acbe0f06289ffa93';
const log='2026-12-27T00:40:20.313Z \x1b[31merror: Distribution `hypothesis==6.179.0` cannot be installed\x1b[0m\nAuthorization: bearer ghp_privatedata\n';
const commit=(oid,rows)=>({oid,statusCheckRollup:{state:rows[0]?.conclusion||'NONE',contexts:{nodes:rows,pageInfo:{hasNextPage:false}}}});
function fixture({jobs=[[check(1)],[check(2)]],target=[check(3,'SUCCESS')],logs={},mutate=()=>{},jobMeta=x=>x}={}){
  let count=0;
  const calls=[];
  const client={
    calls,
    async gql(q,input){
      assert(q.includes('query Triage')&&!q.includes('mutation'));
      assert.deepEqual(input,{owner:'owner',name:'pkg'});
      const repository={nameWithOwner:repo,isPrivate:false,pullRequests:{nodes:[
        {number:3,baseRefName:'main',title:'CI: compatible Hypothesis release',isDraft:false},
        {number:4,baseRefName:'main',title:'Bump Hypothesis',isDraft:true},
        {number:5,baseRefName:'dev',title:'CI: Fix Hypothesis'},
        {number:6,baseRefName:'main',title:'Adding unrelated hypothesis'}]}};
      jobs.forEach((rows,i)=>{
        const id=i===0?head:other;
        repository['pr'+i]={number:i+1,url:'https://github.com/'+repo+'/pull/'+(i+1),headRefOid:id,
          baseRefName:'main',baseRefOid:base,baseRef:{target:commit(base,target)},commits:{nodes:[{commit:commit(id,rows)}]}};
      });
      const data={viewer:{login:'demo'},repository};
      mutate(data,count++);return data;
    },
    async api(method,path){
      calls.push(path);assert.equal(method,'GET');
      const id=+path.split('/').at(-1);
      return jobMeta({id,head_sha:id===3?base:id===2?other:head,run_id:1,conclusion:'failure',
        steps:[{name:'Install dependencies',conclusion:'failure'}]});
    },
    async exec(args){
      assert.equal(args[0],'api');assert.equal(args[4],'GET');
      const path=args[5];calls.push(path);
      assert.match(path,/^repos\/owner\/pkg\/actions\/jobs\/\d+\/logs$/);
      const result=logs[path.split('/').at(-2)]??log;
      if(result instanceof Error)throw result;
      return result;
    }
  };
  return client;
}

test('a shared installation failure links a possible fix without inferring that the PR broke CI',async()=>{
  const client=fixture();
  const report=await triage(client,{pr,compare:[second],expectedHead:head});
  const row=report.items[0].incidents[0];
  assert.equal(row.advice,'shared');
  assert.deepEqual(row.error,{kind:'python-install',subject:'hypothesis',version:'6.179.0'});
  assert.equal(row.baseline,'passed');
  assert.deepEqual(row.peers,[second]);
  assert.deepEqual(row.candidates.map(x=>x.ref),[repo+'#3']);
  assert.equal(client.calls.length,4);
  assert(!/cannot be installed|bearer|ghp_|Authorization/.test(JSON.stringify(report)));
});
test('same check names with different versions stay separate, identical target logs are reused',async()=>{
  const client=fixture({target:[check(3)],logs:{2:log.replace('6.179.0','6.180.0')}});
  const report=await triage(client,{pr,compare:[second]});
  const [a,b]=report.items.map(x=>x.incidents[0]);
  assert.equal(a.advice,'upstream');assert.equal(a.baseline,'same-error');
  assert.equal(b.advice,'investigate');assert.equal(b.baseline,'different-error');
  assert.deepEqual(b.peers,[]);
  assert.equal(client.calls.filter(x=>x.endsWith('3/logs')).length,1);
});
test('only stable deployment IDs collapse, unknown URLs and logs stay private',async()=>{
  const values=[deploy,deploy+'?token=do-not-return',deploy+'#rules',deploy+'0','https://untrusted.test/job?id=hidden'];
  const client=fixture({jobs:[values.map((targetUrl,i)=>({context:'rule '+i,state:'FAILURE',targetUrl}))]});
  const result=await triage(client,{pr});
  assert.deepEqual(result.counts,{prs:1,failedChecks:5,incidents:3,deployments:2,unknown:1});
  assert.equal(result.items[0].incidents[0].checks.length,3);assert.equal(client.calls.length,0);
  assert(!/hidden|do-not-return|untrusted/.test(JSON.stringify(result)));
  for(const path of ['https://example.com/owner/pkg/actions/runs/1/job/2','https://github.com/other/pkg/actions/runs/1/job/2',
    'https://user:secret@github.com/owner/pkg/actions/runs/1/job/2','http://github.com/owner/pkg/actions/runs/1/job/2'])
    assert.equal(locate({detailsUrl:path},repo),null);
});
test('lookup failures, generic errors and unrelated job revisions never establish a cause',async()=>{
  for(const [options,expected] of [
    [{logs:{1:new Error('ghp_secret')}},'unavailable'],
    [{logs:{1:'##[error]Process completed with exit code 1.'}},'unrecognized'],
    [{jobMeta:j=>({...j,head_sha:base})},'mismatch']]){
    const client=fixture(options);
    const out=await triage(client,{pr});
    const row=out.items[0].incidents[0];
    assert.equal(row.log,expected);assert.equal(row.advice,'unknown');
    if(expected==='mismatch')assert.equal(client.calls.length,1);
    assert(!JSON.stringify(out).includes('secret'));
  }
  assert.equal(signature('ERROR: No matching distribution found for ghp_secret==2.3.1'),null);
  assert.equal(signature('FAILED tests/a.py::test_run - message with secrets').subject,'tests/a.py::test_run');
  assert.equal(signature('npm error notarget No matching version found for demo@2.1.0.').version,'2.1.0');
});
test('an interrupted, changed or mixed account comparison cannot be used as fresh evidence',async()=>{
  for(const [mutate,code] of [
    [(data,n)=>{if(n)data.viewer.login='new'},'ACCOUNT_CHANGED'],
    [(data,n)=>{if(n)data.repository.pr0.headRefOid=other},'STALE_HEAD'],
    [(data,n)=>{if(n)data.repository.pr0.commits.nodes[0].commit.statusCheckRollup.state='SUCCESS'},'STALE_CHECKS'],
    [data=>data.repository.isPrivate=true,'OUT_OF_SCOPE']]){
    await assert.rejects(triage(fixture({mutate}),{pr}),{code});
  }
  const client=fixture();
  await assert.rejects(triage(client,{pr},{login:'other'}),{code:'ACCOUNT_CHANGED'});
  await assert.rejects(triage(client,{pr,expectedHead:base}),{code:'STALE_HEAD'});
  await assert.rejects(triage(client,{pr,compare:[second]},{heads:[head,base]}),{code:'STALE_HEAD'});
  for(const compare of [['other/name#1'],[pr],['abc'],Array(8).fill(second),[4]])
    await assert.rejects(triage(client,{pr,compare}),{code:'INVALID_INPUT'});
  assert.equal(client.calls.length,0);
});
test('incomplete rollups and the 12 job limit are explicit, without losing any visible row',async()=>{
  const client=fixture({jobs:[Array.from({length:15},(_,i)=>check(i+5))],
    mutate:data=>{data.repository.pr0.commits.nodes[0].commit.statusCheckRollup.contexts.pageInfo.hasNextPage=true}});
  const out=await triage(client,{pr});
  assert(out.partial&&out.items[0].partial);assert.equal(out.counts.failedChecks,15);
  assert.equal(out.items[0].incidents.filter(x=>x.log==='limit').length,3);
  assert.equal(client.calls.length,24);
});
test('MCP exposes read-only diagnostics and the matching MOO status request, no implicit dispatch',async()=>{
  const home=await mkdtemp(join(tmpdir(),'ping-triage-'));
  const service=createService(fixture(),{home});
  await service.ping_link({pr,session_id:'session',job_id:'job'});
  const session=createSession(service);
  await session({jsonrpc:'2.0',id:1,method:'initialize'});
  const tool=tools.find(x=>x.name==='ping_triage');assert(tool.annotations.readOnlyHint);
  const result=await session({jsonrpc:'2.0',id:2,method:'tools/call',params:{name:tool.name,arguments:{pr,compare:[second]}}});
  assert(!result.result.isError);
  const report=JSON.parse(result.result.content[0].text);
  assert.deepEqual(report.items[0].moo.workerStatus,{name:'moo_status',arguments:{session_id:'session',job_id:'job'}});
  assert(!JSON.stringify(report).includes('dispatch'));
  await assert.rejects(call(service,'ping_triage',{pr,guard:{login:'other'}}),{code:'INVALID_INPUT'});
});
