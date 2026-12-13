import { makeServer } from './server.mjs'

try { process.loadEnvFile('.env') } catch { /* Use host environment variables in cloud deployments. */ }

const port = Number(process.env.PORT || 3000)
const host = process.env.HOST || '0.0.0.0'
const raw = process.env.REPLAY === '1' ? '' : (process.env.TWELVE_DATA_API_KEY || '')
const key = raw.trim().replace(/^TWELVE_DATA_API_KEY=/i, '').replace(/^['"]|['"]$/g, '') || undefined

// Safe diagnostic wrapper: logs only HTTP status / provider status code (never logs URL or API key).
const request = async (url, init) => {
  const res = await fetch(url, init)
  if (!res.ok) {
    console.warn(`[upstream] HTTP ${res.status}`)
  } else {
    const clone = res.clone()
    clone.json().then((j) => {
      if (j && j.status === 'error') console.warn(`[upstream] code=${j.code} msg=${String(j.message || '').slice(0, 120)}`)
    }).catch(() => {})
  }
  return res
}

const server = makeServer({ key, request })
server.listen(port, host, () => {
  console.log(`Meridian live server listening on http://${host}:${port} (mode: ${key ? 'live' : 'replay'}, keyLen: ${key ? key.length : 0})`)
})

const shutdown = () => {
  server.stop()
  process.exit(0)
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
