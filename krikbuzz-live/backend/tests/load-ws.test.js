/**
 * Load & Realtime Test:
 * - Connects 50 concurrent WebSocket clients to /ws?matchId=demo
 * - Delivers 10 balls via admin API and measures p50 / p95 / max fan-out latency
 * - Verifies EVERY client received EVERY ball in strictly increasing seq order within 1,000 ms
 * - Verifies a reconnecting client with ?since=<seq> receives every missed ball in order with no duplicates
 */
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import WebSocket from 'ws';
import { startServer } from '../src/server.js';
import { config } from '../src/config.js';

const CLIENT_COUNT = 50;
const BALL_COUNT = 10;

async function run() {
  const dbPath = path.join(os.tmpdir(), `krikbuzz-load-${Date.now()}.db`);
  const srv = await startServer({
    port: 0,
    dbPath,
    instanceId: 'load-1',
    simulatorEnabled: false,
    disableRedis: true,
    simulatorOvers: 5,
  });

  const base = `http://127.0.0.1:${srv.port}`;
  const wsUrl = `ws://127.0.0.1:${srv.port}/ws?matchId=demo`;

  try {
    const loginRes = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: config.admin.email, password: config.admin.password }),
    });
    const { token } = await loginRes.json();

    // Connect 50 concurrent clients
    const clients = [];
    await Promise.all(
      Array.from({ length: CLIENT_COUNT }, (_, idx) => new Promise((resolve, reject) => {
        const ws = new WebSocket(wsUrl);
        const state = { idx, ws, seqs: [], latencies: [] };
        ws.on('message', (raw) => {
          const msg = JSON.parse(String(raw));
          if (msg.type === 'ball') {
            const receivedAt = performance.now();
            state.seqs.push(msg.seq);
            const sentAt = sendTimestamps.get(msg.seq);
            if (sentAt !== undefined) state.latencies.push(receivedAt - sentAt);
          }
        });
        ws.once('open', () => {
          clients.push(state);
          resolve();
        });
        ws.once('error', reject);
      }))
    );

    console.log(`[load-test] Connected ${clients.length} concurrent WebSocket clients`);

    const sendTimestamps = new Map();

    // Drop client #0 after ball 3 to test gap-free reconnect replay
    let droppedSeq = 0;

    for (let i = 1; i <= BALL_COUNT; i += 1) {
      if (i === 4) {
        droppedSeq = clients[0].seqs[clients[0].seqs.length - 1];
        clients[0].ws.close();
        await new Promise((r) => setTimeout(r, 80));
      }

      const t0 = performance.now();
      sendTimestamps.set(i, t0);
      const res = await fetch(`${base}/api/matches/demo/simulate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ ball: { runsOffBat: i % 4, extras: 0, extraType: 'none' } }),
      });
      assert.equal(res.status, 201);
      await new Promise((r) => setTimeout(r, 40));
    }

    // Allow final frames to arrive
    await new Promise((r) => setTimeout(r, 250));

    const expected = Array.from({ length: BALL_COUNT }, (_, i) => i + 1);
    const allLatencies = [];

    for (const c of clients.slice(1)) {
      assert.deepEqual(c.seqs, expected, `Client ${c.idx} missed or reordered balls`);
      allLatencies.push(...c.latencies);
    }

    allLatencies.sort((a, b) => a - b);
    const p50 = allLatencies[Math.floor(allLatencies.length * 0.5)];
    const p95 = allLatencies[Math.floor(allLatencies.length * 0.95)];
    const max = allLatencies[allLatencies.length - 1];

    console.log(
      `[load-test] Fan-out across ${CLIENT_COUNT - 1} live clients × ${BALL_COUNT} balls: p50=${p50.toFixed(1)}ms, p95=${p95.toFixed(1)}ms, max=${max.toFixed(1)}ms`
    );
    assert.ok(max < 1000, `Expected max latency < 1000ms, got ${max.toFixed(1)}ms`);

    // Reconnect dropped client #0 with ?since=droppedSeq
    const replayedSeqs = [];
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(`${wsUrl}&since=${droppedSeq}`);
      ws.on('message', (raw) => {
        const msg = JSON.parse(String(raw));
        if (msg.type === 'ball') replayedSeqs.push(msg.seq);
      });
      ws.once('open', () => setTimeout(() => { ws.close(); resolve(); }, 250));
      ws.once('error', reject);
    });

    const expectedReplay = Array.from({ length: BALL_COUNT - droppedSeq }, (_, i) => droppedSeq + i + 1);
    assert.deepEqual(replayedSeqs, expectedReplay, 'Reconnecting client must receive every missed ball in exact order');
    console.log(`[load-test] Reconnect replay from seq=${droppedSeq} received [${replayedSeqs.join(', ')}] (zero gaps, zero duplicates)`);

    for (const c of clients) {
      try { c.ws.close(); } catch {}
    }
    console.log('[load-test] PASS');
  } finally {
    await srv.shutdown();
    for (const suffix of ['', '-wal', '-shm']) {
      try { fs.unlinkSync(`${dbPath}${suffix}`); } catch {}
    }
  }
}

run().catch((err) => {
  console.error('[load-test] FAIL:', err);
  process.exit(1);
});
