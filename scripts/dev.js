import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { extname } from 'node:path'
import { handle } from '../server/api.js'
import { localDB } from './local-db.js'

if (!existsSync('.env')) {
  writeFileSync(
    '.env',
    ['SQUALL_ADMIN_TOKEN', 'SQUALL_DATA_KEY']
      .map((k) => k + '=' + randomBytes(32).toString('hex'))
      .join('\n') + '\n',
    { mode: 0o600, flag: 'wx' }
  )
}
process.loadEnvFile('.env')
const { rpc } = await localDB('.local')
const port = Number(process.env.PORT || 8788)
const mime = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.svg': 'image/svg+xml',
}
createServer(async (req, res) => {
  try {
    if (!['localhost:' + port, '127.0.0.1:' + port].includes(req.headers.host))
      return res.writeHead(403).end()
    const url = new URL(req.url, 'http://' + req.headers.host)
    if (/^\/(sub|api|rules)\//.test(url.pathname)) {
      const request = new Request(url, {
        method: req.method,
        headers: req.headers,
        duplex: 'half',
        body: ['HEAD', 'GET'].includes(req.method) ? undefined : req,
      })
      const response = await handle(request, process.env, { rpc, local: true })
      res.writeHead(response.status, Object.fromEntries(response.headers))
      res.end(Buffer.from(await response.arrayBuffer()))
      return
    }
    const file = url.pathname === '/' ? '/index.html' : url.pathname
    if (!/^\/[\w-]+\.(html|css|js|svg)$/.test(file) || !existsSync('web' + file))
      return res.writeHead(404).end()
    const headers = JSON.parse(readFileSync('edgeone.json')).headers[0].headers
    for (const { key, value } of headers) res.setHeader(key, value)
    res.setHeader('Content-Type', mime[extname(file)] + '; charset=utf-8')
    res.end(readFileSync('web' + file))
  } catch {
    res.writeHead(500).end()
  }
}).listen(port, '127.0.0.1', () =>
  console.log('http://127.0.0.1:' + port + ' · Local PGlite · see SQUALL_ADMIN_TOKEN in .env')
)
