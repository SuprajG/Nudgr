const fs=require('fs'),vm=require('vm'),assert=require('assert/strict');const {webcrypto}=require('crypto');
const seen=[];let fakeAction={actionType:'simple_action',notificationTeaser:'Try this',title:'Start',content:'Write one sentence.',answer:null,url:null,buttonLabel:null,reflectionQuestions:[],estimatedDurationMinutes:30};
const ctx=vm.createContext({crypto:webcrypto,Response,Request,URL,TextEncoder,TextDecoder,Uint8Array,AbortController,setTimeout,clearTimeout,console,Date,Math,Set,Intl,fetch:async (url,options)=>{seen.push(JSON.parse(options.body).model);return Response.json({steps:[{type:'model_output',content:[{type:'text',text:JSON.stringify(fakeAction)}]}]});}});
vm.runInContext(fs.readFileSync(require('path').resolve(__dirname,'../server/worker.js'),'utf8').replace('export default {','const worker = {'),ctx);const worker=vm.runInContext('worker',ctx);
const allow={limit:async()=>({success:true})},deny={limit:async()=>({success:false})};const env={GEMINI_API_KEY:'test-not-real',CLIENT_LIMIT:allow,SERVICE_LIMIT:allow};
const request=(body,path='/generate')=>new Request('https://test.example'+path,{method:'POST',headers:{'Content-Type':'application/json','CF-Connecting-IP':'192.0.2.1'},body:JSON.stringify(body)});
(async()=>{
 assert.equal((await worker.fetch(new Request('https://test.example/health'),{})).status,200);
 assert.equal((await worker.fetch(request({task:'x'},'/study/enroll'),env)).status,404);
 assert.equal((await worker.fetch(request({task:'x'}),{})).status,503);
 assert.equal((await worker.fetch(request({task:'x'}),{...env,CLIENT_LIMIT:deny})).status,429);
 assert.equal((await worker.fetch(request({task:'x'}),{...env,SERVICE_LIMIT:deny})).status,429);
 assert.equal((await worker.fetch(request({task:'x'.repeat(5000)}),env)).status,413);
 assert.equal((await worker.fetch(request({task:'x'.repeat(201)}),env)).status,400);
 assert.equal((await worker.fetch(request({task:' '}),env)).status,400);assert.equal(seen.length,0);
 console.log('PASS: no study routes; missing configuration, rate limits, and invalid inputs fail before generation');
 for(const [n,model] of [[1,'gemini-3.8-flash'],[2,'gemini-3.8-flash'],[3,'gemini-3.5-flash-lite'],[5,'gemini-3.5-flash-lite']]){const response=await worker.fetch(request({task:'Write a note',generationAttempt:n}),env);assert.equal(response.status,200);assert.equal((await response.json()).modelUsed,model);}
 assert.equal(seen.length,4);console.log('PASS: primary and fallback model routing');
 fakeAction={...fakeAction,actionType:'link',url:'javascript:alert(1)'};assert.equal((await worker.fetch(request({task:'Write a note'}),env)).status,502);console.log('PASS: invalid generated link is rejected');
})().catch(e=>{console.error(e);process.exitCode=1;});
