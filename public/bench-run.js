const host=document.getElementById('test')
const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve))
const fixed=value=>value.toFixed(2)
const clock=()=>performance.now()
function mount(name,create,bars){
  const width=host.clientWidth,height=host.clientHeight,n=bars.length,count=Math.min(2000,n)
  if(name==='meridian'){
    const chart=create(host,{visibleBars:count})
    chart.setHistory(bars)
    const spacing=chart.getDiagnostics().barSpacing
    let previous=n-count
    return {
      pan(start){chart.panBy((previous-start)*spacing);previous=start},
      tick(b){chart.pushBar(b)},
      destroy(){chart.destroy()}
    }
  }
  if(name==='lightweight'){
    const lib=window.LightweightCharts
    const chart=lib.createChart(host,{width,height,layout:{background:{color:'#10141d'},textColor:'#909cb1'},
      timeScale:{minBarSpacing:0.01,timeVisible:true},grid:{vertLines:{color:'#1e2531'},horzLines:{color:'#1e2531'}}})
    const candles=chart.addSeries(lib.CandlestickSeries)
    candles.setData(bars)
    const pan=start=>chart.timeScale().setVisibleLogicalRange({from:start-0.5,to:start+count-0.5})
    pan(n-count)
    return {pan,tick:b=>candles.update(b),destroy:()=>chart.remove()}
  }
  const data=['time','open','high','low','close'].map(k=>bars.map(b=>b[k]))
  const [time,open,high,low,close]=data
  function draw(u) {
    const {ctx}=u
    const [a,b]=u.series[0].idxs
    const w=Math.max(1,Math.floor(u.bbox.width/Math.max(1,b-a+1)*0.7))
    ctx.save()
    ctx.beginPath()
    ctx.rect(u.bbox.left,u.bbox.top,u.bbox.width,u.bbox.height)
    ctx.clip()
    for(let i=a;i<=b;i++) {
      const x=Math.round(u.valToPos(time[i],'x',true)), y=p=>Math.round(u.valToPos(p,'y',true))
      ctx.fillStyle=close[i]>=open[i]?'#24c5a0':'#f36779'
      ctx.fillRect(x,y(high[i]),1,Math.max(1,y(low[i])-y(high[i])))
      if(w>1)ctx.fillRect(x-(w>>1),Math.min(y(open[i]),y(close[i])),w,Math.max(1,Math.abs(y(open[i])-y(close[i]))))
    }
    ctx.restore()
  }
  const chart=new window.uPlot({width,height,cursor:{show:false},legend:{show:false},
    series:[{},...Array.from({length:4},()=>({paths:()=>null,points:{show:false}}))],
    axes:[{stroke:'#909cb1'},{stroke:'#909cb1'}],hooks:{draw:[draw]}},data,host)
  const pan=start=>chart.setScale('x',{min:time[start]-30,max:time[start+count-1]+30})
  pan(n-count)
  return {pan,tick(b){close[n-1]=b.close;chart.setData(data,false)},destroy:()=>chart.destroy()}
}

// Only inspect direct data properties. Avoid invoking getters on platform objects.
function exposed(){
  for(const node of [window,...document.querySelectorAll('*')]) {
    for(const key of Reflect.ownKeys(node)){
      const v=Object.getOwnPropertyDescriptor(node,key)?.value
      if((Array.isArray(v)||ArrayBuffer.isView(v)) && v.length>=1000) return 'Found'
    }
  }
  return 'None seen'
}
// Instrument only the teardown run. Each comparison frame is discarded afterwards.
function monitor(){
  const active=new Set(), timers=new Set(), rafs=new Set(), observers=new Set()
  const proto=EventTarget.prototype, add=proto.addEventListener, remove=proto.removeEventListener
  const capture=opts=>typeof opts==='boolean'?opts:!!opts?.capture
  function registration(target,type,fn,opts) {
    return [...active].find(item=>item.target===target && item.type===type && item.fn===fn && item.capture===capture(opts))
  }
  proto.addEventListener=function(type,fn,opts){
    if(!registration(this,type,fn,opts) && !opts?.signal?.aborted){
      const item={target:this,type,fn,capture:capture(opts)}
      active.add(item)
      if(opts?.signal) add.call(opts.signal,'abort',()=>active.delete(item),{once:true})
    }
    return add.call(this,type,fn,opts)
  }
  proto.removeEventListener=function(type,fn,opts){
    active.delete(registration(this,type,fn,opts))
    return remove.call(this,type,fn,opts)
  }
  for(const [set,clear,ids] of [['requestAnimationFrame','cancelAnimationFrame',rafs],
    ['setTimeout','clearTimeout',timers],['setInterval','clearInterval',timers]]) {
    const original=window[set],cancel=window[clear]
    window[set]=(fn,...args)=>{
      const id=original((...values)=>{
        if(set!=='setInterval')ids.delete(id)
        fn(...values)
      },...args)
      ids.add(id)
      return id
    }
    window[clear]=id=>{ids.delete(id);cancel(id)}
  }
  window.ResizeObserver=class extends ResizeObserver {
    observe(...args){observers.add(this);super.observe(...args)}
    disconnect(){observers.delete(this);super.disconnect()}
  }
  return ()=>active.size+timers.size+rafs.size+observers.size+host.childElementCount
}
export async function run(name,create,bytes,bars,progress) {
  const short=bars.slice(-200)
  async function build(rows) {
    const t=clock(), chart=mount(name,create,rows)
    await frame()
    await frame()
    return {chart,ms:clock()-t}
  }
  progress('First candle')
  const first=await build(bars.slice(-1))
  first.chart.destroy()
  progress('Building 100k bars')
  const {chart,ms}=await build(bars)
  const hygiene=exposed()
  progress('Panning')
  let then=await frame(),start=then,worst=0
  for(let i=1;i<=120;i++){
    chart.pan(Math.round(98000*(1-i/120)))
    const now=await frame()
    worst=Math.max(worst,now-then)
    then=now
  }
  const fps=120000/(then-start)
  chart.pan(98000)
  for(let i=0;i<10;i++)await frame()
  progress('Updating last candle')
  const times=[],last=bars.at(-1)
  for(let i=0;i<15;i++){
    const t=clock()
    chart.tick({...last,close:i%2?last.high:last.low})
    await frame()
    times.push(clock()-t)
  }
  chart.destroy()
  await frame()
  progress('Checking 20 lifecycles')
  const residuals=monitor()
  for(let i=0;i<20;i++) {
    const small=mount(name,create,short)
    await frame()
    small.destroy()
  }
  await frame()
  return [fixed(bytes/1024),fixed(first.ms),fixed(ms),fps.toFixed(1),fixed(worst),fixed(times.sort((a,b)=>a-b)[7]),residuals(),hygiene]
}
