import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createSession} from '../../skills/browser-use-with-jev/sidebar.mjs';
import {createDOMTab} from '../../skills/browser-use-with-jev/sidebar-dom.mjs';
export async function actionSuite({definitions,openTab,configs,artifactDir,sourceHashes}){
await mkdir(artifactDir,{mode:0o700});const active=[];let tick=0;
const report={sourceHashes,cases:definitions.map(d=>({id:d.id,status:'pending',verified:0,total:d.stages().length,stages:[]}))};
const snapshot=()=>({status:report.cases.every(c=>!['pending','running'].includes(c.status))?'complete':'running',cases:report.cases.map(c=>({id:c.id,status:c.status,verified:c.verified,total:c.total,handoff:c.handoff,actions:c.metrics?.executedActions,requests:c.metrics?.apiRequests}))});
async function finish(c,a){if(a){c.metrics=a.session.metrics();c.observer=a.backend.observationMetrics();await a.session.saveLog(join(artifactDir,c.id+'-trace.json'));await writeFile(join(artifactDir,c.id+'.png'),await a.backend.getScreenshot());}await writeFile(join(artifactDir,c.id+'-result.json'),JSON.stringify(c,null,2))}
return {snapshot,results:()=>structuredClone(report),async wait({timeoutMs=20000}={}){
await Promise.all(definitions.map(async(d,i)=>{const c=report.cases[i];if(!['pending','running'].includes(c.status))return;let a=active[i];try{
if(!a){const tab=await openTab(d,i);const backend=createDOMTab(tab,{duplicateInputs:true,duplicateButtons:true,duplicateToggles:true,formMetadata:true});const session=createSession(backend,{...configs[i],allowedOrigins:['http://127.0.0.1:8876'],maxSteps:30,bufferedFormGuard:true,historyScope:'goal',minConfidence:0.65,completionGuard:true,verificationStability:'predicate',verificationRetries:2,actionSettleMs:500});a=active[i]={tab,backend,session,stages:d.stages()};c.status='running';return}
if(!a.runner){const s=a.stages[c.verified];a.runner=a.session.start(s.task,{verify:s.verify,maxTotalSteps:30,maxTotalMs:150000})}
const r=await a.runner.wait({timeoutMs});c.metrics=a.session.metrics();if(r.status==='running')return;
c.stages.push({id:a.stages[c.verified].id,status:r.status,handoff:r.handoff});if(r.status==='verified'){c.verified++;a.runner=null;if(c.verified===c.total){c.status='verified';await finish(c,a)}}else{c.status=r.status;c.handoff=r.handoff;await finish(c,a)}
}catch(e){c.status='error';c.error=String(e.message).slice(0,500);await finish(c,a)}}));
await writeFile(join(artifactDir,`checkpoint-${++tick}.json`),JSON.stringify(report,null,2));if(snapshot().status==='complete')await writeFile(join(artifactDir,'results.json'),JSON.stringify(report,null,2));return snapshot()}}}
