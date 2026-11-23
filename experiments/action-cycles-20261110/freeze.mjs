import {cp,mkdir,readFile,writeFile,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join,resolve} from 'node:path';
const out=process.argv[2];await mkdir(out,{mode:0o700});
for(const p of ['skills/browser-use-with-jev','experiments/action-cycles-20261110'])await cp(resolve(p),join(out,p),{recursive:true});
const hashes={};async function walk(p){for(const e of await readdir(join(out,p),{withFileTypes:true})){const f=join(p,e.name);if(e.isDirectory())await walk(f);else hashes[f]=createHash('sha256').update(await readFile(join(out,f))).digest('hex')}}
await walk('skills');await walk('experiments');await writeFile(join(out,'hashes.json'),JSON.stringify(hashes,null,2));console.log(out);
