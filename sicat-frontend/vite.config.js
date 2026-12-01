import http from 'node:http'
import https from 'node:https'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const BACKEND_TARGET = globalThis.process?.env?.VITE_BACKEND_URL || 'http://127.0.0.1:3000'
const EXPECTED_DISCONNECT_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'EPIPE',
  'ETIMEDOUT',
])

export function createSseProxyMiddleware(target = BACKEND_TARGET) {
  const targetUrl = new URL(target)
  const transport = targetUrl.protocol === 'https:' ? https : http
  const port = targetUrl.port || (targetUrl.protocol === 'https:' ? 443 : 80)

  return (req, res, next) => {
    const pathname = (req.url || '').split('?')[0]
    if (req.method !== 'GET' || pathname !== '/api/events/stream') {
      return next()
    }

    req.setTimeout?.(0)
    res.setTimeout?.(0)
    req.socket?.setTimeout?.(0)

    let closed = false
    const headers = {
      ...req.headers,
      host: targetUrl.host,
      connection: 'keep-alive',
    }

    let upstreamReq = null

    const abortUpstream = () => {
      if (closed) return
      closed = true
      req.off?.('aborted', abortUpstream)
      req.off?.('close', abortUpstream)
      res.off?.('close', abortUpstream)
      if (upstreamReq && !upstreamReq.destroyed) {
        upstreamReq.destroy()
      }
    }

    upstreamReq = transport.request(
      {
        protocol: targetUrl.protocol,
        hostname: targetUrl.hostname,
        port,
        method: 'GET',
        path: req.url,
        headers,
        agent: false,
        timeout: 0,
      },
      (upstreamRes) => {
        if (closed) {
          upstreamRes.destroy?.()
          return
        }

        const finish = () => {
          if (closed) return
          closed = true
          req.off?.('aborted', abortUpstream)
          req.off?.('close', abortUpstream)
          res.off?.('close', abortUpstream)
          if (!res.writableEnded) {
            res.end()
          }
        }

        res.writeHead(upstreamRes.statusCode || 200, upstreamRes.headers)
        res.flushHeaders?.()
        upstreamRes.pipe(res)

        upstreamRes.on('end', finish)
        upstreamRes.on('error', finish)
      }
    )

    upstreamReq.setTimeout(0)
    upstreamReq.on('error', (err) => {
      if (closed) return
      closed = true
      req.off?.('aborted', abortUpstream)
      req.off?.('close', abortUpstream)
      res.off?.('close', abortUpstream)

      if (!EXPECTED_DISCONNECT_CODES.has(err?.code)) {
        console.error('[vite sse proxy] Error inesperado:', err?.message || err)
      }

      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'SSE no disponible temporalmente' }))
      } else if (!res.writableEnded) {
        res.end()
      }
    })

    req.on('aborted', abortUpstream)
    req.on('close', abortUpstream)
    res.on('close', abortUpstream)
    upstreamReq.end()
  }
}

function sseProxyPlugin(target) {
  const middleware = createSseProxyMiddleware(target)
  return {
    name: 'sicat-sse-proxy',
    configureServer(server) {
      server.middlewares.use(middleware)
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware)
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), sseProxyPlugin(BACKEND_TARGET)],
  server: {
    proxy: {
      '/api': {
        target: BACKEND_TARGET,
        changeOrigin: true,
      },
    },
  },
  preview: {
    proxy: {
      '/api': {
        target: BACKEND_TARGET,
        changeOrigin: true,
      },
    },
  },
})

