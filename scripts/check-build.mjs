import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { createChart } from '../dist/chart.esm.js'

const script = {}
const context = { document: { currentScript: script } }
const source = await readFile('dist/chart.iife.js', 'utf8')
runInNewContext(source, context)
assert.equal(typeof createChart, 'function')
assert.equal(typeof script.createChart, 'function')
assert.deepEqual(Object.keys(context), ['document'])
assert.deepEqual(Object.getOwnPropertyNames(script), ['createChart'])

try { process.loadEnvFile('.env') } catch { /* May be a replay-only build. */ }
const credential = process.env.TWELVE_DATA_API_KEY
for (const dir of ['public', 'dist', 'src', 'demo', 'flutter', 'scripts', 'tests']) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch(error => {
    if (dir === 'demo' && error.code === 'ENOENT') return []
    throw error
  })
  for (const entry of entries) {
    if (!entry.isFile()) continue
    const buf = await readFile(entry.parentPath + '/' + entry.name)
    if (credential && buf.includes(credential)) throw new Error('Credential detected. Do not distribute.')
    if (dir === 'dist' && /TWELVE_DATA_API_KEY|apikey=|LightweightCharts|uPlot/.test(buf.toString()))
      throw new Error('Unexpected reference in browser build')
  }
}
console.log('ESM and global-free script exports verified.')
console.log(credential ? 'Credential absent from checked files.' : 'No configured credential to compare.')
