// Loopback fixtures only. Refuse to overwrite an existing preview.
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {seedRetrieval} from './jarvis-retrieval.mjs';
import {createSharingFixture} from './sharing-browser-fixture.mjs';

const key=process.argv[2];
if(!/^retrieval-\d+$/.test(key||''))throw Error('Use a fresh retrieval-<number> fixture');
const dir='.sites-runtime/'+key;
await mkdir('.sites-runtime',{recursive:true});
await mkdir(dir);
const {docs}=JSON.parse(await readFile(new URL('../fixtures/jarvis-retrieval.json',import.meta.url),'utf8'));
const {service,dispose}=await createSharingFixture({persist:dir+'/state'});
try {
  const targets=await seedRetrieval(service,docs);
  await writeFile(dir+'/targets.json',JSON.stringify(targets),{flag:'wx'});
}finally{await dispose();}
