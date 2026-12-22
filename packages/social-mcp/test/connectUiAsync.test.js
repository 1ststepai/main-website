import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('../src/desk/public/app.js',import.meta.url),'utf8');
const handlers=source.slice(source.indexOf('async function connectSelected('),source.indexOf('document.getElementById("cursor-btn")'));
for(const pageOnly of [false,true])for(const failed of [false,true])test(`${pageOnly?'Page-only click':'legacy form submit'} waits for ${failed?'rejection feedback':'successful connect link'} and reenables control`,async()=>{
 const elements=new Map(),messages=[],requests=[],renders=[];let resolve,reject,prevented=false,finished=false;
 const element=id=>{if(!elements.has(id))elements.set(id,{disabled:false,listeners:{},addEventListener(name,fn){this.listeners[name]=fn;}});return elements.get(id);};
 const connection=new Promise((yes,no)=>{resolve=yes;reject=no;});const hint={children:[],append(child){this.children.push(child);}};
 vm.runInNewContext(handlers,{document:{getElementById:element,createElement:()=>({})},profileId:{value:'synthetic-alpha'},profileName:{value:'Synthetic Alpha'},connectHint:hint,api:async(path,options)=>{requests.push({path,body:JSON.parse(options.body)});return connection;},renderStatus:data=>renders.push(data),showToast:(message,error)=>messages.push({message,error})});
 const control=element(pageOnly?'connect-facebook-page-btn':'connect-btn'),listener=pageOnly?control.listeners.click:element('connect-form').listeners.submit;
 const pending=listener({preventDefault(){prevented=true;}});assert.equal(typeof pending?.then,'function');const completion=pending.then(()=>{finished=true;});await Promise.resolve();assert.equal(finished,false);assert.equal(control.disabled,true);assert.equal(prevented,!pageOnly);assert.equal(requests[0].path,'/api/connect');assert.equal(requests[0].body.id,'synthetic-alpha');assert.deepEqual(requests[0].body.platforms,pageOnly?['facebook']:undefined);
 if(failed)reject(new Error('Synthetic connection unavailable'));else resolve({connect:{authorize_url:'http://127.0.0.1:49999/connect/synthetic',browser_opened:false}});
 await completion;assert.equal(control.disabled,false);assert.equal(finished,true);
 if(failed){assert.equal(renders.length,0);assert.deepEqual(messages,[{message:'Synthetic connection unavailable',error:true}]);assert.equal(hint.children.length,0);}else{assert.equal(renders.length,1);assert.equal(hint.children[0].href,'http://127.0.0.1:49999/connect/synthetic');assert.equal(hint.children[0].textContent,'Open this sign-in link');assert.equal(messages[0].error,undefined);}
});
