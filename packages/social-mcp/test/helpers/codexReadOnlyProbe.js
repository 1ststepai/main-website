// Explicit actual-host probe. Only an already-running synthetic onboarding fixture is allowed.
import {resolve,basename,relative,isAbsolute,join} from 'node:path';import {tmpdir} from 'node:os';import {spawn} from 'node:child_process';
import {createStore} from '../../src/store.js';import {noLinks} from '../../src/sourceClip.js';import {registerClient,issueCode,exchangeCode,pkceS256} from '../../src/mcp/auth.js';
export function codexReadOnlyProbeArgs() {
 return Object.freeze(['exec','--ignore-user-config','--ephemeral','--sandbox','read-only','--skip-git-repo-check','--json','-c','mcp_servers.postpath.url="http://127.0.0.1:48671/mcp"','-c','mcp_servers.postpath.bearer_token_env_var="POSTPATH_FIXTURE_READ_TOKEN"','Synthetic PostPath client acceptance only. Use ONLY postpath MCP get_review_queue with profile_id fresh-pilot. Do not use shell/filesystem/other tools/services or real records. Report the synthetic title, owner_approved flag and worker observation. If MCP/trust is unavailable, report the blocker and stop. Do not approve, mutate or publish.']);
}
// Passive when imported or discovered by node --test. Actual-host execution is opt-in.
if (process.argv.includes('--probe-codex')) {
const candidate=process.argv[process.argv.indexOf('--probe-codex')+1];
if(!candidate)throw new Error('Pass the explicit temporary postpath-fresh-owner-* fixture directory.');
const home=noLinks(resolve(candidate)),boundary=relative(noLinks(tmpdir()),home);
if(boundary.startsWith('..')||isAbsolute(boundary)||!basename(home).startsWith('postpath-fresh-owner-'))throw new Error('Only a temporary synthetic onboarding fixture is permitted.');
const store=createStore({home,env:{}});if(!store.getProfile('fresh-pilot'))throw new Error('Create fresh-pilot in the fixture owner UI first.');
const verifier='codex-fixture-'.repeat(5),url='http://127.0.0.1:48671',reg=registerClient(store,{redirect_uris:['http://127.0.0.1:9/cb'],client_name:'Codex CLI read-only fixture'}),code=issueCode(store,{client_id:reg.client_id,redirect_uri:'http://127.0.0.1:9/cb',code_challenge:pkceS256(verifier),resource:url+'/mcp'},['posts:read']);
const token=exchangeCode(store,{code,redirectUri:'http://127.0.0.1:9/cb',verifier,resource:url+'/mcp'}).access_token;
const cleanEnv=Object.fromEntries(['PATH','SystemRoot','USERPROFILE','LOCALAPPDATA','APPDATA','TEMP','TMP','ComSpec','CODEX_HOME'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
const child=spawn(join(process.env.LOCALAPPDATA,'Programs','OpenAI','Codex','bin','codex.exe'),codexReadOnlyProbeArgs(),{cwd:home,env:{...cleanEnv,POSTPATH_FIXTURE_READ_TOKEN:token},windowsHide:true,stdio:['ignore','pipe','pipe']});
const timer=setTimeout(()=>{console.log('PROBE STOPPED: 90 second bound exceeded; no trust or policy bypass.');child.kill();},90000);
for(const stream of [child.stdout,child.stderr])stream.on('data',data=>process.stdout.write(String(data).split(token).join('[fixture token redacted]')));
child.on('error',error=>{clearTimeout(timer);console.error('PROBE BLOCKED: '+error.message);process.exitCode=1;});
child.on('exit',code=>{clearTimeout(timer);console.log('\nACTUAL CODEX PROBE EXIT '+code);process.exitCode=code||0;});

}
