import type { Bar } from '../core/SeriesStore.ts'
type Row = {datetime:string; open:string; high:string; low:string; close:string; volume?:string}
export function decodeHistory(values: Row[]): Bar[] {
  return values.map(row=>{
    if (!/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(row.datetime)) throw new Error('Invalid time')
    const time=Date.parse(row.datetime.replace(' ','T')+'Z')/1000
    const [open,high,low,close]=[row.open,row.high,row.low,row.close].map(x=>String(x).trim()===''?NaN:Number(x))
    const volume=row.volume==null || row.volume===''?undefined:Number(row.volume)
    if(![time,open,high,low,close].every(Number.isFinite) || high<Math.max(open,close)
      || low>Math.min(open,close) || (volume!==undefined && (!Number.isFinite(volume) || volume<0)))
      throw new Error('Invalid history')
    return {time,open,high,low,close,...(volume===undefined?{}:{volume})}
  }).reverse()
}
