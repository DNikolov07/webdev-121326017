const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
test('AC-84 pending guard, accessible recovery, uncertain result and success',async () => {
  const nodes = {};
  let submit, focused, calls=0, finish;
  const element = id => nodes[id] ??= { value:'draft',focus(){focused=id;},setAttribute(k,v){this[k]=v;},removeAttribute(k){delete this[k];},
    addEventListener(_,fn){submit=fn;} };
  const fetch = () => { calls++; return new Promise(resolve=>{finish=resolve;}); };
  vm.runInNewContext(fs.readFileSync('public/register.js','utf8'),{ document:{ getElementById:element,querySelector:()=>({content:'csrf'}) }, fetch });
  const send = () => submit({preventDefault(){}});
  const start = send();
  await send();
  assert.equal(calls,1);
  assert.equal(nodes.submit.disabled,true);
  assert.match(nodes.status.textContent,/Creating/);
  finish(Response.json({field:'email',error:'Invalid'},{status:400}));
  await start;
  assert.equal(focused,'email');
  assert.equal(nodes.password.value,'');
  assert.equal(nodes.displayName.value,'draft');
  for (const response of [undefined,new Response('bad'),...[403,409,413,415,429,500].map(status=>Response.json({error:'Failed'},{status}))]) {
    const attempt = send();
    finish(response);
    await attempt;
    assert.equal(nodes.submit.disabled,false);
    assert.equal(focused,'error');
  }
  const done = send();
  finish(Response.json({user:{id:1,displayName:'Sam'}},{status:201}));
  await done;
  assert.equal(focused,'continue');
  assert.match(nodes.status.textContent,/signed in/);
});
