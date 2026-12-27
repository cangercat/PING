#!/usr/bin/env node
import {createService} from './src/service.mjs';
import {call,serveMcp,tools} from './src/protocol.mjs';
import {github,cleanError,requireValue} from './src/github.mjs';
import {openPage,startBoard} from './src/local.mjs';

const help=`小叮 PING · PR Inbox & Notification Gateway
  node ping.mjs board [--private] [--no-open]    本地收件箱
  node ping.mjs inbox [--private]                输出 JSON
  node ping.mjs inspect OWNER/REPO#123 [--diff]  查看评审与检查
  node ping.mjs triage OWNER/REPO#123 [OWNER/REPO#124 …] [--private]  只读核对 1–8 条 PR 的失败原因
  node ping.mjs fix OWNER/REPO#123 --task "..." [--provider codex] [--test node] [--publish --message "..."]
  node ping.mjs doctor                           查找本机模型 CLI
  node ping.mjs config [get|auto|prompt]          检查设置、自动选择或生成提示词
  node ping.mjs config validate|apply             从标准输入校验或应用设置
  node ping.mjs schema                           输出工具定义
  node ping.mjs mcp                              启动标准输入输出协议
  node ping.mjs fix|run|create|link              从标准输入读取 JSON
  node ping.mjs call                             从标准输入读取 {name,arguments}
GitHub 写操作由调用方决定，使用当前 gh 账号，执行前不另行弹窗。
`;
function output(data){
  process.stdout.write(JSON.stringify(data,null,2)+'\n');
  if(data?.ok===false)process.exitCode=1;
}
async function read(raw=false){
  requireValue(!process.stdin.isTTY,'Read a JSON object from stdin. See README.');
  let text='';
  process.stdin.setEncoding('utf8');
  for await(const chunk of process.stdin){text+=chunk;requireValue(text.length<=8*1024*1024,'Input exceeds 8 MiB')}
  if(raw)return text;
  try{return JSON.parse(text.replace(/^\uFEFF/,''))}catch{throw Error('Invalid JSON on stdin')}
}
async function main([cmd='board',...args]){
  if(['-h','--help','help'].includes(cmd)){console.log(help);return}
  const service=createService(github());
  const includePrivate=args.includes('--private');
  const flags=(allowed=[])=>requireValue(args.every(a=>allowed.includes(a)),'Unexpected option. Run --help.');
  switch(cmd){
    case 'board':{
      flags(['--private','--no-open']);
      const board=await startBoard(service,{includePrivate});
      console.log('小叮 PING　'+board.url+'\n按 Ctrl+C 关闭。请勿分享本地地址。');
      if(!args.includes('--no-open'))openPage(board.url);
      return;
    }
    case 'inbox':flags(['--private']);return output(await service.ping_inbox({includePrivate}));
    case 'triage':{
      const [pr,...compare]=args.filter(a=>a!=='--private');
      return output(await service.ping_triage({pr,compare,includePrivate}));
    }
    case 'inspect':{const pr=args.shift();flags(['--diff']);return output(await service.ping_inspect({pr,diff:args.includes('--diff')}))}
    case 'mcp':flags();return serveMcp(service);
    case 'schema':flags();return output(tools);
    case 'doctor':flags();return output(await service.ping_doctor());
    case 'config':{
      const action=args.shift()||'get';
      flags(action==='prompt'?['--en']:[]);
      const request={action,language:args.includes('--en')?'en':'zh'};
      if(action==='apply'||action==='validate')request.text=await read(true);
      const result=await service.ping_config(request);
      if(result.prompt)return console.log(result.prompt);
      return output(result);
    }
    case 'call':{flags();const r=await read();return output(await call(service,r.name,r.arguments))}
    case 'fix':{
      if(!args.length)return output(await call(service,'ping_fix',await read()));
      const input={pr:args.shift()};
      while(args.length){
        const arg=args.shift();
        if(arg==='--publish'){input.publish=true;continue}
        requireValue(['--test','--provider','--task','--thread','--mode','--message','--install','--expectedHead'].includes(arg)&&args.length&&!args[0].startsWith('--'),'Invalid fix option or missing value');
        input[arg.slice(2)]=args.shift();
      }
      return output(await call(service,'ping_fix',input));
    }
    case 'run':case 'link':case 'create':flags();return output(await call(service,'ping_'+cmd,await read()));
    default:throw Error('Unknown command. Run node ping.mjs --help.');
  }
}
main(process.argv.slice(2)).catch(e=>output({ok:false,error:cleanError(e)}));
