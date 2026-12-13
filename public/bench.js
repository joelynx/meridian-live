import {history} from '/dist/feed.js'
import {extend} from './dataset.js'

const $=id=>document.getElementById(id)
const names={meridian:'Meridian',lightweight:'Lightweight Charts',uplot:'uPlot'}
const rows={}
for(const [key,name] of Object.entries(names)) {
  const row=$('scores').insertRow()
  row.insertCell().textContent=name
  rows[key]=row
}
function result(key,values) {
  const row=rows[key]
  while(row.cells.length>1)row.deleteCell(1)
  if(typeof values==='string') {
    const cell=row.insertCell()
    cell.colSpan=8
    cell.textContent=values
  } else for(const v of values)row.insertCell().textContent=v
}
for(const name in names) result(name,'—')

function trial(engine,bars) {
  return new Promise(resolve=>{
    const frame=document.createElement('iframe')
    frame.title=names[engine]+' benchmark'
    const timeout=setTimeout(()=>finish('Timed out'),45000)
    function finish(values){
      clearTimeout(timeout)
      result(engine,values)
      removeEventListener('message',message)
      frame.remove()
      resolve()
    }
    function message(e) {
      if(e.source!==frame.contentWindow || e.origin!==location.origin) return
      if(e.data.ready) frame.contentWindow.postMessage({engine,bars},location.origin)
      else if(e.data.progress) $('stage').textContent=names[engine]+' · '+e.data.progress
      else if(e.data.result) finish(e.data.result)
    }
    addEventListener('message',message)
    frame.src='/bench-run.html'
    $('runner').replaceChildren(frame)
  })
}
$('run').onclick=async()=>{
  $('run').disabled=true
  $('stage').textContent='Loading…'
  for(const name in names) result(name,'Queued')
  try {
    const data=await history('BTC/USD')
    if(data.bars.length!==5000) throw new Error()
    const bars=extend(data.bars)
    $('source').textContent=(data.source==='live'?'5,000 Twelve Data':'5,000 replay')+' + 95,000 resampled bars'
    $('source').dataset.status=data.source
    for(const key in names) {
      $('stage').textContent='Loading '+names[key]
      result(key,'Running…')
      await trial(key,bars)
    }
    $('stage').textContent='Finished'
  } catch {
    $('stage').textContent='A full 5,000-bar snapshot is required'
    for(const name in names) result(name,'Unavailable')
  } finally {$('run').disabled=false}
}
