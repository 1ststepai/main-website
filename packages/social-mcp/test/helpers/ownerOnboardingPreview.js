// Explicit fresh fixture only. No existing home/config/credentials are read or copied.
import {mkdtempSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {createEngine} from '../../src/engine.js';import {createDeskServer} from '../../src/desk/server.js';
if(process.argv.includes('--preview-owner-onboarding')) {
 const home=mkdtempSync(join(tmpdir(),'postpath-fresh-owner-'));const env={POSTPATH_NO_BROWSER:'1',CURSOR_MCP_CONFIG:join(home,'fixture-mcp.json'),SOCIAL_MCP_DESK_PORT:'48671',SOCIAL_MCP_OAUTH_PORT:'48672'};
 const engine=createEngine({home,env,fetchImpl:async()=>{throw new Error('Publishing network disabled in onboarding fixture');}});const desk=createDeskServer({engine,env,port:48671});await desk.start({open:false});desk.stopDueLoop();
 console.log('FRESH EMPTY FIXTURE http://127.0.0.1:48671/ — due loop/network publishing disabled.');console.log('Temporary fixture directory: '+home);
 async function stop(){await desk.stop();rmSync(home,{recursive:true,force:true});process.exit(0);}
 for(const signal of ['SIGINT','SIGTERM'])process.on(signal,stop);
}
