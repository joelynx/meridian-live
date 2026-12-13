import { makeServer } from './server.mjs'

try { process.loadEnvFile('.env') } catch { /* Use host environment variables in cloud deployments. */ }

const port = Number(process.env.PORT || 3000)
const host = process.env.HOST || '0.0.0.0'
const key = process.env.REPLAY === '1' ? undefined : process.env.TWELVE_DATA_API_KEY

const server = makeServer({ key })
server.listen(port, host, () => {
  console.log(`Meridian live server listening on http://${host}:${port} (mode: ${key ? 'live' : 'replay'})`)
})

const shutdown = () => {
  server.stop()
  process.exit(0)
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
