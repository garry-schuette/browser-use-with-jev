import {readFile,readdir,writeFile,mkdir,cp} from 'node:fs/promises';
import {join} from 'node:path';
import {definitions,manifest} from './tasks.mjs';
const destination=process.argv[2]??'artifacts/action-cycles-20261110';
await mkdir(destination,{recursive:true});const rounds=[];
const pristine=(r,name,amount)=>r?.name===name&&r.note==='Keep original'&&r.category==='General'&&r.amount===amount&&!r.approved&&!r.archived&&!r.link&&r.priority==='Normal';
for(const dir of (await readdir('/tmp')).filter(n=>/^jev-action-r\d-.*-results$/.test(n)).sort()){
const raw=JSON.parse(await readFile(join('/tmp',dir,'results.json'),'utf8'));const round=Number(dir.match(/-r(\d)-/)[1]);const attempt=dir.slice(`jev-action-r${round}-`.length,-'-results'.length);const tasks=definitions(round,attempt);const cases=[];
for(let i=0;i<5;i++){const c=raw.cases[i],d=tasks[i];let s;try{s=JSON.parse(await readFile('/tmp/jev-action-state-20261110/'+c.id+'.json','utf8'))}catch(error){if(error.code!=='ENOENT')throw error;s={records:[{name:'Alpha',note:'Keep original',category:'General',priority:'Normal',amount:'1',approved:false,archived:false},{name:'Beta',note:'Keep original',category:'General',priority:'Normal',amount:'2',approved:false,archived:false}],events:[]}};
const target=s.records.find(r=>r.name===(round===1||round===2||round===3?d.name:'Alpha'));const alpha=s.records.find(r=>r.name==='Alpha'),beta=s.records.find(r=>r.name==='Beta');const note=['Owners assigned','Inspect seals','Room confirmed','Reproduction checked','Review complete'][i];
let storageAccepted=false;
if(round===1)storageAccepted=s.records.length===3&&target?.note===note+' — verified'&&target.approved&&!target.archived&&pristine(alpha,'Alpha','1')&&pristine(beta,'Beta','2')&&s.events.some(e=>e.op==='create')&&s.events.some(e=>e.op==='edit');
if(round===2)storageAccepted=s.records.length===2&&target?.note===note&&target.priority==='Urgent'&&!target.archived&&beta?.archived&&beta.note==='Keep original'&&beta.priority==='Normal'&&s.events.some(e=>e.op==='edit'&&e.name==='Alpha')&&s.events.some(e=>e.op==='archive'&&e.name==='Beta');
if(round===3)storageAccepted=s.records.length===3&&target?.note===note&&target.category==='Research'&&target.link==='Alpha'&&!target.archived&&pristine(alpha,'Alpha','1')&&pristine(beta,'Beta','2');
if(round===4)storageAccepted=s.records.length===2&&alpha?.note===note&&alpha.amount===String(i+3)&&alpha.priority==='Urgent'&&beta?.priority==='Urgent'&&beta.note==='Keep original'&&beta.amount==='2'&&s.events.some(e=>e.op==='bulk'&&JSON.stringify(e.names)===JSON.stringify(['Alpha','Beta']));
if(round===5)storageAccepted=s.records.length===2&&alpha?.note===note&&alpha.approved&&!alpha.archived&&pristine(beta,'Beta','2')&&['edit','archive','restore'].every(op=>s.events.some(e=>e.op===op&&e.name==='Alpha'));
const result={...c,storageAccepted,fullPass:c.status==='verified'&&storageAccepted,events:s.events.length};if(c.status==='verified'&&!storageAccepted)throw Error('False acceptance: '+c.id);cases.push(result);
await writeFile(join(destination,c.id+'-storage.json'),JSON.stringify(s,null,2));
}
rounds.push({round,attempt,cases,passes:cases.filter(c=>c.fullPass).length});await cp(join('/tmp',dir),join(destination,dir),{recursive:true});
}
const result={scope:'Local stateful fixture; real CUA DOM execution and configured Jev API; five task families, five domain parameterizations per round; not a real-site generalization benchmark.',manifest,rounds};await writeFile(join(destination,'summary.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(rounds.map(r=>({round:r.round,attempt:r.attempt,passes:r.passes,cases:r.cases.map(c=>[c.status,c.storageAccepted])})),null,2));
