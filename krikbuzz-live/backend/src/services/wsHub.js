import { WebSocketServer, WebSocket } from 'ws';
import { computeMatchScorecard } from './cricketEngine.js';

export function createWsHub({ server, store, pubsub, instanceId }) {
  const wss = new WebSocketServer({ noServer: true });
  const rooms = new Map(); // matchId -> Set<ClientState>
  let totalConnected = 0;

  function getRoom(matchId) {
    if (!rooms.has(matchId)) rooms.set(matchId, new Set());
    return rooms.get(matchId);
  }

  function safeSend(ws, raw) {
    if (ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(raw);
      } catch {
        // Ignore broken sockets; close handler cleans up
      }
    }
  }

  function broadcastToRoom(matchId, event) {
    const room = rooms.get(matchId);
    if (!room || room.size === 0) return;

    const raw = JSON.stringify(event);

    for (const client of room) {
      if (event.type === 'match_reset') {
        client.lastSentSeq = 0;
        client.buffer.length = 0;
        safeSend(client.ws, raw);
        continue;
      }

      if (event.type === 'ball') {
        const seq = Number(event.seq);
        if (client.replaying) {
          client.buffer.push(event);
          continue;
        }
        if (seq <= client.lastSentSeq) continue;
        client.lastSentSeq = seq;
        safeSend(client.ws, raw);
        continue;
      }

      safeSend(client.ws, raw);
    }
  }

  // Subscribe to pub/sub events (both local and from sibling Redis-connected instances!)
  const unsubscribe = pubsub.subscribe((matchId, event) => {
    broadcastToRoom(matchId, event);
  });

  // Upgrade only /ws requests
  server.on('upgrade', (req, socket, head) => {
    let url;
    try {
      url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    } catch {
      socket.destroy();
      return;
    }

    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req, url);
    });
  });

  wss.on('connection', (ws, _req, url) => {
    const matchId = url.searchParams.get('matchId') || 'demo';
    const sinceParam = url.searchParams.get('since');
    const hasSince = sinceParam !== null && sinceParam !== '';
    const parsedSince = hasSince ? Math.max(0, Math.floor(Number(sinceParam) || 0)) : null;

    const match = store.getMatch(matchId);
    if (!match) {
      safeSend(ws, JSON.stringify({ type: 'error', error: `Match "${matchId}" not found` }));
      ws.close(1008, 'Match not found');
      return;
    }

    const client = {
      ws,
      matchId,
      isAlive: true,
      replaying: true,
      buffer: [],
      lastSentSeq: parsedSince ?? 0,
    };

    const room = getRoom(matchId);
    room.add(client);
    totalConnected += 1;

    ws.on('pong', () => {
      client.isAlive = true;
    });

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(String(data));
        if (msg.type === 'ping') {
          safeSend(ws, JSON.stringify({ type: 'pong', ts: Date.now() }));
        } else if (msg.type === 'sync' && Number.isFinite(Number(msg.since))) {
          const since = Math.max(0, Math.floor(Number(msg.since)));
          const missed = store.getBallsSince(matchId, since);
          for (const ball of missed) {
            if (ball.seq > client.lastSentSeq) {
              client.lastSentSeq = ball.seq;
              safeSend(ws, JSON.stringify({ type: 'ball', ...ball, seq: ball.seq }));
            }
          }
        }
      } catch {
        // Ignore malformed client frames
      }
    });

    ws.on('close', () => {
      room.delete(client);
      if (room.size === 0) rooms.delete(matchId);
      totalConnected = Math.max(0, totalConnected - 1);
    });

    ws.on('error', () => {
      room.delete(client);
      if (room.size === 0) rooms.delete(matchId);
    });

    // Synchronous read guarantees zero gap between replay and live fan-out!
    const allBalls = store.getAllBalls(matchId);
    const scorecard = computeMatchScorecard(match, allBalls);
    const inningsSummaries = store.getInningsSummaries(matchId);

    if (hasSince) {
      safeSend(
        ws,
        JSON.stringify({
          type: 'connected',
          matchId,
          instanceId,
          pubsubMode: pubsub.mode,
          replayFrom: parsedSince,
          lastSeq: scorecard.lastSeq,
          scorecard,
          inningsSummaries,
        })
      );

      // Replay EVERY missed ball strictly in ascending order before any live ball
      const missed = allBalls.filter((b) => b.seq > parsedSince);
      for (const ball of missed) {
        client.lastSentSeq = ball.seq;
        safeSend(ws, JSON.stringify({ type: 'ball', ...ball, seq: ball.seq }));
      }
    } else {
      client.lastSentSeq = scorecard.lastSeq;
      safeSend(
        ws,
        JSON.stringify({
          type: 'snapshot',
          matchId,
          instanceId,
          pubsubMode: pubsub.mode,
          lastSeq: scorecard.lastSeq,
          scorecard,
          recentBalls: allBalls.slice(-30),
          inningsSummaries,
        })
      );
    }

    // Flush any live balls buffered during replay without duplicates
    if (client.buffer.length > 0) {
      client.buffer.sort((a, b) => Number(a.seq) - Number(b.seq));
      for (const bufferedBall of client.buffer) {
        if (Number(bufferedBall.seq) > client.lastSentSeq) {
          client.lastSentSeq = Number(bufferedBall.seq);
          safeSend(ws, JSON.stringify(bufferedBall));
        }
      }
      client.buffer.length = 0;
    }
    client.replaying = false;
  });

  // Heartbeat to prune dead TCP sockets
  const heartbeat = setInterval(() => {
    for (const room of rooms.values()) {
      for (const client of room) {
        if (!client.isAlive) {
          client.ws.terminate();
          room.delete(client);
          totalConnected = Math.max(0, totalConnected - 1);
          continue;
        }
        client.isAlive = false;
        try {
          client.ws.ping();
        } catch {}
      }
    }
  }, 25_000);
  heartbeat.unref?.();

  return {
    getStats() {
      const byMatch = {};
      for (const [mId, set] of rooms.entries()) {
        byMatch[mId] = set.size;
      }
      return { totalConnected, byMatch, pubsubMode: pubsub.mode };
    },
    close() {
      clearInterval(heartbeat);
      unsubscribe();
      for (const room of rooms.values()) {
        for (const client of room) {
          try { client.ws.close(1001, 'Server shutting down'); } catch {}
        }
      }
      wss.close();
    },
  };
}
