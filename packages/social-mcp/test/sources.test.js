import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createEngine } from '../src/engine.js';
import { createDeskServer } from '../src/desk/server.js';
import { createSocialMcpServer } from '../src/mcp/tools.js';
import { approvalIsValid } from '../src/approval.js';

test('selected text -> shared MCP/UI review queue: provenance, dedupe, isolation, edits, cancel, offline',async()=>{
 const home=mkdtempSync(join(tmpdir(),'postpath-source-'));
 const env={SOCIAL_MCP_DESK_PORT:'48641',SOCIAL_MCP_OAUTH_PORT:'48642',POSTPATH_NO_BROWSER:'1',CURSOR_MCP_CONFIG:join(home,'fixture.json')};
 let attempts=0; const engine=createEngine({home,env,fetchImpl:async()=>{attempts++;throw new Error('No live network permitted');}});
 for(const id of ['alpha','beta']) {await engine.upsertProfile({id,name:id});engine.store.saveConnection({profile_id:id,platform:'x',user_id:`${id}-account`,account_label:`@${id}`},{access_token:'fixture-only'});}
 const desk=createDeskServer({engine,env,port:48641});
 const {server}=createSocialMcpServer({engine,env,auth:{scopes:['drafts:write','posts:read','accounts:read']}});
 const [ct,st]=InMemoryTransport.createLinkedPair(); const client=new Client({name:'source-import official SDK fixture',version:'1'});
 const call=async(name,args)=>{const r=await client.callTool({name,arguments:args});assert.equal(r.isError,undefined,JSON.stringify(r));return JSON.parse(r.content[0].text);};
 try {
 await server.connect(st);await client.connect(ct);const {url}=await desk.start({open:false});desk.stopDueLoop();
 const input={profile_id:'alpha',name:'reviewed-notes.txt',text:'A reviewed idea\nSource notes only. Do not invent claims.',channels:['x','youtube'],recording:{name:'fixture.mp4',sha256:'d74fb2927a66372d6aa9e3c68c2db14f0aa76683836965b292ae076f82f518d1',bytes:11244,last_modified:'2026-12-21T00:00:00Z',duration_seconds:3},cues:[{start_seconds:.5,end_seconds:1.5,label:'Reviewed cue'}]};
 const imported=await call('import_source',input); assert.equal(imported.posts.length,2);assert.ok(imported.posts.every(p=>p.status==='draft'&&p.review_only&&!p.approval));
 const manifestResponse=await fetch(`${url}capabilities.json`);assert.match(manifestResponse.headers.get('content-type'),/application\/json/);const manifest=await manifestResponse.json();assert.equal(manifest.source_workflow.email,'export only');
 const http=await fetch(`${url}api/sources?brand=alpha`).then(r=>r.json());assert.equal(http.posts[0].source_id,imported.source.id);assert.equal(http.sources[0].text,input.text);assert.equal(http.worker.always_on,false);
 const beta=await call('import_source',{...input,profile_id:'beta'});assert.notEqual(beta.source.id,imported.source.id);
 const alphaSources=await call('list_sources',{profile_id:'alpha'});assert.equal(alphaSources.sources.length,1);assert.ok(alphaSources.sources.every(s=>s.profile_id==='alpha'));
 const post=imported.posts.find(p=>p.platform==='x');
 const edit=await fetch(`${url}api/sources/edit`,{method:'POST',headers:{origin:url.slice(0,-1),'content-type':'application/json'},body:JSON.stringify({profile_id:'beta',post_id:post.id,caption:'wrong brand'})});assert.equal(edit.status,404);
 await engine.setTrustMode({profile_id:'alpha',mode:'full_auto_post'});await assert.rejects(engine.publishPost({post_id:post.id,force:true}),{code:'approval_required'});assert.equal(attempts,0);
 const preview=await fetch(post.approval_url).then(r=>r.text());assert.match(preview,/@alpha/);assert.doesNotMatch(preview,/@beta/);
 const approved=await fetch(post.approval_url,{method:'POST',headers:{origin:url.slice(0,-1),'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({decision:'approve'})});assert.equal(approved.status,200);assert.ok(approvalIsValid(engine.store.getPost(post.id)));
 const edited=await fetch(`${url}api/sources/edit`,{method:'POST',headers:{origin:url.slice(0,-1),'content-type':'application/json'},body:JSON.stringify({profile_id:'alpha',post_id:post.id,caption:'Owner revised excerpt'})});assert.equal(edited.status,200);assert.equal(approvalIsValid(engine.store.getPost(post.id)),false);
 const repeat=await call('import_source',{...input,name:'renamed.txt'});assert.equal(repeat.deduplicated,true);assert.equal(repeat.posts.find(p=>p.id===post.id).caption,'Owner revised excerpt');
 await engine.schedulePost({post_id:post.id,scheduled_at:new Date(Date.now()+3600000).toISOString()});await engine.cancelScheduledPost({post_id:post.id});assert.equal(engine.store.getPost(post.id).scheduled_at,null);assert.equal(attempts,0);
 const reloaded=createEngine({home,env});assert.equal((await reloaded.importSource(input)).deduplicated,true);
 const page=await fetch(`${url}owner/sources`).then(r=>r.text());assert.match(page,/Import once/);assert.match(page,/Recording references/);
 await desk.stop();await assert.rejects(fetch(`${url}api/sources?brand=alpha`));
 } finally {await client.close();await server.close();await desk.stop();rmSync(home,{recursive:true,force:true});}
});
test('upload boundary rejects paths, traversal, unsupported channels and oversized text without opening filesystem',async()=>{
 const home=mkdtempSync(join(tmpdir(),'postpath-source-boundary-'));const engine=createEngine({home,env:{}});
 try {await engine.upsertProfile({id:'alpha',name:'Alpha'});const base={profile_id:'alpha',name:'notes.txt',text:'data',channels:['x']};
 for(const change of [{name:'../outside.txt'},{name:'C:\\secret.txt'},{name:'folder/link.txt'},{path:'symlink.txt'},{folder:'C:\\'},{channels:['email']},{text:'x'.repeat(24001)},{profile_id:'unknown'}]) await assert.rejects(engine.importSource({...base,...change}));
 assert.equal(engine.store.listPosts().length,0);
 }finally{rmSync(home,{recursive:true,force:true});}
});
