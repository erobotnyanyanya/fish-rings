import {Context} from '@deepseek-ai/cordis';
import {HostConnectionService} from '@deepseek-ai/dsh-client-connection';

export async function testHost(personaPrefix='合成测试人设：小蓝，简短而诚实。'){
 const ctx=new Context();
 for(const [name,config]of [['llm',{}],['session',{}],['system-prompt',{includeHarnessIdentity:false,includeRuntimeContext:true,personaPrefix}],['tools',{}],['tool-executor-native',{}],['session-projection',{}],['agent',{}],['agent-loop',{agents:[]}]]){const p=await import('@deepseek-ai/dsh-'+name);await ctx.plugin(p.default??p,config);}
 await ctx.plugin({apply(ctx){new HostConnectionService(ctx,[],{});}},{});
 return ctx;
}
