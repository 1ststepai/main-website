import test from 'node:test';
import assert from 'node:assert/strict';
import { readYouTubePrivateReceipt } from '../src/publish/youtube.js';
const valid={id:'vid123',snippet:{channelId:'UCowner'},status:{privacyStatus:'private',uploadStatus:'processed'},processingDetails:{processingStatus:'succeeded'}};
async function probe(video=valid, owned='UCowner', ok=true) {
 const calls=[];
 const result=await readYouTubePrivateReceipt({videoId:'vid123',channelId:'UCowner',accessToken:'fixture-only',fetchImpl:async(url, options)=>{
  calls.push({url, options});
  return {ok,text:async()=>JSON.stringify({items:url.includes('/channels?')?[{id:owned}]:[video]})};
 }});
 assert.ok(calls.every(c=>c.options.method==='GET' && c.options.headers.authorization==='Bearer fixture-only'));
 return {result,calls};
}
test('exact owned Private processed API readback still requires owner playback and never claims verified permalink',async()=>{
 const {result,calls}=await probe();
 assert.equal(result.api_readback,'EXACT_OWNED_PRIVATE_PROCESSED');
 assert.equal(result.verified,false);
 assert.match(result.reason,/playback/);
 assert.match(calls[1].url,/id=vid123$/);
});
test('wrong identity, unowned channel, missing/public privacy, incomplete processing and API errors stay unverified',async()=>{
 for(const video of [{...valid,id:'different'},{...valid,snippet:{channelId:'other'}},{...valid,status:{uploadStatus:'processed'}},{...valid,status:{privacyStatus:'public',uploadStatus:'processed'}},{...valid,processingDetails:{processingStatus:'processing'}}]) {
  const {result}=await probe(video); assert.equal(result.verified,false); assert.equal(result.api_readback,undefined);
 }
 assert.equal((await probe(valid,'other')).calls.length,1);
 assert.equal((await probe(valid,'UCowner',false)).result.verified,false);
});
