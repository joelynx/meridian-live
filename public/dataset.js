// Bootstrap contiguous blocks of real candle returns with a fixed PRNG.
// The final 5,000 candles retain their original timestamps and OHLC.
export function extend(bars, total=100000) {
  if (!bars.length) throw new Error('No history')
  let seed=42017
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32)
  const out=new Array(total), offset=total-bars.length
  let next=bars[0].open, sample=0
  for(let i=offset-1;i>=0;i--) {
    if(sample<=0 || i%60===0) sample=Math.floor(random()*bars.length)
    const b=bars[sample--], k=next/b.close
    const open=b.open*k
    out[i]={time:bars[0].time-(offset-i)*60,open,high:Math.max(next,open,b.high*k),
      low:Math.min(next,open,b.low*k),close:next}
    next=open
  }
  for(let i=0;i<bars.length;i++) out[offset+i]=bars[i]
  return out
}
