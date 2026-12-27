import {createServer} from 'node:http';
import {randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {cleanError} from './github.mjs';
import {batchSize} from './triage.mjs';

export function openPage(url){
  const [app,...args]=process.platform==='win32'?['rundll32.exe','url.dll,FileProtocolHandler',url]:
    process.platform==='darwin'?['open',url]:['xdg-open',url];
  const proc=spawn(app,args,{detached:true,stdio:'ignore',windowsHide:true,shell:false});
  proc.on('error',()=>console.error('请手动打开上面的本地地址。'));
  proc.unref();
}
export async function startBoard(service,{includePrivate=false}={}){
  const key=randomBytes(24).toString('hex');
  const base='/'+key+'/';
  const files=new Map();
  for(const [name,type] of [['index.html','text/html'],['app.js','text/javascript'],['setup.js','text/javascript'],['style.css','text/css']]){
    files.set(name,{type,content:await readFile(new URL('../web/'+name,import.meta.url))});
  }
  let inflight=null,last=null,savedAt=0,revision=0,diagnosing=false;
  async function inbox(){
    if(last&&Date.now()-savedAt<10000)return last;
    const current=revision;
    if(!inflight)inflight=service.ping_inbox({includePrivate}).then(data=>{
      if(revision===current){last=data;savedAt=Date.now()}
      return data;
    }).finally(()=>{if(revision===current)inflight=null});
    return inflight;
  }
  const server=createServer(async(req,res)=>{
    const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
      'Cross-Origin-Resource-Policy':'same-origin','X-Frame-Options':'DENY',
      'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"};
    function send(code,body='',type='text/plain'){
      res.writeHead(code,{...headers,'Content-Type':type+'; charset=utf-8'});res.end(body);
    }
    if(req.headers.host!==host||!req.url.startsWith(base)||
       (req.headers.origin&&req.headers.origin!=='http://'+host)||req.headers['sec-fetch-site']==='cross-site')return send(404);
    const name=req.url.slice(base.length)||'index.html';
    // No generic tool dispatcher on HTTP. Only the structured local settings form can POST.
    if(name==='settings'&&service.ping_config){
      const json=(status,value)=>send(status,JSON.stringify(value),'application/json');
      try{
        if(req.method==='GET')return json(200,await service.ping_config({action:'get'}));
        if(req.method!=='POST'||req.headers.origin!=='http://'+host||req.headers['x-ping-settings']!=='1'||
          req.headers['content-type']!=='application/json')return send(404);
        let body='',size=0;
        req.setEncoding('utf8');
        for await(const chunk of req){
          size+=Buffer.byteLength(chunk);
          if(size>32768)return json(413,{ok:false,issues:[{field:'config',code:'SIZE'}]});
          body+=chunk;
        }
        let input;
        try{input=JSON.parse(body)}catch{return json(400,{ok:false,issues:[{field:'config',code:'JSON'}]})}
        const result=await service.ping_config(input);
        if(result.saved){revision++;inflight=null;last=null}
        return json(result.ok?200:400,result);
      }catch(e){return json(400,{ok:false,error:cleanError(e)})}
    }
    if(req.method!=='GET')return send(404);
    if(files.has(name)){const file=files.get(name);return send(200,file.content,file.type)}
    if(name.startsWith('triage?')&&req.headers['x-ping-triage']==='1'&&service.ping_triage){
      // The browser can only select CI rows that are already in this account's inbox.
      // No user-supplied GitHub path, GH identity, log URL or write tool reaches gh.
      const params=new URLSearchParams(name.slice(name.indexOf('?')+1));
      const pr=params.get('pr'),group=last?.groups.find(g=>g.refs.includes(pr));
      if(!group||params.size!==1)return send(404);
      const offset=group.refs.indexOf(pr);
      if(offset%batchSize!==0)return send(404);
      const refs=group.refs.slice(offset,offset+batchSize);
      const rows=refs.map(ref=>last.items.find(x=>x.ref===ref));
      if(!rows.every(row=>row?.signals.includes('ci')&&(includePrivate||!row.private)))return send(404);
      const json=(status,value)=>send(status,JSON.stringify(value),'application/json');
      if(diagnosing)return json(429,{error:{code:'BUSY'}});
      const prior=last;
      diagnosing=true;
      try{
        const report=await service.ping_triage({pr,compare:refs.slice(1),includePrivate,
          guard:{login:prior.login,heads:rows.map(x=>x.head)}});
        if(last!==prior)return json(409,{error:{code:'STALE_HEAD'}});
        return json(200,report);
      }catch(e){return json(502,{error:{code:cleanError(e).code}})}
      finally{diagnosing=false}
    }
    if(name!=='inbox')return send(404);
    try{send(200,JSON.stringify(await inbox()),'application/json')}
    catch(e){send(502,JSON.stringify({error:cleanError(e)}),'application/json')}
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
  const host='127.0.0.1:'+server.address().port;
  return {url:'http://'+host+base,close:()=>{server.close();server.closeAllConnections()}};
}
