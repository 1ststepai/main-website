import { registerExportedClip } from '../src/sourceClipAssets.js';
import { resolve, join } from 'node:path';
import { existsSync, mkdirSync } from 'node:fs';
import { createStore } from '../src/store.js';
import { exportSourceCue, noLinks } from '../src/sourceClip.js';
const args=Object.fromEntries(process.argv.slice(2).reduce((rows,value,index,all)=>value.startsWith('--')?[...rows,[value.slice(2),all[index+1]]]:rows,[]));
try {
 if(!args.home || !args.brand || !args.source || !args.recording || !existsSync(join(resolve(args.home),'db.json')))throw new Error('Usage: node bin/export-source-clip.js --home EXISTING_WORKSPACE --brand BRAND --source SOURCE_ID --recording EXPLICIT_SELECTED_FILE --cue 0');
 noLinks(resolve(args.home));noLinks(join(resolve(args.home),'media'));
 const store=createStore({home:resolve(args.home)});const source=store.listSources(args.brand).find(s=>s.id===args.source);
 if(!source)throw new Error('Source not found in selected brand/workspace.');
 const root=join(store.homePaths.mediaDir,'source-exports');if(!existsSync(root))mkdirSync(root);
 const result=exportSourceCue({source,recordingPath:resolve(args.recording),outputRoot:root,cueIndex:Number(args.cue || 0)});
 console.log(JSON.stringify({...result,asset:registerExportedClip(store,source,result)},null,2));
}catch(error){console.error(error.message);process.exitCode=1;}
