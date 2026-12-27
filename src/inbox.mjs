import {requireValue,cleanError,pullRef} from './github.mjs';

const author='author { login __typename }';
const last='comments(last:4){pageInfo{hasPreviousPage} nodes{url createdAt '+author+'}}';
const search=`query Inbox($q:String!,$cursor:String){
  viewer{login}
  search(query:$q,type:ISSUE,first:35,after:$cursor){
    pageInfo{endCursor hasNextPage} issueCount
    nodes{ ... on PullRequest {
      url title isDraft updatedAt reviewDecision headRefOid mergeable
      repository{nameWithOwner isPrivate}
      ${last}
      reviews(last:4){nodes{state url submittedAt ${author}}}
      reviewThreads(first:30){pageInfo{hasNextPage} nodes{isResolved isOutdated ${last}}}
      commits(last:1){nodes{commit{oid statusCheckRollup{state}}}}
    }}
  }
}`;
const details=`query Inspect($owner:String!,$name:String!,$number:Int!,$after:String){
  repository(owner:$owner,name:$name){
    pullRequest(number:$number){
      id url title body state updatedAt headRefOid headRefName headRepository{nameWithOwner}
      baseRefName mergeable reviewDecision isDraft
      commits(last:1){nodes{commit{oid statusCheckRollup{state}}}}
      comments(last:30){pageInfo{hasPreviousPage} nodes{url body createdAt ${author}}}
      reviews(last:20){pageInfo{hasPreviousPage} nodes{url body state submittedAt ${author}}}
      reviewThreads(first:40,after:$after){
        pageInfo{hasNextPage endCursor}
        nodes{id isResolved isOutdated path line viewerCanResolve
          comments(last:10){pageInfo{hasPreviousPage} nodes{url body createdAt ${author}}}
        }
      }
    }
  }
}`;
export function isBot(c){
  return c?.author?.__typename==='Bot'||/\[bot\]$/i.test(c?.author?.login||'');
}
function otherLast(group,login){
  const last=group?.nodes?.filter(c=>c?.author?.login&&!isBot(c)).at(-1);
  return last&&last.author.login.toLowerCase()!==login.toLowerCase()?last:null;
}
export function summarize(p,login){
  const ref=pullRef(p.url);
  const head=p.commits.nodes[0]?.commit;
  const checks=head?.statusCheckRollup?.state||'NONE';
  const threads=p.reviewThreads.nodes.filter(t=>!t.isResolved&&!t.isOutdated);
  const pending=threads.map(t=>otherLast(t.comments,login)).filter(Boolean);
  const lastComment=otherLast(p.comments,login);
  const review=p.reviews.nodes.filter(c=>c.state==='CHANGES_REQUESTED').at(-1);
  const signals=[];
  if(p.reviewDecision==='CHANGES_REQUESTED')signals.push('changes');
  if(pending.length)signals.push('thread');
  if(lastComment)signals.push('comment');
  if(['FAILURE','ERROR'].includes(checks))signals.push('ci');
  if(p.mergeable==='CONFLICTING')signals.push('conflict');
  if(!signals.length)signals.push(p.isDraft?'draft':p.reviewDecision==='APPROVED'?'approved':'waiting');
  return {ref:ref.ref,repo:ref.repo,url:ref.url,title:p.title,head:p.headRefOid,updatedAt:p.updatedAt,
    private:p.repository.isPrivate,draft:p.isDraft,checks,signals,review:p.reviewDecision,
    threadCount:threads.length,threadTruncated:p.reviewThreads.pageInfo.hasNextPage,
    botLast:isBot(p.comments.nodes.at(-1)),failureNames:[],
    activityUrl:(signals[0]==='changes'&&review?.url)||pending[0]?.url||lastComment?.url||
      (signals.includes('ci')?ref.url+'/checks':ref.url)};
}
const order=['changes','thread','comment','ci','conflict','approved','draft','waiting'];
export function groupInbox(rows){
  const groups=new Map();
  for(const r of rows){
    const priority=r.signals[0];
    const grouped=priority==='ci'&&r.failureNames.length&&r.signals.length===1;
    const id=grouped?JSON.stringify([r.repo,r.failureNames]):r.ref;
    if(!groups.has(id))groups.set(id,{id,priority,refs:[],checks:r.failureNames});
    groups.get(id).refs.push(r.ref);
  }
  return [...groups.values()].sort((a,b)=>order.indexOf(a.priority)-order.indexOf(b.priority));
}
async function checkNames(client,r){
  const text=await client.exec(['pr','checks',r.url,'--json','name,workflow,bucket']);
  return [...new Set(JSON.parse(text).filter(c=>c.bucket==='fail').map(c=>[c.workflow,c.name].filter(Boolean).join(' / ')))].sort();
}
export async function getInbox(client,{includePrivate=false}={}){
  requireValue(typeof includePrivate==='boolean','includePrivate must be boolean');
  const q='is:pr is:open author:@me sort:updated-desc'+(includePrivate?'':' is:public');
  const items=[],warnings=[],seen=new Set();
  let login='',cursor=null,total=0;
  do{
    const {search:page,viewer}=await client.gql(search,{q,cursor});
    if(login)requireValue(viewer.login===login,'GitHub identity changed during refresh. Retry.','ACCOUNT_CHANGED');
    login=viewer.login;total=page.issueCount;
    for(const p of page.nodes){
      if(!p?.url||seen.has(p.url)||(!includePrivate&&p.repository.isPrivate))continue;
      seen.add(p.url);items.push(summarize(p,login));
    }
    cursor=page.pageInfo.hasNextPage?page.pageInfo.endCursor:null;
  }while(cursor&&items.length<1000);
  if(total>items.length)warnings.push({code:'PARTIAL',total,received:items.length});
  const queue=items.filter(r=>r.signals.includes('ci'));
  async function worker(){
    while(queue.length){
      const r=queue.shift();
      try{r.failureNames=await checkNames(client,r)}
      catch(e){warnings.push({ref:r.ref,code:cleanError(e).code})}
    }
  }
  await Promise.all([worker(),worker(),worker()]);
  const groups=groupInbox(items);
  const focus=groups.filter(g=>order.indexOf(g.priority)<5);
  return {format:'ping.inbox/1',login,at:new Date().toISOString(),total,received:items.length,
    repositories:new Set(items.map(x=>x.repo)).size,attention:focus.length,attentionPRs:focus.flatMap(g=>g.refs).length,
    groups,items,warnings};
}

export async function inspect(client,{pr,diff=false}){
  requireValue(typeof diff==='boolean','diff must be boolean');
  const {owner,name,number,url}=pullRef(pr);
  let item=null,after=null;
  do{
    const data=await client.gql(details,{owner,name,number,after});
    const p=data.repository?.pullRequest;
    requireValue(p&&p.url.toLowerCase()===url.toLowerCase(),'Pull request not found','NOT_FOUND');
    if(!item)item=p;
    else{
      requireValue(p.headRefOid===item.headRefOid,'Branch changed while reading. Refresh.','STALE_HEAD');
      item.reviewThreads.nodes.push(...p.reviewThreads.nodes);
      item.reviewThreads.pageInfo=p.reviewThreads.pageInfo;
    }
    after=p.reviewThreads.pageInfo.hasNextPage?p.reviewThreads.pageInfo.endCursor:null;
  }while(after);
  const result={format:'ping.pr/1',head:item.headRefOid,pr:item,checks:[]};
  try{
    result.checks=JSON.parse(await client.exec(['pr','checks',url,'--json','name,workflow,bucket,state,link']));
  }catch(e){result.checkError=cleanError(e)}
  if(diff){
    const patch=await client.exec(['pr','diff',url,'--color','never']);
    result.diff=patch.slice(0,200000);result.diffTruncated=patch.length>result.diff.length;
  }
  return result;
}
