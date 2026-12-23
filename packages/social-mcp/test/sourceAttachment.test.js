import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,writeFileSync,mkdirSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';import {tmpdir} from 'node:os';import {fileURLToPath} from 'node:url';import {createHash} from 'node:crypto';import {spawnSync} from 'node:child_process';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {createEngine} from '../src/engine.js';import {createDeskServer} from '../src/desk/server.js';import {createSocialMcpServer} from '../src/mcp/tools.js';import {exportSourceCue} from '../src/sourceClip.js';import {registerExportedClip} from '../src/sourceClipAssets.js';import {approvalIsValid,draftContentHash} from '../src/approval.js';
const sha=b=>createHash('sha256').update(b).digest('hex');
test('generated clip IDs: owner preview, shared MCP/UI revision, replacement revokes, brand scope and tamper fail closed',async t=>{
 if(spawnSync('ffmpeg',['-version'],{windowsHide:true}).status!==0||spawnSync('ffprobe',['-version'],{windowsHide:true}).status!==0){t.skip('FFmpeg absent; no generated clip acceptance claimed.');return;}
 const home=mkdtempSync(join(tmpdir(),'postpath-attach-'));const env={SOCIAL_MCP_DESK_PORT:'48651',SOCIAL_MCP_OAUTH_PORT:'48652',POSTPATH_NO_BROWSER:'1',POSTPATH_OWNER_PIN:'fixture-pin',CURSOR_MCP_CONFIG:join(home,'fixture.json')};let attempts=0;
 const engine=createEngine({home,env,fetchImpl:async()=>{attempts++;throw new Error('network blocked');}});const desk=createDeskServer({engine,env,port:48651});
 const {server}=createSocialMcpServer({engine,env,auth:{scopes:['posts:read','drafts:write']}});const [ct,st]=InMemoryTransport.createLinkedPair();const client=new Client({name:'clip-attachment fixture SDK',version:'1'});
 const call=async(name,args)=>{const result=await client.callTool({name,arguments:args});assert.equal(result.isError,undefined,JSON.stringify(result));return JSON.parse(result.content[0].text);};
 try {
 for(const id of ['alpha','beta'])await engine.upsertProfile({id,name:id});
 const recording=fileURLToPath(new URL('../../../docs/qa/postpath-private-owner-test.mp4',import.meta.url)),original=readFileSync(recording);
 const input={profile_id:'alpha',name:'reviewed.txt',text:'Reviewed transcript.',channels:['youtube'],recording:{name:'fixture.mp4',sha256:sha(original),bytes:original.length,last_modified:'2026-12-21T00:00:00Z',duration_seconds:3},cues:[{start_seconds:.5,end_seconds:1.5,label:'one'},{start_seconds:1,end_seconds:2.5,label:'two'}]};
 const imported=await engine.importSource(input);const beta=await engine.importSource({...input,profile_id:'beta'});const post=imported.posts[0];
 const root=join(engine.store.homePaths.mediaDir,'source-exports');mkdirSync(root);
 const first=registerExportedClip(engine.store,imported.source,exportSourceCue({source:imported.source,recordingPath:recording,outputRoot:root,cueIndex:0}));
 const second=registerExportedClip(engine.store,imported.source,exportSourceCue({source:imported.source,recordingPath:recording,outputRoot:root,cueIndex:1}));assert.notEqual(first.sha256,second.sha256);
 await server.connect(st);await client.connect(ct);const {url}=await desk.start({open:false});desk.stopDueLoop();
 assert.equal((await fetch(url+'media/assets/'+first.id)).status,401);
 const signIn=await fetch(url+'owner/session?next=%2F').then(r=>r.text());const csrf=/name="csrf" value="([^"]+)"/.exec(signIn)[1];
 const login=await fetch(url+'owner/session',{method:'POST',redirect:'manual',headers:{origin:url.slice(0,-1),'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({next:'/',csrf,owner_pin:'fixture-pin'})});const cookie=login.headers.get('set-cookie').split(';')[0];
 assert.equal((await call('list_source_clips',{profile_id:'beta'})).assets.length,0);
 const attached=await call('attach_source_clip',{profile_id:'alpha',post_id:post.id,asset_id:first.id,sha256:first.sha256});assert.deepEqual(attached.post.media,[first.id]);assert.deepEqual(attached.post.media_checksums,[first.sha256]);
 const ui=await fetch(url+'api/sources?brand=alpha',{headers:{cookie}}).then(r=>r.json());assert.deepEqual(ui.posts[0].media,attached.post.media);assert.deepEqual(ui.posts[0].media_checksums,attached.post.media_checksums);const mcpPost=await call('get_post_status',{post_id:post.id});assert.deepEqual(mcpPost.post.media,ui.posts[0].media);assert.equal(draftContentHash(mcpPost.post),draftContentHash(ui.posts[0]));assert.equal(ui.assets.length,2);const queue=await call('get_review_queue',{profile_id:'alpha'});assert.equal(queue.posts[0].content_hash,draftContentHash(ui.posts[0]));assert.equal(queue.posts[0].clips[0].id,first.id);assert.equal(queue.worker.always_on,false);assert.ok(!JSON.stringify(queue).includes(home));assert.ok(!JSON.stringify(queue).includes('media_path'));assert.ok(!JSON.stringify(await call('get_review_queue',{profile_id:'beta'})).includes(first.id));
 const preview=await fetch(url+'media/assets/'+first.id,{headers:{cookie}});assert.equal(preview.status,200);assert.equal(preview.headers.get('cache-control'),'no-store');assert.equal(sha(Buffer.from(await preview.arrayBuffer())),first.sha256);
 const approval=await fetch(attached.approval_url,{headers:{cookie}}).then(r=>r.text());assert.match(approval,/<video controls/);assert.ok(approval.includes(first.sha256));
 await engine.ownerDecide({post_id:post.id,decision:'approve'});const before=draftContentHash(engine.store.getPost(post.id));assert.ok(approvalIsValid(engine.store.getPost(post.id)));
 const replaced=await fetch(url+'api/sources/attach',{method:'POST',headers:{cookie,origin:url.slice(0,-1),'content-type':'application/json'},body:JSON.stringify({profile_id:'alpha',post_id:post.id,asset_id:second.id,sha256:second.sha256})});assert.equal(replaced.status,200);assert.equal(approvalIsValid(engine.store.getPost(post.id)),false);assert.notEqual(draftContentHash(engine.store.getPost(post.id)),before);
 await assert.rejects(engine.attachSourceClip({profile_id:'beta',post_id:beta.posts[0].id,asset_id:first.id,sha256:first.sha256}));
 await assert.rejects(engine.updateDraft({post_id:post.id,media_path:engine.store.getAsset(first.id).media_path}));
 assert.equal((await fetch(url+'api/sources/attach',{method:'POST',headers:{origin:url.slice(0,-1),'content-type':'application/json'},body:JSON.stringify({profile_id:'alpha',post_id:post.id,asset_id:first.id,sha256:first.sha256})})).status,401);
 const path=engine.store.getAsset(second.id).media_path;writeFileSync(path,'tampered fixture');assert.equal((await fetch(url+'media/assets/'+second.id,{headers:{cookie}})).status,409);await assert.rejects(engine.publishPost({post_id:post.id,force:true}),{code:'media_unavailable'});assert.equal(attempts,0);
 unlinkSync(path);assert.equal((await engine.listSourceClips({profile_id:'alpha'})).assets.find(a=>a.id===second.id).available,false);await assert.rejects(engine.attachSourceClip({profile_id:'alpha',post_id:post.id,asset_id:second.id,sha256:second.sha256}));
 }finally{await client.close();await server.close();await desk.stop();rmSync(home,{recursive:true,force:true});}
});
