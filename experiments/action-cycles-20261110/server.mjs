import http from 'node:http';
import {readFile, mkdir, writeFile, appendFile} from 'node:fs/promises';
import {join} from 'node:path';
const root = process.env.ACTION_ARTIFACT_DIR;
if (!root) throw new Error('ACTION_ARTIFACT_DIR required');
await mkdir(root,{recursive:true,mode:0o700});
const stores = new Map();
const seed = () => ({records:[{name:'Alpha',note:'Keep original',category:'General',priority:'Normal',amount:'1',approved:false,archived:false},{name:'Beta',note:'Keep original',category:'General',priority:'Normal',amount:'2',approved:false,archived:false}],events:[]});
http.createServer(async(req,res)=>{try{
 const u=new URL(req.url,'http://127.0.0.1:8876');const id=u.searchParams.get('case');
 if(u.pathname==='/state' && /^[a-z0-9-]+$/.test(id??'')){
  if(!stores.has(id))stores.set(id,seed());
  if(req.method==='POST'){let body='';for await(const c of req)body+=c;const event=JSON.parse(body);const s=stores.get(id);
   const r=s.records.find(r=>r.name===event.name);
   if(event.op==='create'){if(s.records.some(r=>r.name===event.record.name))throw Error('duplicate');s.records.push(event.record);}
   else if(event.op==='edit'&&r)Object.assign(r,event.patch);
   else if(event.op==='archive'&&r)r.archived=true;
   else if(event.op==='restore'&&r)r.archived=false;
   else if(event.op==='bulk')for(const r of s.records.filter(r=>event.names.includes(r.name)))r.priority='Urgent';
   else if(event.op==='link'&&r)r.link=event.target;
   else throw Error('invalid event');
   s.events.push(event);await writeFile(join(root,id+'.json'),JSON.stringify(s,null,2),{mode:0o600});
   await appendFile(join(root,'audit.jsonl'),JSON.stringify({id,...event,at:new Date().toISOString()})+'\n',{mode:0o600});
  }
  res.setHeader('Content-Type','application/json');res.end(JSON.stringify(stores.get(id)));return;
 }
 res.setHeader('Content-Type','text/html');res.end(await readFile(new URL('./workspace.html',import.meta.url)));
}catch(e){res.statusCode=400;res.end(String(e.message))}}).listen(8876,'127.0.0.1',()=>console.log('Action lab ready on 127.0.0.1:8876'));
