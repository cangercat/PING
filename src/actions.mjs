import {setTimeout as pause} from 'node:timers/promises';
import {pullRef,repoName,requireValue,cleanError} from './github.mjs';

const sha=h=>typeof h==='string'&&/^[a-fA-F0-9]{40}$/.test(h);
const present=(v,max=60000)=>typeof v==='string'&&v.trim()&&v.length<=max&&!v.includes('\0');
const ownKeys=(o,allowed)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>allowed.includes(k));
const types={
  comment:['body'],reply:['thread','body'],resolve:['thread'],reopen_thread:['thread'],
  review:['event','body'],commit:['message','files'],rerun:['runId','failedOnly'],
  wait:['seconds'],merge:['method'],check:[]
};
function validate(step){
  requireValue(typeof step?.type==='string'&&Object.hasOwn(types,step.type)&&ownKeys(step,['type',...types[step.type]]),'Invalid step or unknown field');
  const {type}=step;
  if(['comment','reply'].includes(type))requireValue(present(step.body),'A non-empty body is required');
  if(types[type].includes('thread'))requireValue(typeof step.thread==='string'&&/^[\w=-]{1,180}$/.test(step.thread),'Expected a review thread node ID');
  if(type==='review'){
    requireValue(['APPROVE','REQUEST_CHANGES','COMMENT'].includes(step.event),'Invalid review event');
    requireValue(step.event==='APPROVE'&&step.body===undefined||present(step.body),'Provide a review body');
  }
  if(type==='commit'){
    requireValue(present(step.message,240)&&!/[\r\n]/.test(step.message),'Provide a one-line commit message');
    requireValue(Array.isArray(step.files)&&step.files.length>0&&step.files.length<=100,'Supply 1–100 file changes');
    const paths=new Set();let bytes=0;
    for(const file of step.files){
      const path=file?.path;
      requireValue(present(path,1024)&&!/[\\:\u0000-\u001f]/.test(path)&&path.split('/').every(p=>p&&p!=='.'&&p!=='..'&&p.toLowerCase()!=='.git')&&!paths.has(path),'Invalid or duplicate repository path');
      paths.add(path);
      if(file.delete===true)requireValue(ownKeys(file,['path','delete']),'Deletion expects only path and delete');
      else{
        requireValue(ownKeys(file,['path','text'])&&typeof file.text==='string'&&!file.text.includes('\0'),'Provide full UTF-8 text for each changed file');
        bytes+=Buffer.byteLength(file.text);
      }
    }
    requireValue(bytes<=4*1024*1024,'File changes exceed 4 MiB');
  }
  if(type==='rerun')requireValue(Number.isSafeInteger(step.runId)&&step.runId>0&&[undefined,true,false].includes(step.failedOnly),'Expected a workflow run ID');
  if(type==='wait')requireValue(Number.isSafeInteger(step.seconds)&&step.seconds>=1&&step.seconds<=600,'seconds must be 1–600');
  if(type==='merge')requireValue(['merge','squash','rebase'].includes(step.method),'Select merge, squash or rebase');
}
async function head(client,path,expected){
  const info=await client.api('GET',path);
  requireValue(info?.state==='open'&&sha(info?.head?.sha),'The PR is closed or unavailable','NOT_OPEN');
  requireValue(!expected||info.head.sha===expected,'The PR head changed. Inspect the new revision before continuing.','STALE_HEAD');
  return info;
}
const threadQuery=`query Thread($id:ID!){node(id:$id){... on PullRequestReviewThread{
  isResolved pullRequest{url}
}}}`;
async function threadAction(client,s,ref){
  const {node}=await client.gql(threadQuery,{id:s.thread});
  requireValue(node?.pullRequest?.url.toLowerCase()===ref.url.toLowerCase(),'Thread does not belong to this PR','THREAD_MISMATCH');
  if(s.type==='reply'){
    const data=await client.gql(`mutation Reply($input:AddPullRequestReviewThreadReplyInput!){
      addPullRequestReviewThreadReply(input:$input){comment{url}}}`,{input:{pullRequestReviewThreadId:s.thread,body:s.body}});
    return {url:data.addPullRequestReviewThreadReply.comment.url};
  }
  const resolve=s.type==='resolve';
  if(node.isResolved===resolve)return {unchanged:true,isResolved:resolve};
  const op=resolve?'resolveReviewThread':'unresolveReviewThread';
  const data=await client.gql(`mutation ChangeThread($id:ID!){${op}(input:{threadId:$id}){thread{isResolved}}}`,{id:s.thread});
  requireValue(data[op]?.thread?.isResolved===resolve,'Could not verify thread state','NOT_APPLIED');
  return {isResolved:resolve};
}
async function commit(client,step,info){
  const repo=repoName(info.head.repo?.full_name);
  requireValue(present(info.head.ref,512),'No source branch is available');
  const additions=[],deletions=[];
  for(const f of step.files){
    if(f.delete)deletions.push({path:f.path});
    else additions.push({path:f.path,contents:Buffer.from(f.text,'utf8').toString('base64')});
  }
  const input={branch:{repositoryNameWithOwner:repo,branchName:info.head.ref},
    expectedHeadOid:info.head.sha,message:{headline:step.message},fileChanges:{additions,deletions}};
  const data=await client.gql(`mutation Commit($input:CreateCommitOnBranchInput!){
    createCommitOnBranch(input:$input){commit{oid url}}}`,{input});
  const next=data.createCommitOnBranch?.commit;
  requireValue(sha(next?.oid),'Commit result not confirmed. Inspect the branch.','UNCONFIRMED');
  return {head:next.oid,url:next.url};
}
async function check(client,ref,expected){
  const d=await client.gql(`query Checks($owner:String!,$name:String!,$number:Int!){
    repository(owner:$owner,name:$name){pullRequest(number:$number){
      headRefOid commits(last:1){nodes{commit{oid statusCheckRollup{state}}}}
    }}}`,{owner:ref.owner,name:ref.name,number:ref.number});
  const pr=d.repository?.pullRequest,c=pr?.commits?.nodes?.[0]?.commit;
  requireValue(pr?.headRefOid===expected&&c?.oid===expected,'Head changed during checks','STALE_HEAD');
  return {state:c.statusCheckRollup?.state||'NONE',url:ref.url+'/checks'};
}
async function execute(client,ref,path,step,info){
  const repo='repos/'+ref.repo;
  const expected=info.head.sha;
  switch(step.type){
    case 'comment':{
      const c=await client.api('POST',repo+'/issues/'+ref.number+'/comments',{body:step.body});
      return {url:c.html_url};
    }
    case 'resolve':case 'reopen_thread':case 'reply':return threadAction(client,step,ref);
    case 'review':{
      const r=await client.api('POST',path+'/reviews',{event:step.event,body:step.body,commit_id:expected});
      return {url:r.html_url,state:r.state};
    }
    case 'commit':return commit(client,step,info);
    case 'rerun':{
      const run=repo+'/actions/runs/'+step.runId;
      const r=await client.api('GET',run);
      requireValue(r?.head_sha===expected||r?.pull_requests?.some(p=>p.number===ref.number&&p.head?.sha===expected),'This workflow run is not linked to the current PR revision','RUN_MISMATCH');
      await client.api('POST',run+(step.failedOnly===false?'/rerun':'/rerun-failed-jobs'));
      return {runId:step.runId,url:r.html_url,queued:true};
    }
    case 'check':return check(client,ref,expected);
    case 'wait':{
      const until=Date.now()+step.seconds*1000;
      for(;;){
        const result=await check(client,ref,expected);
        if(result.state==='SUCCESS')return result;
        requireValue(!['FAILURE','ERROR'].includes(result.state),'Checks have failed. Inspect the PR.','CHECKS_FAILED');
        requireValue(Date.now()<until,'Checks are incomplete or absent. Inspect before resuming.','CHECKS_PENDING');
        await pause(Math.min(8000,Math.max(1,until-Date.now())));
      }
    }
    case 'merge':{
      const r=await client.api('PUT',path+'/merge',{sha:expected,merge_method:step.method});
      requireValue(r?.merged===true,'GitHub did not confirm the merge','NOT_MERGED');
      return {merged:true,mergeCommit:r.sha,url:ref.url};
    }
  }
}
export function validateSteps(steps){
  requireValue(Array.isArray(steps)&&steps.length&&steps.length<=30,'Pass 1–30 steps');
  for(const [i,s] of steps.entries()){
    validate(s);
    requireValue(s.type!=='merge'||i===steps.length-1,'Merge must be last');
  }
}
export async function run(client,request){
  const ref=pullRef(request?.pr);
  requireValue(ownKeys(request,['pr','steps','expectedHead']),'Unexpected workflow field');
  const {steps,expectedHead}=request;
  requireValue(!Object.hasOwn(request,'expectedHead')||sha(expectedHead),'Invalid expectedHead');
  validateSteps(steps);
  const path='repos/'+ref.repo+'/pulls/'+ref.number;
  let current=expectedHead;
  const completed=[];
  for(const [index,step] of steps.entries()){
    try{
      const info=await head(client,path,current);
      current=info.head.sha;
      const receipt=await execute(client,ref,path,step,info);
      current=receipt.head||current;
      completed.push({index,type:step.type,...receipt});
    }catch(e){
      return {ok:false,pr:ref.ref,head:current,completed,stopped:{index,type:step.type,...cleanError(e)},
        recovery:'Inspect the PR before retrying. Earlier steps may have been applied. A lost response can hide a successful write.'};
    }
  }
  return {ok:true,pr:ref.ref,head:current,completed};
}
