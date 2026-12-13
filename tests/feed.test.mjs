import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { makeServer } from '../server.mjs'
import { connect } from '../src/feed/TwelveDataFeed.ts'

async function start(t,params) {
  const srv=makeServer(params)
  srv.listen(0,'127.0.0.1')
  await once(srv,'listening')
  t.after(()=>srv.stop())
  return 'http://127.0.0.1:'+srv.address().port
}
const query='/api/history?symbol=BTC/USD&interval=1min&outputsize=5'
test('REST normalizes UTC strings, whitelists output and coalesces concurrent history calls',async t=>{
  const key=randomUUID()
  let requests=0
  const root=await start(t,{key,request:async()=>{
    requests++
    return Response.json({extra:key,values:['01','00'].map(min=>({
      datetime:'2026-01-01 12:'+min+':00',open:'2',high:'5',low:'1',close:'4',extra:key
    }))})
  }})
  const results=await Promise.all([fetch(root+query),fetch(root+query)])
  assert.equal(requests,1)
  for(const res of results){
    const body=await res.text()
    assert.ok(!body.includes(key))
    const {source,bars}=JSON.parse(body)
    assert.equal(source,'live')
    assert.deepEqual(bars[0],{time:Date.UTC(2026,0,1,12)/1000,open:2,high:5,low:1,close:4})
    assert.equal(bars[1].time-bars[0].time,60)
  }
  for(const path of ['/.env','/server.mjs','/src/core/SeriesStore.ts','/node_modules/ws/index.js'])
    assert.equal((await fetch(root+path)).status,404)
  assert.equal((await fetch(root+query.replace('BTC','ABC'))).status,400)
})
test('upstream errors stay private, with matching synthetic REST and WS replay',{timeout:6000},async t=>{
  const key=randomUUID()
  const root=await start(t,{key,request:async()=>{throw new Error(key)}})
  const body=await (await fetch(root+query)).text()
  assert.ok(!body.includes(key))
  const {source,bars}=JSON.parse(body)
  assert.equal(source,'replay')
  assert.equal(bars.length,5)
  const socket=new WebSocket(root.replace('http','ws')+'/ws?symbol=BTC/USD&source=replay')
  t.after(()=>socket.close())
  const [event]=await once(socket,'message')
  assert.equal(JSON.parse(event.data).source,'replay')
  const [quote]=await once(socket,'message')
  assert.equal(JSON.parse(quote.data).event,'price')
  assert.ok(Math.abs(JSON.parse(quote.data).price-bars.at(-1).close)<300)
})
test('shared upstream passes only price fields and reports an unavailable stream',{timeout:4000},async t=>{
  const key=randomUUID(), upstream={close(){},send(){}}
  let ready
  const started=new Promise(r=>{ready=r})
  const root=await start(t,{key,dial(){ready();return upstream}})
  const socket=new WebSocket(root.replace('http','ws')+'/ws?symbol=BTC/USD')
  t.after(()=>socket.close())
  const received=[]
  socket.onmessage=e=>received.push(e.data)
  await started
  upstream.onopen()
  upstream.onmessage({data:JSON.stringify({event:'price',symbol:'BTC/USD',timestamp:360,price:41,extra:key})})
  upstream.onclose()
  await once(socket,'close')
  assert.ok(!received.join('').includes(key))
  assert.deepEqual(received.map(v=>JSON.parse(v)),[{event:'status',source:'live'},{event:'price',symbol:'BTC/USD',timestamp:360,price:41}])
})
test('subscribe-status immediately marks live clients including late joiners, without affecting replay',{timeout:5000},async t=>{
  const upstream={send(){},close(){}}
  const root=await start(t,{key:randomUUID(),dial:()=>upstream})
  const connectClient=(symbol,source='live')=>{
    const ws=new WebSocket(root.replace('http','ws')+'/ws?symbol='+symbol+'&source='+source)
    const messages=[]
    ws.addEventListener('message',e=>messages.push(JSON.parse(e.data)))
    t.after(()=>ws.close())
    return {ws,messages}
  }
  const btc=connectClient('BTC/USD'), eth=connectClient('ETH/USD')
  await Promise.all([once(btc.ws,'open'),once(eth.ws,'open')])
  const replay=connectClient('ETH/USD','replay')
  await once(replay.ws,'message')
  upstream.onopen()
  const ack=status=>upstream.onmessage({data:JSON.stringify({event:'subscribe-status',status,extra:'ignored'})})
  ack('error')
  const ready=Promise.all([once(btc.ws,'message'),once(eth.ws,'message')])
  ack('ok')
  await ready
  const live={event:'status',source:'live'}
  assert.deepEqual(btc.messages,[live])
  assert.deepEqual(eth.messages,[live])
  const late=connectClient('BTC/USD')
  await once(late.ws,'message')
  assert.deepEqual(late.messages,[live])
  ack('ok')
  const quote={event:'price',symbol:'BTC/USD',timestamp:60,price:101}
  const delivered=Promise.all([once(btc.ws,'message'),once(late.ws,'message')])
  upstream.onmessage({data:JSON.stringify(quote)})
  await delivered
  assert.deepEqual(btc.messages,[live,quote])
  assert.deepEqual(late.messages,[live,quote])
  assert.deepEqual(eth.messages,[live])
  assert.deepEqual(replay.messages.filter(m=>m.event==='status'),[{event:'status',source:'replay'}])
})
test('public harness route, auto-run entry and module are served from the allowlist',async t=>{
  const root=await start(t)
  for(const path of ['/harness','/harness?run=1','/harness.html']) {
    const res=await fetch(root+path)
    assert.equal(res.status,200)
    assert.match(res.headers.get('content-type'),/^text\/html/)
    assert.match(await res.text(),/type="module" src="\/harness.js"/)
  }
  const js=await fetch(root+'/harness.js')
  assert.equal(js.status,200)
  assert.match(js.headers.get('content-type'),/javascript/)
  const source=await js.text()
  assert.match(source,/import \{ createChart \} from '\/dist\/chart.esm.js'/)
  assert.doesNotMatch(source,/\/src\/|\/api\/|\/dist\/feed/)
  assert.match(source,/get\('run'\)===['"]1['"]/)
  for(const path of ['/','/bench','/embed'])
    assert.match(await (await fetch(root+path)).text(),/href="\/harness"/)
})
test('stream client backs off, requests missing minutes, merges and cancels on close',async t=>{
  const original={fetch,WebSocket}
  const sockets=[], timers=new Map(), merges=[]
  Object.assign(globalThis,{
    location:{href:'http://localhost/'},
    window:{setTimeout(fn,ms){timers.set(ms,fn);return ms},clearTimeout(id){timers.delete(id)}},
    WebSocket:class {static OPEN=1; readyState=1; constructor(){sockets.push(this)} close(){this.onclose()}},
    fetch:async()=>Response.json({source:'live',bars:[{time:Math.floor(Date.now()/1000)-300}]})
  })
  t.after(()=>{Object.assign(globalThis,original);delete globalThis.window;delete globalThis.location})
  const feed=connect('BTC/USD',{history:(_,merge)=>merges.push(merge),status(){},tick(){}})
  const flush=()=>new Promise(r=>setImmediate(r))
  await flush()
  for(const delay of [500,1000]) {
    sockets.at(-1).close()
    const fn=timers.get(delay)
    timers.delete(delay)
    fn()
    await flush()
  }
  assert.deepEqual(merges,[false,true,true])
  feed.close()
  assert.equal(timers.size,0)
})
