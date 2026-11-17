import {clientRequestSchema,serverResponseSchema} from '@deepseek-ai/dsh-client-connection';

// /api's sole interceptor belongs to DSH's Gateway. Exact routes coexist with
// it and retain Connection's authentication, Host/Origin and owner-only checks.
export function registerPanelRoutes(ctx,handle){
 const disposers=[];
 try{
  for(const endpoint of ['page','invoke'])disposers.push(ctx.connection.fetch.register({
   path:'/api/fish-rings/'+endpoint,methods:['POST'],requestBody:'buffered',
   async fetch(request){
    if(request.headers.get('content-type')?.split(';',1)[0]?.trim().toLowerCase()!=='application/json')return new Response('JSON required',{status:415});
    const text=await request.text();
    if(Buffer.byteLength(text)>1000000)return new Response('Input too large',{status:413});
    let parsed;try{parsed=clientRequestSchema.safeParse(JSON.parse(text));}catch{return new Response('Invalid JSON',{status:400});}
    if(!parsed.success||parsed.data.method!=='fish-rings/'+endpoint)return new Response('Invalid request envelope',{status:400});
    const {rpcId,payload}=parsed.data;
    const result=await handle(endpoint,payload,request.signal);
    return Response.json(serverResponseSchema.parse({type:'server-response',rpcId,result}));
   }
  }));
 }catch(error){for(const dispose of disposers.reverse())dispose();throw error;}
 return async()=>{for(const dispose of disposers.splice(0).reverse())await dispose();};
}
