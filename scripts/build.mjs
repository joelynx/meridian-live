import { build } from 'esbuild'
import { resolve, dirname } from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'
// Resolve only project sources. No package lookup in ancestor directories.
const sources={name:'sources',setup(ctx){
  ctx.onResolve({filter:/.*/},args=>({
    path:resolve(args.resolveDir,args.path),namespace:'chart'
  }))
  ctx.onLoad({filter:/.*/,namespace:'chart'},async({path})=>({
    contents:await readFile(path,'utf8'),loader:'ts',resolveDir:dirname(path)
  }))
}}
const shared={plugins:[sources],bundle:true,minify:true,target:'es2022',legalComments:'none',logLevel:'info'}
await build({...shared,entryPoints:['src/web/index.ts'],format:'esm',outfile:'dist/chart.esm.js'})
await writeFile('dist/chart.esm.d.ts',"export * from './web/index.js'\n")
await build({...shared,entryPoints:['src/feed/TwelveDataFeed.ts'],format:'esm',outfile:'dist/feed.js'})
// The host can import synchronously from its script element without a window global.
await build({...shared,stdin:{contents:`import {createChart} from './src/web/index.ts'
Object.defineProperty(document.currentScript,'createChart',{value:createChart})`,resolveDir:process.cwd()},
  format:'iife',outfile:'dist/chart.iife.js'})
