import {mcpError} from '../errors.js';
const GRAPH='https://graph.facebook.com/v22.0';
const SCOPES=['pages_show_list','pages_read_engagement','pages_manage_posts'];
export async function readMetaFeedGrant({pageId,userToken,pageToken,appId,appSecret,fetchImpl=fetch,now=Date.now()}) {
 const deny=()=>{throw mcpError('meta_grant_unverified','Provider Page/task/app/scope/expiry readback failed; no grant or publishing access inferred.',403);};
 if(!/^\d+$/.test(pageId||'')||!userToken||!pageToken||!appId||!appSecret)deny();
 async function get(path,token){try{const response=await fetchImpl(GRAPH+path,{method:'GET',headers:{authorization:'Bearer '+token}});if(!response.ok)deny();return await response.json();}catch{deny();}}
 const listed=await get('/me/accounts?fields=id,name,tasks&limit=100',userToken);
 const page=listed.data?.find(p=>String(p.id)===pageId);
 if(!page?.tasks?.includes('CREATE_CONTENT'))deny();
 const identity=await get('/me?fields=id,name',pageToken);if(String(identity.id)!==pageId)deny();
 const {data}=await get('/debug_token?input_token='+encodeURIComponent(pageToken),appId+'|'+appSecret);
 if(data?.is_valid!==true||String(data.app_id)!==String(appId)||!SCOPES.every(s=>data.scopes?.includes(s)))deny();
 for(const g of data.granular_scopes||[])if(SCOPES.includes(g.scope)&&g.target_ids&&!g.target_ids.map(String).includes(pageId))deny();
 if(![data.expires_at,data.data_access_expires_at].every(n=>typeof n==='number'&&Number.isFinite(n)&&n>=0))deny();
 const limits=[data.expires_at,data.data_access_expires_at].filter(n=>Number(n)>0).map(n=>Number(n)*1000);
 if(limits.some(n=>!Number.isFinite(n)||n<=now))deny();
 const expires=Math.min(now+3600000,...limits);
 return {page_id:pageId,account_label:String(identity.name||page.name||pageId).slice(0,120),evidence:'provider_readback',tasks:['CREATE_CONTENT'],scopes:SCOPES,app_id:String(appId),revoked:false,verified_at:new Date(now).toISOString(),expires_at:new Date(expires).toISOString(),access_tier:'unverified',pilot_constraint:'App-role owner pilot only; Standard/Advanced Access and app roles not independently inspected'};
}

