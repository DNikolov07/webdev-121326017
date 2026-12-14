const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

test('AC-100 confirmation guards duplicate requests, corrects errors and focuses success',async () => {
  const nodes = {};
  let focused, calls=0, finish;
  const element = id => nodes[id] ??= { value:'Sam',focus(){focused=id;},setAttribute(k,v){this[k]=v;},removeAttribute(k){delete this[k];},
    addEventListener(event,fn){this[event]=fn;} };
  const fetch = () => { calls++; return new Promise(resolve=>{finish=resolve;}); };
  vm.runInNewContext(fs.readFileSync('public/google-register.js','utf8'),{ document:{ getElementById:element,querySelector:()=>({content:'csrf'}) }, fetch });
  const send = () => nodes.confirm.submit({preventDefault(){}});
  const first = send();
  await send();
  assert.equal(calls,1);
  assert.match(nodes.status.textContent,/Creating/);
  finish(Response.json({field:'displayName',error:'Invalid'},{status:400}));
  await first;
  assert.equal(focused,'displayName');
  assert.equal(nodes.displayName.value,'Sam');
  const done = send();
  finish(Response.json({user:{id:1,displayName:'Sam'}},{status:201}));
  await done;
  assert.equal(focused,'continue');
  assert.match(nodes.status.textContent,/signed in/);
});

test('AC-86 AC-100 Google start sends no password draft and prevents duplicate actions',async () => {
  const nodes = {};
  const element = id => nodes[id] ??= { value:'draft',focus(){},setAttribute(){},addEventListener(key,fn){this[key]=fn;} };
  const requests = [];
  let url;
  const fetch = async (path, options) => {
    requests.push({path,options});
    return requests.length===1 ? Response.json({error:'Failed'},{status:403}) : Response.json({authorizationUrl:'https://example.org/'});
  };
  vm.runInNewContext(fs.readFileSync('public/register.js','utf8'),{
    document:{getElementById:element,querySelector:()=>({content:'token'})},fetch,
    window:{location:{assign:value=>{url=value;}}},
  });
  const start = nodes['google-start'].click();
  assert.match(nodes.status.textContent,/Opening Google/);
  await nodes.register.submit({preventDefault(){}});
  await start;
  assert.equal(requests.length,1);
  assert.equal(requests[0].options.body,'{}');
  assert.equal(nodes.password.value,'');
  assert.equal(nodes.submit.disabled,false);
  await nodes['google-start'].click();
  assert.equal(url,'https://example.org/');
});

test('AC-100 confirmation handles offline, rate limit, expiry and cancellation',async () => {
  for (const scenario of ['offline','invalid',429,410,204]) {
    const nodes = {};
    let path;
    const element = id => nodes[id] ??= {focus(){},setAttribute(){},removeAttribute(){},addEventListener(key,fn){this[key]=fn;}};
    const fetch = async () => {
      if (scenario==='offline') throw Error();
      if (scenario==='invalid') return new Response('bad');
      if (scenario===204) return new Response(null,{status:204});
      return Response.json({error:'Failure'},{status:scenario,headers:{'Retry-After':'60'}});
    };
    vm.runInNewContext(fs.readFileSync('public/google-register.js','utf8'),{
      document:{getElementById:element,querySelector:()=>({content:'csrf'})},fetch,
      window:{location:{replace:value=>{path=value;}}},
    });
    if (scenario===204) {
      await nodes.cancel.click();
      assert.equal(path,'/register');
    } else {
      await nodes.confirm.submit({preventDefault(){}});
      assert.ok(nodes.error.textContent);
      assert.equal(nodes.create.disabled,false);
      if (scenario===429) assert.match(nodes.error.textContent,/60 seconds/);
      if (scenario===410) assert.equal(nodes.restart.hidden,false);
    }
  }
});
