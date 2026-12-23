import {readFileSync,statSync,mkdirSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {registerClient,issueCode,exchangeCode,pkceS256} from '../../src/mcp/auth.js';
import {startSchedulePreview} from './schedulePreview.js';
import {exportSourceCue} from '../../src/sourceClip.js';
import {registerExportedClip} from '../../src/sourceClipAssets.js';
if((process.argv.includes('--preview-source-attachment')||process.argv.includes('--preview-review-inbox')||process.argv.includes('--preview-preparations'))) {
 const preview=await startSchedulePreview();
 const path=fileURLToPath(new URL('../../../../docs/qa/postpath-private-owner-test.mp4',import.meta.url));
 const bytes=readFileSync(path);
 const imported=await preview.engine.importSource({profile_id:'alpha',name:'reviewed-recording.txt',text:'Synthetic recording excerpt for owner review. Nothing will publish.',channels:['youtube'],recording:{name:'fixture.mp4',sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length,last_modified:statSync(path).mtime.toISOString(),duration_seconds:3},cues:[{start_seconds:.5,end_seconds:1.5,label:'Owner reviewed excerpt'}]});
 const root=join(preview.engine.store.homePaths.mediaDir,'source-exports');if(!existsSync(root))mkdirSync(root);
 const result=exportSourceCue({source:imported.source,recordingPath:path,outputRoot:root});
 const asset=registerExportedClip(preview.engine.store,imported.source,result);
 if(process.argv.includes('--preview-review-inbox')) {
 for(const id of ['alpha','beta']){preview.engine.store.saveConnection({profile_id:id,platform:'x',user_id:id+'-fixture',account_label:'@'+id+'-fixture'},{access_token:'fixture-only'});await preview.engine.createDraft({profile_id:id,platform:'x',title:id+' launch update',caption:'Synthetic '+id+' launch update. No publishing.'});}
 preview.engine.store.saveConnection({profile_id:'alpha',platform:'youtube',channel_id:'alpha-fixture-channel',account_label:'Alpha fixture channel'},{access_token:'fixture-only'});
 await preview.engine.attachSourceClip({profile_id:'alpha',post_id:imported.posts[0].id,asset_id:asset.id,sha256:asset.sha256});
 }
 if(process.argv.includes('--preview-preparations')) {
 const clients=[];for(const [brand,name]of [['alpha','Alpha Studio'],['beta','Beta Books']]) {
 const imp=await preview.engine.importSource({profile_id:brand,name:'StreamYard-reviewed.txt',text:'Synthetic '+name+' StreamYard cue sheet. First clip: useful checklist. Second clip: next week planning. No provider access or publishing.',channels:['youtube'],recording:{name:'fixture.mp4',sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length,last_modified:statSync(path).mtime.toISOString(),duration_seconds:3},cues:[{start_seconds:0,end_seconds:1,label:'Checklist'},{start_seconds:1,end_seconds:2.5,label:'Planning'}]});
 for(let cueIndex=0;cueIndex<2;cueIndex++)registerExportedClip(preview.engine.store,imp.source,exportSourceCue({source:imp.source,recordingPath:path,outputRoot:root,cueIndex}));
 preview.engine.store.saveConnection({profile_id:brand,platform:'youtube',channel_id:brand+'-fixture-channel',account_label:'@'+brand+'-fixture'},{access_token:'fixture-only'});
 if(process.argv.includes('--preview-growth')) {
 preview.engine.growth.saveBrief({profile_id:brand,revision:0,audience:name+' fixture audience',voice:'Clear and useful',approved_claims:'Synthetic reviewed facts only',exclusions:'No unverified guarantees, unrelated brands or inbox data',offer_link:'https://example.com/'+brand,chosen_account:{platform:'youtube',account_id:brand+'-fixture-channel'}});
 preview.engine.growth.saveEvidence({profile_id:brand,platform:'youtube',account_id:brand+'-fixture-channel',account_label:'@'+brand+'-fixture',title:'[Fixture] Review one useful organic topic',detail:'Synthetic owner-entered platform suggestion. Not a quota or publishing receipt.',source_type:'platform',kind:'suggestion',status:'todo',checked_at:new Date().toISOString(),source_url:'https://studio.youtube.com/'});
 preview.engine.growth.saveEvidence({profile_id:brand,platform:'youtube',account_id:brand+'-fixture-channel',account_label:'@'+brand+'-fixture',title:'[Fixture] Owner checked caption clarity',source_type:'manual',kind:'check',status:'done',checked_at:brand==='alpha'?new Date().toISOString():null});
 preview.engine.growth.saveEvidence({profile_id:brand,platform:'youtube',account_id:brand+'-fixture-channel',account_label:'@'+brand+'-fixture',title:'[Fixture] Run one ad',source_type:'platform',kind:'suggestion',status:'todo',checked_at:new Date().toISOString()});
 }
 const verifier='fixture-worker-'.repeat(5),url='http://127.0.0.1:48461',reg=registerClient(preview.engine.store,{redirect_uris:['http://127.0.0.1:9/cb'],client_name:'Synthetic SDK worker / '+name}),code=issueCode(preview.engine.store,{client_id:reg.client_id,redirect_uri:'http://127.0.0.1:9/cb',code_challenge:pkceS256(verifier),resource:url+'/mcp'},['jobs:work']);
 const token=exchangeCode(preview.engine.store,{code,redirectUri:'http://127.0.0.1:9/cb',verifier,resource:url+'/mcp'}).access_token;
 if(process.argv.includes('--fixture-worker')){const client=new Client({name:'Deterministic synthetic preparation worker',version:'1'});await client.connect(new StreamableHTTPClientTransport(new URL(url+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+token}}}));clients.push({client,brand});}
 }
 let busy=false;const timer=setInterval(async()=>{if(busy)return;busy=true;try{for(const {client,brand}of clients){const call=async(name,args={})=>{const r=await client.callTool({name,arguments:args});if(r.isError)throw Error('Fixture worker result rejected');return JSON.parse(r.content[0].text);};const {jobs}=await call('list_preparations');for(const job of jobs.filter(j=>j.state==='queued')){const c=await call('claim_preparation',{job_id:job.id,revision:job.revision});console.log('FIXTURE SDK claimed '+job.id+' revision '+job.revision);await call('update_preparation',{job_id:job.id,revision:job.revision,claim_token:c.claim_token,state:'running',progress:'Deterministic fixture worker reading selected cue-sheet text; no model/provider call.'});await new Promise(resolve=>setTimeout(resolve,6000));try{const r=await call('update_preparation',{job_id:job.id,revision:job.revision,claim_token:c.claim_token,drafts:c.assets.map((a,i)=>({title:brand+' fixture clip '+(i+1),caption:c.sources[i].text.slice(0,2200)}))});console.log('FIXTURE SDK saved '+JSON.stringify(r.draft_ids));}catch{console.log('FIXTURE SDK stale/cancelled result rejected; no retry.');}}}}catch(e){console.log('Fixture worker unavailable: '+e.message);}finally{busy=false;}},3000);
 process.on('SIGINT',()=>clearInterval(timer));console.log('Ask AI fixture: http://127.0.0.1:48461/owner/prepare / deterministic SDK worker '+(clients.length?'enabled':'offline; add --fixture-worker to demonstrate progress'));
 }
 console.log(JSON.stringify({source_id:imported.source.id,asset_id:asset.id,sha256:asset.sha256,url:'http://127.0.0.1:48461/owner/sources'}));
 for(const signal of ['SIGINT','SIGTERM'])process.on(signal,async()=>{await preview.stop();process.exit(0);});
}
