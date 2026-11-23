// Freeze a complete runnable source tree outside Git before each live round.
import { mkdir, readdir, copyFile, writeFile, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, join, isAbsolute } from 'node:path';

const destination = process.argv[2];
if (!isAbsolute(destination ?? '')) throw new Error('Supply a fresh absolute snapshot directory');
await mkdir(destination, { mode: 0o700 });
const files = [];
for (const directory of ['skills/browser-use-with-jev', 'examples']) {
  await mkdir(join(destination, directory), { recursive: true, mode: 0o700 });
  for (const name of await readdir(directory)) if (name.endsWith('.mjs')) files.push(join(directory, name));
}
const hashes = {};
for (const file of files) {
  const content = await readFile(file); hashes[file] = createHash('sha256').update(content).digest('hex');
  await copyFile(resolve(file), join(destination, file));
}
await writeFile(join(destination, 'source-hashes.json'), JSON.stringify(hashes, null, 2), { flag: 'wx', mode: 0o600 });
console.log(JSON.stringify({ destination, files: files.length }));
