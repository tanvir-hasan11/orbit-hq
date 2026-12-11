import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import { handleOrbitApiRequest } from './server/apiRouter.ts';
import { authenticateTokenOrDev } from './server/auth.ts';
import { attachLiveVoiceBridge } from './server/liveVoice.ts';
import { OrbitOfficeOrchestrator } from './server/orchestrator.ts';
import { OrbitSqliteStore } from './server/storage.ts';
import type { ServerWsMessage } from './src/shared/types.ts';

const PORT = Number(process.env.PORT ?? 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

async function bootstrap() {
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });
  const liveWss = new WebSocketServer({ noServer: true });

  const broadcast = (message: ServerWsMessage) => {
    const encoded = JSON.stringify(message);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(encoded);
      }
    }
  };

  const orchestrator = new OrbitOfficeOrchestrator(broadcast, new OrbitSqliteStore());
  attachLiveVoiceBridge(liveWss, orchestrator);

  server.on('upgrade', async (req, socket, head) => {
    const parsedUrl = new URL(req.url ?? '/', 'http://localhost');
    const pathname = parsedUrl.pathname;
    if (pathname !== '/ws' && pathname !== '/ws/live') {
      socket.destroy();
      return;
    }

    try {
      const token = parsedUrl.searchParams.get('token') ?? undefined;
      await authenticateTokenOrDev(token, orchestrator.getExecutiveMembers());
    } catch {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    if (pathname === '/ws') {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    } else {
      liveWss.handleUpgrade(req, socket, head, (ws) => {
        liveWss.emit('connection', ws, req);
      });
    }
  });

  wss.on('connection', (socket) => {
    orchestrator.setConnectedViewers(wss.clients.size);
    const snapshot: ServerWsMessage = {
      type: 'office:snapshot',
      payload: orchestrator.getSnapshot(),
    };
    socket.send(JSON.stringify(snapshot));

    socket.on('close', () => {
      orchestrator.setConnectedViewers(wss.clients.size);
    });

    socket.on('message', (raw) => {
      try {
        const parsed = JSON.parse(String(raw)) as { type?: string };
        if (parsed.type === 'ping') {
          socket.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
        } else if (parsed.type === 'office:sync') {
          socket.send(
            JSON.stringify({
              type: 'office:snapshot',
              payload: orchestrator.getSnapshot(),
            } satisfies ServerWsMessage)
          );
        }
      } catch {
        // Ignore malformed frames
      }
    });
  });

  // Delegate all /api/* routes to the shared runtime-agnostic router
  app.use('/api', async (req, res) => {
    try {
      const origin = `${req.protocol}://${req.get('host') || 'localhost'}`;
      const url = new URL(req.originalUrl, origin);
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (typeof v === 'string') headers.set(k, v);
        else if (Array.isArray(v)) headers.set(k, v.join(', '));
      }
      const method = req.method.toUpperCase();
      const hasBody = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
      const body = hasBody && req.body !== undefined ? JSON.stringify(req.body) : undefined;
      if (body && !headers.has('content-type')) {
        headers.set('content-type', 'application/json');
      }
      headers.delete('content-length');

      const webReq = new Request(url, { method, headers, body });
      const webRes = await handleOrbitApiRequest(webReq, orchestrator, {
        clientIp: req.ip || req.socket.remoteAddress || 'global',
      });
      res.status(webRes.status);
      webRes.headers.forEach((val, key) => {
        res.setHeader(key, val);
      });
      const text = await webRes.text();
      res.send(text);
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Internal server error.' });
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`ORBIT HQ server listening on http://0.0.0.0:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start ORBIT HQ server:', err);
  process.exit(1);
});
