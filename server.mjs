import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { WebSocketServer } from 'ws'
import { decodeHistory } from './src/feed/history.ts'

const symbols = ['BTC/USD','ETH/USD']
const routes = new Map()
for (const file of ['index.html','embed.html','bench.html','bench-run.html','harness.html','styles.css','demo.js','embed.js','bench.js','bench-run.js','dataset.js','harness.js']) {
  routes.set('/'+file,'public/'+file)
  if(file.endsWith('.html')) routes.set('/'+file.slice(0,-5),'public/'+file)
}
routes.set('/','public/index.html')
for(const name of ['chart.esm.js','chart.iife.js','feed.js']) routes.set('/dist/'+name,'dist/'+name)
const mime = {html:'text/html',js:'text/javascript',css:'text/css'}
const now = () => Math.floor(Date.now()/1000)
const round = x => Math.round(x*100)/100
const noise = x => {const a=Math.sin(x*71.17)*43758.545; return a-Math.floor(a)-0.5}
function replayPrice(symbol,ts) {
  const m=ts/60+(symbol==='BTC/USD'?0:573)
  const price=symbol==='BTC/USD'?67430:3520
  let ratio=1
  for(const [cycle,scale] of [[293,0.021],[82,0.009],[24,0.005],[9,0.0036],[4,0.002],[1.7,0.0013],[0.6,0.00085]]) {
    const i=Math.floor(m/cycle),f=m/cycle-i
    ratio+=scale*(noise(i)*(1-f)+noise(i+1)*f)
  }
  return round(price*(ratio+noise(Math.floor(m*60))*0.00018))
}
export function replay(symbol,count,ts=now()) {
  const end=ts-ts%60, spread=symbol==='BTC/USD'?34:2.3
  return Array.from({length:count},(_,i)=>{
    const time=end-(count-1-i)*60,open=replayPrice(symbol,time)
    const close=replayPrice(symbol,Math.min(ts,time+60))
    return {time,open,close,high:round(Math.max(open,close)+spread*(noise(time)+0.57)),
      low:round(Math.min(open,close)-spread*(noise(time+1)+0.57))}
  })
}

export function makeServer({key, request=fetch, dial=url=>new WebSocket(url)}={}) {
  const cache=new Map(), pending=new Map()
  async function history(symbol,size) {
    const cacheKey=symbol+'/'+size
    const hit=cache.get(cacheKey)
    if(hit && hit.until>Date.now()) return hit.data
    if(pending.has(cacheKey)) return pending.get(cacheKey)
    const task=(async()=>{
      if(key) try {
        const query=new URLSearchParams({symbol,interval:'1min',timezone:'UTC',outputsize:String(size),apikey:key})
        const response=await request('https://api.twelvedata.com/time_series?'+query,
          {signal:AbortSignal.timeout(6000),redirect:'error'})
        const json=await response.json()
        if(response.ok && Array.isArray(json.values) && json.values.length) {
          const bars=decodeHistory(json.values)
          return {source:'live',bars}
        }
      } catch { /* Never forward upstream errors or request URLs. */ }
      return {source:'replay',bars:replay(symbol,size)}
    })()
    pending.set(cacheKey,task)
    try {
      const data=await task
      if(cache.size>=16) cache.delete(cache.keys().next().value)
      cache.set(cacheKey,{data,until:Date.now()+(data.source==='live'?15000:5000)})
      return data
    } finally {pending.delete(cacheKey)}
  }
  const server=createServer(async(req,res)=>{
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('Cache-Control','no-store')
    try {
      const {pathname,searchParams:q}=new URL(req.url,'http://localhost')
      if(req.method!=='GET') return res.writeHead(405).end()
      if(pathname==='/api/history') {
        const symbol=q.get('symbol'), size=Number(q.get('outputsize')??5000)
        if(!symbols.includes(symbol) || q.get('interval')!=='1min' || !Number.isInteger(size) || size<1 || size>5000)
          return res.writeHead(400).end()
        const data=q.get('replay')==='1'?{source:'replay',bars:replay(symbol,size)}:await history(symbol,size)
        res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(data))
        return
      }
      const path=routes.get(pathname)
      if(!path) return res.writeHead(404).end()
      const content=await readFile(new URL(path,import.meta.url))
      res.writeHead(200,{'Content-Type':mime[path.split('.').pop()]+'; charset=utf-8'}).end(content)
    } catch {res.writeHead(500).end('Unavailable')}
  })

  // Only validated price events are forwarded. All tabs share one upstream.
  const wss=new WebSocketServer({noServer:true,maxPayload:1024})
  let upstream, heartbeat, deadline, replayTimer
  let subscribed=false
  const send=(client,data)=>{
    if(client.readyState===1 && client.bufferedAmount<65536) client.send(JSON.stringify(data))
  }
  function markLive(client) {
    if(client.replay || client.live) return
    client.live=true
    send(client,{event:'status',source:'live'})
  }
  function stopUpstream() {
    subscribed=false
    clearInterval(heartbeat)
    clearTimeout(deadline)
    const socket=upstream
    upstream=undefined
    socket?.close()
  }
  function fail() {
    stopUpstream()
    for(const client of wss.clients) if(!client.replay) {
      if(!client.receivedPrice) send(client,{event:'fallback'})
      client.close(1013,'Reconnect')
    }
  }
  function connectUpstream() {
    if(upstream) return
    try {
      const socket=upstream=dial('wss://ws.twelvedata.com/v1/quotes/price?apikey='+encodeURIComponent(key))
      deadline=setTimeout(fail,10000)
      socket.onopen=()=>{
        if(socket!==upstream) return
        socket.send(JSON.stringify({action:'subscribe',params:{symbols:symbols.join(',')}}))
        heartbeat=setInterval(()=>{if(socket.readyState===1) socket.send('{"action":"heartbeat"}')},10000)
      }
      socket.onmessage=({data})=>{
        if(socket!==upstream) return
        let msg
        try { msg=JSON.parse(data) } catch {return}
        const {event,symbol,timestamp,price}=msg ?? {}
        if(event==='subscribe-status' && msg.status==='ok') {
          subscribed=true
          clearTimeout(deadline)
          deadline=setTimeout(fail,18000)
          for(const client of wss.clients) markLive(client)
          return
        }
        if(event!=='price'||!symbols.includes(symbol)||!Number.isSafeInteger(timestamp)||!Number.isFinite(price)) return
        clearTimeout(deadline)
        deadline=setTimeout(fail,18000)
        for(const c of wss.clients) if(!c.replay && c.symbol===symbol) {
          markLive(c)
          c.receivedPrice=true
          send(c,{event,symbol,timestamp,price})
        }
      }
      socket.onerror=socket.onclose=()=>{if(upstream===socket) fail()}
    } catch {fail()}
  }
  server.on('upgrade',(req,socket,head)=>{
    const url=new URL(req.url,'http://localhost'), symbol=url.searchParams.get('symbol')
    if(url.pathname!=='/ws'||!symbols.includes(symbol) ||
      (req.headers.origin && !['http://'+req.headers.host,'https://'+req.headers.host].includes(req.headers.origin)))
      return socket.destroy()
    wss.handleUpgrade(req,socket,head,c=>{
      c.symbol=symbol
      c.replay=!key || url.searchParams.get('source')==='replay'
      c.on('error',()=>c.terminate())
      c.on('close',()=>{
        if(![...wss.clients].some(x=>!x.replay)) stopUpstream()
        if(![...wss.clients].some(x=>x.replay)) {clearInterval(replayTimer); replayTimer=undefined}
      })
      if(c.replay) {
        send(c,{event:'status',source:'replay'})
        if(!replayTimer) replayTimer=setInterval(()=>{
          const timestamp=now()
          for(const x of wss.clients) if(x.replay) send(x,{event:'price',symbol:x.symbol,timestamp,price:replayPrice(x.symbol,timestamp)})
        },1000)
      } else if(subscribed) markLive(c)
      else connectUpstream()
    })
  })
  server.stop=()=>{
    stopUpstream()
    clearInterval(replayTimer)
    for(const c of wss.clients) c.terminate()
    wss.close()
    server.close()
  }
  return server
}
if(import.meta.main) {
  try {process.loadEnvFile('.env')} catch { /* Replay without configuration. */ }
  const port=Number(process.env.PORT || 3000)
  const key=process.env.REPLAY==='1'?undefined:process.env.TWELVE_DATA_API_KEY
  makeServer({key}).listen(port,'127.0.0.1',()=>console.log('Meridian · http://127.0.0.1:'+port))
}
