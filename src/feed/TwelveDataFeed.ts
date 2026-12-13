import type { Bar, Tick } from '../core/SeriesStore.ts'
export type SymbolName = 'BTC/USD'|'ETH/USD'
export type History = { source: 'live'|'replay'; bars: Bar[] }
export async function history(symbol:SymbolName, outputsize=5000, signal?:AbortSignal, replay=false):Promise<History> {
  const params = new URLSearchParams({symbol, interval:'1min', outputsize:String(outputsize)})
  if(replay) params.set('replay','1')
  const res=await fetch('/api/history?'+params,{signal,cache:'no-store'})
  if(!res.ok) throw new Error('History unavailable')
  return res.json()
}

export type FeedStatus = 'connecting'|'live'|'replay'|'reconnecting'|'backfill'|'offline'
type Sink = {
  history(bars: Bar[], merge: boolean):void
  tick(t: Tick):void
  status(s: FeedStatus):void
}
export function connect(symbol:SymbolName, sink:Sink) {
  let socket:WebSocket|undefined, retry:number|undefined, watchdog:number|undefined
  let attempts=0, stopped=false, last=0, source:History['source']|undefined
  const controller=new AbortController()
  let fallback=false
  function schedule() {
    window.clearTimeout(watchdog)
    if(stopped || retry!==undefined) return
    sink.status('reconnecting')
    retry=window.setTimeout(()=>{
      retry=undefined
      void open()
    },Math.min(30000,500*2**attempts++))
  }
  async function open() {
    sink.status(last?'backfill':'connecting')
    try {
      const elapsed=Math.ceil((Date.now()/1000-last)/60)+3
      const result=await history(symbol,last?Math.min(5000,Math.max(5,elapsed)):5000,controller.signal,fallback)
      if(stopped) return
      if(source==='live' && result.source==='replay' && attempts<3) throw new Error('Backfill delayed')
      const changed=source && source!==result.source
      if(changed) { last=0; source=undefined; return void open() }
      sink.history(result.bars,!!last)
      source=result.source
      last=result.bars.at(-1)!.time
      const url=new URL('/ws',location.href)
      url.protocol=location.protocol==='https:'?'wss:':'ws:'
      url.searchParams.set('symbol',symbol)
      url.searchParams.set('source',source)
      const ws=socket=new WebSocket(url)
      function watch() {
        window.clearTimeout(watchdog)
        watchdog=window.setTimeout(()=>ws.close(),20000)
      }
      watch()
      ws.onmessage=e=>{
        if(stopped || ws!==socket) return
        const msg=JSON.parse(e.data)
        if(msg.event==='fallback' && attempts>=2) {
          last=0
          source=undefined
          fallback=true
          return
        }
        if(msg.event==='status') {watch(); sink.status(msg.source); return}
        if(msg.event!=='price' || msg.symbol!==symbol || !Number.isSafeInteger(msg.timestamp)
          || !Number.isFinite(msg.price)) return
        watch()
        attempts=0
        last=Math.max(last,msg.timestamp)
        sink.tick({timestamp:msg.timestamp,price:msg.price})
      }
      ws.onerror=()=>ws.close()
      ws.onclose=()=>{ if(ws===socket) schedule() }
    } catch { if(!stopped) schedule() }
  }
  void open()
  return {
    reconnect(){fallback=false; if(socket?.readyState===WebSocket.OPEN) socket.close()},
    close(){
      stopped=true
      controller.abort()
      window.clearTimeout(retry)
      window.clearTimeout(watchdog)
      socket?.close()
    }
  }
}
