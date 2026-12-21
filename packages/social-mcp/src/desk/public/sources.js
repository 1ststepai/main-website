const brand=document.getElementById('source-brand'), message=document.getElementById('source-message'), list=document.getElementById('source-list');
async function api(path, body) {
 const response=await fetch(path,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});
 const value=await response.json(); if(!response.ok) throw new Error(value.error?.message || value.message || 'Backend unavailable; dispatch status unknown.'); return value;
}
function node(tag,text) {const n=document.createElement(tag); if(text!==undefined)n.textContent=text; return n;}
async function refresh() {
 list.replaceChildren();
 if(!brand.value) {message.textContent='Create/select a brand in owner setup before import.';return;}
 try {
 const requestedBrand=brand.value;
 const data=await api(`/api/sources?brand=${encodeURIComponent(requestedBrand)}`);
 if(brand.value!==requestedBrand)return;
 message.textContent=`Worker responded at ${data.worker.observed_at}. This does not prove continuous availability or live account readiness.`;
 for(const source of data.sources) {
 const section=node('section'); section.append(node('h2',source.name),node('p',`Source ${source.id} / SHA-256 ${source.sha256} / ${source.generator}`));
 if(source.recording) section.append(node('p',`Recording reference: ${source.recording.name} / ${source.recording.sha256} / original timestamp ${source.recording.last_modified} / ${source.recording.verification}`),node('pre',JSON.stringify(source.cues,null,2)));
 const original=node('details'); original.append(node('summary','Original text / email export only'),node('pre',source.email_export)); section.append(original);
 for(const post of data.posts.filter(p=>p.source_id===source.id)) {
 const form=node('form'); form.append(node('h3',`${post.platform}: ${post.status} / review required`));
 const title=node('input'); title.value=post.title; title.setAttribute('aria-label',`${post.platform} title`);
 const caption=node('textarea'); caption.value=post.caption; caption.setAttribute('aria-label',`${post.platform} caption`);
 const save=node('button','Save edit (revokes approval)'); save.type='submit';
 const approve=node('a','Review exact account and approve'); approve.href=post.approval_url;
 const detail=node('a',' Delivery/account details'); detail.href=`/owner/post/${encodeURIComponent(post.id)}`;
 form.append(title,caption,save,approve,detail);
 form.addEventListener('submit',async event=>{event.preventDefault();try{await api('/api/sources/edit',{profile_id:brand.value,post_id:post.id,title:title.value,caption:caption.value});await refresh();}catch(error){message.textContent=error.message;}});
 section.append(form);
 }
 list.append(section);
 }
 if(!data.sources.length) list.append(node('p','No imported sources for this brand.'));
 }catch(error){list.replaceChildren();message.textContent=`Unavailable: ${error.message} No offline dispatch claim.`;}
}
brand.addEventListener('change',refresh);
document.getElementById('source-import').addEventListener('submit',async event=>{
 event.preventDefault(); const file=document.getElementById('source-file').files[0];
 try {
 const pasted=document.getElementById('source-paste').value;
 if((!file&&!pasted.trim()) || (file&&file.size>24000)) throw new Error('Select one text file or paste owner-supplied text, up to 24 KB.');
 const channels=[...document.querySelectorAll('input[name="channel"]:checked')].map(n=>n.value);
 const selectedBrand=brand.value; const text=file?await file.text():pasted;
 const result=await api('/api/sources/import',{profile_id:selectedBrand,name:file?file.name:'pasted-notes.txt',text,channels,recording:document.getElementById('source-recording').value.trim()?JSON.parse(document.getElementById('source-recording').value):undefined,cues:document.getElementById('source-cues').value.trim()?JSON.parse(document.getElementById('source-cues').value):undefined});
 await refresh(); message.textContent=result.deduplicated?'Existing import reused; edits and approvals preserved.':'Imported review-only drafts; no dispatch or approval performed.';
 }catch(error){message.textContent=error.message;}
});
refresh();
