import {preparationContextReason} from './growth.js';
import {createHash} from 'node:crypto';
import {draftContentHash,approvalIsValid} from './approval.js';
import {accountIdentity} from './desk/public/scheduleModel.js';
import {validateDraftForPublish} from './publish/validate.js';
import {readVerifiedClip,clipAssetView} from './sourceClipAssets.js';
export function reviewInbox(store, now=Date.now()) {
 const profiles=new Map(store.listProfiles().map(p=>[p.id,p]));
 const rows=store.listPosts().filter(p=>['draft','scheduled','failed','publishing'].includes(p.status)&&!approvalIsValid(p)).map(post=>{
  const connection=store.listConnections(post.profile_id).find(c=>c.platform===post.platform), blockers=[];
  const sample=Boolean(post.sample_only), account_id=connection?accountIdentity(connection):null;
  if(post.preparation_id){const job=store.preparationTransaction(db=>db.preparations?.[post.preparation_id],false);if(preparationContextReason(store,job)){blockers.push(preparationContextReason(store,job));}if(!job||job.state==='cancelled'||job.revision!==post.preparation_revision||job.target!==JSON.stringify([connection?.page_id||connection?.channel_id||connection?.user_id||null,connection?.account_label||null]))blockers.push('Preparation request or destination changed; owner redirect/retry required.');}
  if(!profiles.has(post.profile_id))blockers.push('Brand is not in this workspace.');
  if(!['draft','scheduled'].includes(post.status)||post.delivery_uncertain)blockers.push('Delivery outcome needs review; approval cannot retry it.');
  if(post.scheduled_at&&(!Number.isFinite(Date.parse(post.scheduled_at))||Date.parse(post.scheduled_at)<=now))blockers.push('Schedule is invalid or overdue; reschedule and review again.');
  const clips=[];
  for(const [index,id] of (post.media||[]).entries()){
   const asset=store.getAsset(id);
   try{readVerifiedClip(store,asset,{profile_id:post.profile_id,source_id:post.source_id});if(asset.sha256!==post.media_checksums?.[index])throw new Error('revision');clips.push({...clipAssetView(asset),available:true});}
   catch{blockers.push('Media is pending, missing, changed, or lacks a bound checksum.');}
  }
  if(post.media_path&&!(post.media||[]).length)blockers.push('Attach a checksum-bound clip before batch approval.');
  if(post.media_url)blockers.push('Remote media is not checksum-bound; use individual review or stage immutable media.');
  if(!sample){
   const keys=post.platform==='youtube'?['channel_id']:post.platform==='facebook'?['page_id']:post.platform==='instagram'?['instagram_id']:['account_id','user_id','threads_user_id','did','handle'];
   if(!connection||!keys.some(k=>connection[k]))blockers.push('Connect one confirmed target account for this brand.');
   else if(!connection.has_secrets)blockers.push('Target credentials are unavailable; reconnect through owner consent.');
   if(connection?.expires_at&&(!Number.isFinite(Date.parse(connection.expires_at))||Date.parse(connection.expires_at)<=now))blockers.push('Connection metadata is expired; owner reconnect required.');
   const validation=validateDraftForPublish(post);blockers.push(...validation.errors);
  }
  const revision=draftContentHash(post);
  const binding=createHash('sha256').update(JSON.stringify({revision,account_id,account_label:connection?.account_label||null,expires_at:connection?.expires_at||null,has_secrets:connection?.has_secrets||false,clips:clips.map(c=>[c.id,c.sha256]),blockers})).digest('hex');
  return {id:post.id,profile_id:post.profile_id,brand:profiles.get(post.profile_id)?.name||post.profile_id,platform:post.platform,title:post.title,caption:(post.caption||post.description||'')+(post.operation==='facebook_feed'?'\nPage Feed / exact Page '+post.expected_page_id+' / Link: '+(post.link_url||'none'):''),status:post.status,sample_only:sample,account_id,account_label:connection?.account_label||null,scheduled_at:post.scheduled_at||null,privacy_status:post.privacy_status,clips,blockers:[...new Set(blockers)],eligible:blockers.length===0,revision,binding,detail_path:`/owner/post/${encodeURIComponent(post.id)}`,edit_path:`/owner/sources?brand=${encodeURIComponent(post.profile_id)}`};
 });
 return {rows,review_path:'/owner',next_action:'Human owner: open Needs Review, inspect exact targets/media/time, select ready rows and explicitly confirm. AI cannot approve.'};
}
