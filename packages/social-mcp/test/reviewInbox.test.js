import test from 'node:test';import assert from 'node:assert/strict';import {mkdtempSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {createEngine} from '../src/engine.js';import {createDeskServer} from '../src/desk/server.js';import {createSocialMcpServer} from '../src/mcp/tools.js';import {approvalIsValid} from '../src/approval.js';
test('one owner inbox: two-brand selected batch, explicit CSRF/confirmation, stale edits/targets/time, blockers and practice',async()=>{
 const home=mkdtempSync(join(tmpdir(),'postpath-review-'));const env={POSTPATH_NO_BROWSER:'1',POSTPATH_OWNER_PIN:'fixture-pin',SOCIAL_MCP_DESK_PORT:'48691',SOCIAL_MCP_OAUTH_PORT:'48692',CURSOR_MCP_CONFIG:join(home,'fixture.json')};let calls=0;
 const engine=createEngine({home,env,fetchImpl:async()=>{calls++;throw new Error('No network publishing');}}),desk=createDeskServer({engine,env,port:48691});
 const {server}=createSocialMcpServer({engine,env,auth:{scopes:['posts:read']}}),client=new Client({name:'Needs Review fixture SDK',version:'1'});const [ct,st]=InMemoryTransport.createLinkedPair();
 try {
 for(const id of ['alpha','beta']){await engine.upsertProfile({id,name:id});engine.store.saveConnection({profile_id:id,platform:'x',user_id:id+'-account',account_label:'@'+id},{access_token:'fixture-only'});}
 const make=async(brand,title)=> (await engine.createDraft({profile_id:brand,platform:'x',title,caption:title})).post;
 const a=await make('alpha','Alpha ready'),b=await make('beta','Beta ready'),stale=await make('alpha','Stale edit');
 const pending=(await engine.createDraft({profile_id:'beta',platform:'youtube',title:'Pending recording'})).post;
 const failed=await make('beta','Unknown outcome');engine.store.savePost({...failed,status:'failed',delivery_uncertain:true});
 const {url}=await desk.start({open:false});desk.stopDueLoop();await server.connect(st);await client.connect(ct);
 assert.equal((await fetch(url+'api/review-inbox')).status,401);
 const signIn=await fetch(url+'owner/session?next=%2F').then(r=>r.text()),csrf=/name="csrf" value="([^"]+)"/.exec(signIn)[1];
 const login=await fetch(url+'owner/session',{method:'POST',redirect:'manual',headers:{origin:url.slice(0,-1),'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({next:'/',csrf,owner_pin:'fixture-pin'})});const cookie=login.headers.get('set-cookie').split(';')[0];
 const get=()=>fetch(url+'api/review-inbox',{headers:{cookie}}).then(r=>r.json());
 const post=(path,body,headers={})=>fetch(url+path,{method:'POST',headers:{cookie,origin:url.slice(0,-1),'content-type':'application/json',...headers},body:JSON.stringify(body)});
 let inbox=await get();const binding=id=>({id,binding:inbox.rows.find(r=>r.id===id).binding});assert.equal(inbox.rows.find(r=>r.id===pending.id).eligible,false);assert.equal(inbox.rows.find(r=>r.id===failed.id).eligible,false);assert.equal(inbox.rows.find(r=>r.id===a.id).account_id,'alpha-account');
 const ai=await client.callTool({name:'get_review_inbox',arguments:{}});const data=JSON.parse(ai.content[0].text);assert.ok(data.rows.some(r=>r.id===a.id));assert.equal(data.review_path,'/owner');assert.equal(data.csrf,undefined);assert.ok(!(await client.listTools()).tools.some(t=>/ownerApproveSelected|approve_selected/.test(t.name)));
 const selected=[binding(a.id),binding(b.id),binding(stale.id),binding(pending.id),binding(failed.id)];
 assert.equal((await post('api/review-approve',{items:selected,confirmed:true})).status,403);
 assert.equal((await post('api/review-approve',{csrf:inbox.sample_csrf,items:selected,confirmed:true})).status,403);
 assert.equal((await post('api/review-approve',{csrf:inbox.csrf,items:selected,confirmed:true},{origin:'https://wrong.invalid'})).status,403);
 assert.equal((await post('api/review-approve',{csrf:inbox.csrf,items:selected,confirmed:false})).status,400);
 await engine.updateDraft({post_id:stale.id,caption:'Edited after display'});
 const response=await post('api/review-approve',{csrf:inbox.csrf,items:selected,confirmed:true});assert.equal(response.status,200);const result=await response.json();assert.deepEqual(new Set(result.approved.map(r=>r.id)),new Set([a.id,b.id]));assert.equal(result.skipped.length,3);assert.ok(result.skipped.find(r=>r.id===stale.id).reason.includes('changed'));assert.equal(approvalIsValid(engine.store.getPost(stale.id)),false);assert.equal(calls,0);
 const target=await make('alpha','Target changed');inbox=await get();const oldTarget=binding(target.id);engine.store.saveConnection({profile_id:'alpha',platform:'x',user_id:'replacement',account_label:'@replacement'},{access_token:'fixture-only'});const changed=await post('api/review-approve',{csrf:inbox.csrf,items:[oldTarget],confirmed:true}).then(r=>r.json());assert.equal(changed.approved.length,0);
 inbox=await get();const oldTime=binding(target.id);await engine.schedulePost({post_id:target.id,scheduled_at:new Date(Date.now()+3600000).toISOString()});assert.equal((await post('api/review-approve',{csrf:inbox.csrf,items:[oldTime],confirmed:true}).then(r=>r.json())).approved.length,0);
 inbox=await get();assert.equal((await post('api/review-sample',{csrf:inbox.csrf})).status,403);await post('api/review-sample',{csrf:inbox.sample_csrf});inbox=await get();const sample=inbox.rows.find(r=>r.sample_only);assert.ok(sample.eligible);assert.equal(engine.store.listConnections('postpath-sample').length,0);assert.equal((await post('api/review-approve',{csrf:inbox.csrf,items:[binding(sample.id)],confirmed:true}).then(r=>r.json())).approved.length,1);await assert.rejects(engine.publishPost({post_id:sample.id,force:true}),{code:'sample_only'});await assert.rejects(engine.schedulePost({post_id:sample.id,scheduled_at:new Date(Date.now()+3600000).toISOString()}),{code:'sample_only'});
 const page=await fetch(url+'owner',{headers:{cookie}}).then(r=>r.text());assert.match(page,/Needs Review/);assert.match(page,/ownerReview.js/);assert.equal(calls,0);
 }finally{await client.close();await server.close();await desk.stop();rmSync(home,{recursive:true,force:true});}
});
