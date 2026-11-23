import {spawn} from 'node:child_process';
const base=process.argv[2];
for(let i=0;i<5;i++){const p=spawn(process.execPath,['skills/browser-use-with-jev/sidebar-worker.mjs','--session-dir',base+'-'+i,'--max-requests','750','--idle-timeout','600'],{stdio:'inherit'});p.on('exit',code=>console.log('worker',i,'exit',code))}
