import {pullRef,requireValue} from './github.mjs';
import {failed,label,locate,readJob,title} from './ci-evidence.mjs';

export const batchSize=8;
const maxJobs=12;
const sha=/^[a-f0-9]{40}$/i;
function query(refs){
  // Only integers validated by pullRef are interpolated, no repository text.
  return `query Triage($owner:String!,$name:String!){
    viewer{login}
    repository(owner:$owner,name:$name){
      nameWithOwner isPrivate
      ${refs.map((r,i)=>'pr'+i+':pullRequest(number:'+r.number+'){...CheckPair}').join('\n')}
      pullRequests(states:OPEN,first:50,orderBy:{field:UPDATED_AT,direction:DESC}){
        nodes{number title baseRefName isDraft}
      }
    }
  }
  fragment CheckPair on PullRequest {
    number url headRefOid baseRefOid baseRefName
    baseRef{target{...on Commit{...Rollup}}}
    commits(last:1){nodes{commit{...Rollup}}}
  }
  fragment Rollup on Commit {
    oid statusCheckRollup{state contexts(first:75){
      pageInfo{hasNextPage}
      nodes{
        ...on CheckRun{name conclusion detailsUrl checkSuite{workflowRun{workflow{name}}}}
        ...on StatusContext{context state targetUrl}
      }
    }}
  }`;
}

async function snapshot(client,refs,privateOK,guard){
  const {owner,name,repo}=refs[0];
  const {viewer,repository}=await client.gql(query(refs),{owner,name});
  requireValue(viewer?.login&&(!guard.login||guard.login===viewer.login),'Account changed. Refresh the inbox.','ACCOUNT_CHANGED');
  requireValue(repository?.nameWithOwner?.toLowerCase()===repo.toLowerCase()&&
    (privateOK||repository.isPrivate===false),'Repository not available in this scope.','OUT_OF_SCOPE');
  const pulls=refs.map((ref,i)=>{
    const p=repository['pr'+i];
    requireValue(p?.number===ref.number&&p.url.toLowerCase()===ref.url.toLowerCase(),'PR unavailable. Refresh.','NOT_FOUND');
    const head=p.commits.nodes[0]?.commit,base=p.baseRef?.target;
    requireValue(sha.test(p.headRefOid)&&p.headRefOid===head?.oid&&(!base||p.baseRefOid===base.oid)&&
      (!guard.heads?.[i]||guard.heads[i]===head.oid),'Branch changed. Refresh and inspect again.','STALE_HEAD');
    return {ref,head,base,branch:p.baseRefName,baseOid:p.baseRefOid};
  });
  return {login:viewer.login,pulls,open:repository.pullRequests.nodes};
}
function markers(pulls){
  const summarize=c=>[c?.oid,c?.statusCheckRollup?.state,contexts(c).map(k=>
    [title(k),k.conclusion??k.state,k.detailsUrl??k.targetUrl]).sort()];
  return JSON.stringify(pulls.map(p=>[p.branch,p.baseOid,summarize(p.head),summarize(p.base)]));
}
const contexts=c=>c?.statusCheckRollup?.contexts.nodes??[];
const truncated=c=>!!c?.statusCheckRollup?.contexts.pageInfo.hasNextPage;

function sameCheck(c,base){
  if(truncated(base))return;
  const found=contexts(base).filter(b=>title(b)===title(c));
  return found.length===1?found[0]:undefined;
}
function collect({ref,head,base,branch,baseOid},jobs){
  const failing=contexts(head).filter(failed);
  const incidents=[],byURL=new Map();
  function schedule(where,commit){
    const key=commit.oid+' '+where.url;
    if(!jobs.has(key))jobs.set(key,{where,sha:commit.oid});
    return jobs.get(key);
  }
  for(const c of failing){
    const where=locate(c,ref.repo),name=label(title(c));
    if(where&&byURL.has(where.url)){
      byURL.get(where.url).checks.push(name);
      continue;
    }
    const record={kind:where?.kind??'other',checks:[name],url:where?.url??ref.url+'/checks',baseline:'unavailable'};
    incidents.push(record);
    if(!where)continue;
    byURL.set(where.url,record);
    if(where.kind==='deployment'){record.provider=where.provider;continue}
    const main=sameCheck(c,base);
    record.job=schedule(where,head);
    if(!main)continue;
    const baseLocation=locate(main,ref.repo);
    if(baseLocation?.kind!=='actions')continue;
    record.baseUrl=baseLocation.url;
    if(main.conclusion==='SUCCESS')record.baseline='passed';
    if(failed(main)){
      record.baseline='failed';
      record.baseJob=schedule(baseLocation,base);
    }
  }
  return {ref:ref.ref,url:ref.url,head:head.oid,base:baseOid,branch:label(branch),
    state:head.statusCheckRollup?.state??'NONE',partial:truncated(head)||truncated(base),
    failedChecks:failing.length,incidents};
}

async function loadJobs(client,repo,jobs){
  const work=[...jobs.values()];
  for(const j of work.splice(maxJobs))j.result={log:'limit'};
  async function worker(){
    while(work.length){
      const j=work.shift();
      j.result=await readJob(client,repo,j.where,j.sha);
    }
  }
  await Promise.all([worker(),worker(),worker()]);
}

function candidates(refs,open,baseName,error){
  if(!['python-install','npm-install','python-import'].includes(error.kind))return [];
  const dep=error.subject.toLowerCase();
  if(dep.length<3)return [];
  return open.filter(p=>{
    if(!Number.isSafeInteger(p.number)||p.number<1||p.isDraft||p.baseRefName!==baseName||
      refs.some(r=>r.number===p.number))return false;
    const text=label(p.title).toLowerCase();
    return text.split(/[^a-z0-9_@./-]+/).includes(dep)&&
      /\b(?:fix(?:es)?|compatible|compatibility|fallback|fall back|pin|bump|upgrade|downgrade|update|unblock)\b|修复|兼容|回退|更新/.test(text);
  }).slice(0,3).map(p=>{
    const fix=pullRef(refs[0].repo+'#'+p.number);
    return {ref:fix.ref,url:fix.url,title:label(p.title)};
  });
}

function decide(items,refs,snapshot){
  const links=new Map();
  for(const [i,item] of items.entries()){
    for(const row of item.incidents){
      if(!row.job){row.advice=row.kind==='deployment'?'deployment':'unknown';continue}
      const {job,baseJob}=row;
      delete row.job;delete row.baseJob;
      Object.assign(row,job.result);
      if(baseJob)row.baseLog=baseJob.result.log;
      if(!row.error){row.advice='unknown';continue}
      if(baseJob?.result.error&&baseJob.result.step===row.step)
        row.baseline=JSON.stringify(row.error)===JSON.stringify(baseJob.result.error)?'same-error':'different-error';
      row.candidates=candidates(refs,snapshot.open,snapshot.pulls[i].branch,row.error);
      // Match only within one repository and target revision, across distinct PRs.
      const key=JSON.stringify([snapshot.pulls[i].branch,item.base,row.step,row.error]);
      if(!links.has(key))links.set(key,[]);
      links.get(key).push({item,row});
    }
  }
  for(const group of links.values()){
    const related=[...new Set(group.map(x=>x.item.ref))];
    for(const {item,row} of group){
      row.peers=related.filter(x=>x!==item.ref);
      row.advice=row.baseline==='same-error'?'upstream':
        row.peers.length?'shared':'investigate';
    }
  }
}

export async function triage(client,{pr,compare=[],expectedHead,includePrivate=false},guard={}){
  requireValue(Array.isArray(compare)&&compare.length<batchSize&&typeof includePrivate==='boolean'&&
    (expectedHead===undefined||(typeof expectedHead==='string'&&sha.test(expectedHead))),
    'Use 1–8 PRs from one repository. Check the optional expectedHead.');
  const refs=[pr,...compare].map(pullRef);
  requireValue(new Set(refs.map(r=>r.number)).size===refs.length&&
    refs.every(r=>r.repo.toLowerCase()===refs[0].repo.toLowerCase()),'Use distinct PRs in the same repository.');
  let snap=await snapshot(client,refs,includePrivate,guard.heads?guard:{...guard,heads:[expectedHead?.toLowerCase()]});
  const jobs=new Map(),items=snap.pulls.map(p=>collect(p,jobs));
  if(jobs.size){
    await loadJobs(client,refs[0].repo,jobs);
    const latest=await snapshot(client,refs,includePrivate,{login:snap.login,heads:items.map(i=>i.head)});
    requireValue(markers(latest.pulls)===markers(snap.pulls),'CI changed during inspection. Refresh.','STALE_CHECKS');
    snap=latest;
  }
  decide(items,refs,snap);
  const rows=items.flatMap(x=>x.incidents);
  return {format:'ping.triage/1',at:new Date().toISOString(),repository:refs[0].repo,items,
    counts:{prs:items.length,failedChecks:items.reduce((n,r)=>n+r.failedChecks,0),incidents:rows.length,
      deployments:rows.filter(r=>r.kind==='deployment').length,unknown:rows.filter(r=>r.advice==='unknown').length},
    partial:items.some(r=>r.partial)||rows.some(r=>[r.log,r.baseLog].some(l=>['limit','unavailable','mismatch'].includes(l)))};
}
