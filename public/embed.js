(async function(){
  const {createChart}=document.getElementById('meridian-bundle')
  const {connect}=await import('/dist/feed.js')
  const frame=location.search==='?frame'
  const symbol=frame?'ETH/USD':'BTC/USD'
  const host=document.getElementById('host'), status=document.getElementById('source')
  const button=document.getElementById('toggle')
  document.getElementById('pair').textContent=symbol
  let stream,chart
  function mount(){
    chart=createChart(host,{timeframe:frame?'5m':'1m'})
    stream=connect(symbol,{
      history(rows,merge){chart.setHistory(rows,{merge})},
      tick(t){chart.pushTick(t)},
      status(s){status.textContent=s;status.dataset.status=s}
    })
    button.textContent='Destroy'
  }
  function destroy(){
    stream.close()
    chart.destroy()
    const d=chart.getDiagnostics()
    status.textContent='Resources · '+(d.activeTimers+d.activeListeners+d.activeRafs)
    button.textContent='Mount'
    chart=undefined
  }
  button.onclick=()=>chart?destroy():mount()
  mount()
  if(!frame){
    const child=document.createElement('iframe')
    child.src='/embed?frame'
    child.title='ETH/USD embedded chart'
    document.getElementById('nested').prepend(child)
  }
  addEventListener('pagehide',()=>chart && destroy())
  addEventListener('pageshow',e=>{if(e.persisted)mount()})
})()
