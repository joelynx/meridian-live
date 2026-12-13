import { createStore } from '../src/core/SeriesStore.ts'
import { cpus } from 'node:os'
import { createScene } from '../src/core/SceneBuilder.ts'
let checksum=0
function measures(fn,reps=1) {
  for(let i=0;i<100;i++) checksum+=fn(i)
  const samples=[]
  for(let i=0;i<501;i++){
    const start=performance.now()
    for(let j=0;j<reps;j++) checksum+=fn(i+j)
    samples.push((performance.now()-start)/reps)
  }
  samples.sort((a,b)=>a-b)
  return [250,475,495].map(i=>samples[i].toFixed(6)).join(' / ')
}
console.log(process.version,process.platform,cpus()[0].model)
console.log('p50 / p95 / p99, milliseconds per operation (501 samples)')
for(const n of [1000,10000,100000]){
  const rows=Array.from({length:n},(_,i)=>{
    const p=200+Math.sin(i/15)*10
    return {time:i*60,open:p,high:p+3,low:p-2,close:p+1}
  })
  const high=Float64Array.from(rows,b=>b.high),low=Float64Array.from(rows,b=>b.low)
  const store=createStore()
  store.mergeHistory(rows,true)
  function objects(){
    let h=-Infinity,l=Infinity
    for(let i=0;i<n;i++){h=Math.max(h,rows[i].high);l=Math.min(l,rows[i].low)}
    return h-l
  }
  function columns(){
    let h=-Infinity,l=Infinity
    for(let i=0;i<n;i++){h=Math.max(h,high[i]);l=Math.min(l,low[i])}
    return h-l
  }
  if(columns()!==objects()) throw new Error('Mismatch')
  const reps=Math.max(1,100000/n)
  console.log(n,'objects',measures(objects,reps))
  console.log(n,'columns',measures(columns,reps))
  console.log(n,'indexed ray',measures(i=>store.lastSeen(n-i%19,190+(i%32)).index,50))
  if(n===100000) {
    for(const visible of [2000,100000]){
      const scene=createScene(1000/visible)
      scene.resize(1118,580)
      scene.view.anchor(0,0)
      console.log(n,'base scene, visible',visible,measures(i=>{
        scene.view.pan(i%2?1:-1)
        scene.prepare(store,store,1/60,i===0)
        return scene.base().length
      }))
    }
  }
}
if(!Number.isFinite(checksum)) throw new Error('Invalid measurement')
