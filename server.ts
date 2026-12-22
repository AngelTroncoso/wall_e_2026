import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const HOST = '0.0.0.0';

interface RoomClient {
  ws: WebSocket;
  role: 'host' | 'remote';
  room: string;
}

interface RoomState {
  latestState: unknown | null;
  latestPhoto: unknown | null;
  clients: Set<RoomClient>;
}

const rooms = new Map<string, RoomState>();

function getOrCreateRoom(roomId: string): RoomState {
  let room = rooms.get(roomId);
  if (!room) {
    room = {
      latestState: null,
      latestPhoto: null,
      clients: new Set(),
    };
    rooms.set(roomId, room);
  }
  return room;
}

function broadcastRoomStats(roomId: string, room: RoomState): void {
  let hosts = 0;
  let remotes = 0;
  for (const c of room.clients) {
    if (c.role === 'host') hosts += 1;
    else remotes += 1;
  }
  const payload = JSON.stringify({
    type: 'presence',
    room: roomId,
    hosts,
    remotes,
  });
  for (const c of room.clients) {
    if (c.ws.readyState === WebSocket.OPEN) {
      c.ws.send(payload);
    }
  }
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, rooms: rooms.size });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws, req) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const roomId = (reqUrl.searchParams.get('room') || 'wally-lab').slice(0, 48);
    const roleParam = reqUrl.searchParams.get('role');
    const role: 'host' | 'remote' = roleParam === 'remote' ? 'remote' : 'host';

    const room = getOrCreateRoom(roomId);
    const client: RoomClient = { ws, role, room: roomId };
    room.clients.add(client);

    // Sync latest authoritative state & photo immediately on join
    if (room.latestState) {
      ws.send(JSON.stringify({ type: 'state_sync', payload: room.latestState }));
    }
    if (room.latestPhoto) {
      ws.send(JSON.stringify({ type: 'photo_captured', payload: room.latestPhoto }));
    }
    broadcastRoomStats(roomId, room);

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as { type?: string; payload?: unknown };
        if (!msg || typeof msg.type !== 'string') return;

        if (msg.type === 'state_sync') {
          room.latestState = msg.payload;
          const out = JSON.stringify({ type: 'state_sync', payload: msg.payload });
          for (const other of room.clients) {
            if (other !== client && other.ws.readyState === WebSocket.OPEN) {
              other.ws.send(out);
            }
          }
        } else if (msg.type === 'photo_captured') {
          room.latestPhoto = msg.payload;
          const out = JSON.stringify({ type: 'photo_captured', payload: msg.payload });
          for (const other of room.clients) {
            if (other !== client && other.ws.readyState === WebSocket.OPEN) {
              other.ws.send(out);
            }
          }
        } else if (msg.type === 'remote_command') {
          // Relay remote teleoperation commands to host(s) in the room
          const out = JSON.stringify({
            type: 'remote_command',
            payload: msg.payload,
            receivedAt: Date.now(),
          });
          for (const other of room.clients) {
            if (other.role === 'host' && other.ws.readyState === WebSocket.OPEN) {
              other.ws.send(out);
            }
          }
        }
      } catch {
        // Ignore malformed frames
      }
    });

    ws.on('close', () => {
      room.clients.delete(client);
      if (room.clients.size === 0) {
        rooms.delete(roomId);
      } else {
        broadcastRoomStats(roomId, room);
      }
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, HOST, () => {
    console.log(`[WALLY Server] Listening on http://${HOST}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('[WALLY Server] Fatal startup error:', err);
  process.exit(1);
});
