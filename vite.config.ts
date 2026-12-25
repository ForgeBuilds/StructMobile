import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { Readable } from 'node:stream'
import { defineConfig, type Plugin, type PreviewServer, type ViteDevServer } from 'vite'

const providerProxyPlugin = (): Plugin => {
  const attach = (server: ViteDevServer | PreviewServer) => {
    server.middlewares.use('/__struct_provider', async (req, res) => {
      if (req.method !== 'POST') {
        res.statusCode = 405
        res.end('Method Not Allowed')
        return
      }

      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(Buffer.from(chunk))
      try {
        const payload = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
          url?: string
          method?: string
          headers?: Record<string, string>
          body?: string
        }
        if (!payload.url || !/^https?:\/\//i.test(payload.url)) {
          res.statusCode = 400
          res.end('Invalid upstream URL')
          return
        }
        const method = (payload.method ?? 'POST').toUpperCase()
        if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
          res.statusCode = 400
          res.end('Invalid upstream method')
          return
        }
        const upstream = await fetch(payload.url, {
          method,
          headers: payload.headers,
          body: method === 'GET' ? undefined : payload.body,
        })
        res.statusCode = upstream.status
        res.statusMessage = upstream.statusText
        for (const name of ['content-type', 'retry-after', 'cache-control']) {
          const value = upstream.headers.get(name)
          if (value) res.setHeader(name, value)
        }
        if (!upstream.body) res.end()
        else Readable.fromWeb(upstream.body as import('node:stream/web').ReadableStream).pipe(res)
      } catch (error) {
        res.statusCode = 502
        res.setHeader('content-type', 'text/plain')
        res.end(error instanceof Error ? error.message : String(error))
      }
    })
  }

  return {
    name: 'struct-provider-proxy',
    configureServer: attach,
    configurePreviewServer: attach,
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), providerProxyPlugin()],
  // Expose the dev server on the LAN so a phone can open it.
  server: { host: true },
})
