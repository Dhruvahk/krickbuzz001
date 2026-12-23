import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import WebSocket from 'ws';
import { startServer } from '../src/server.js';
import { config } from '../src/config.js';

function tmpDbPath(name) {
  return path.join(os.tmpdir(), `krikbuzz-${name}-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
}

function connectWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages = [];
    ws.on('message', (data) => {
      try { messages.push(JSON.parse(String(data))); } catch {}
    });
    ws.once('open', () => resolve({ ws, messages }));
    ws.once('error', reject);
  });
}

async function waitFor(predicate, timeoutMs = 3000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return false;
}

test('Full API & WebSocket contract verification', async (t) => {
  const dbPath = tmpDbPath('contract');
  const srv = await startServer({
    port: 0,
    dbPath,
    instanceId: 'test-1',
    simulatorEnabled: false,
    disableRedis: true,
    simulatorOvers: 2,
  });

  const base = `http://127.0.0.1:${srv.port}`;
  const wsBase = `ws://127.0.0.1:${srv.port}`;

  t.after(async () => {
    await srv.shutdown();
    for (const suffix of ['', '-wal', '-shm']) {
      try { fs.unlinkSync(`${dbPath}${suffix}`); } catch {}
    }
  });

  // 1. Health contract
  const healthRes = await fetch(`${base}/api/health`);
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.status, 'ok');

  // 2. Auth signup (must ignore client role='admin' and assign 'fan')
  const signupRes = await fetch(`${base}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'fan1@example.com',
      password: 'Password123',
      name: 'Fan One',
      role: 'admin',
    }),
  });
  assert.equal(signupRes.status, 201);
  const fanSignup = await signupRes.json();
  assert.ok(fanSignup.token);
  assert.equal(fanSignup.user.role, 'fan');

  // Login as fan
  const loginRes = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'fan1@example.com', password: 'Password123' }),
  });
  assert.equal(loginRes.status, 200);
  const fanToken = (await loginRes.json()).token;

  // Login as seeded admin
  const adminLoginRes = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: config.admin.email, password: config.admin.password }),
  });
  assert.equal(adminLoginRes.status, 200);
  const adminToken = (await adminLoginRes.json()).token;

  // Signup second fan for leaderboard comparison
  const fan2Res = await fetch(`${base}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'fan2@example.com', password: 'Password123', name: 'Fan Two' }),
  });
  const fan2Token = (await fan2Res.json()).token;

  // 3. Role enforcement on POST /api/matches/:id/simulate
  assert.equal((await fetch(`${base}/api/matches/demo/simulate`, { method: 'POST' })).status, 401);
  assert.equal(
    (await fetch(`${base}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
    })).status,
    403
  );

  // 4. GET /api/matches lists demo match
  const matchesRes = await fetch(`${base}/api/matches`);
  assert.equal(matchesRes.status, 200);
  const matchesJson = await matchesRes.json();
  assert.ok(matchesJson.matches.some((m) => m.id === 'demo'));

  // 5. Predictions BEFORE over 1 starts: exact / adjacent / duplicate / invalid
  const invalidBucket = await fetch(`${base}/api/matches/demo/predictions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
    body: JSON.stringify({ innings: 1, over: 1, bucket: '100+' }),
  });
  assert.equal(invalidBucket.status, 400);

  // Fan 1 predicts 6-10 (will be exact if over scores 8)
  const pred1 = await fetch(`${base}/api/matches/demo/predictions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
    body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' }),
  });
  assert.equal(pred1.status, 201);

  // Duplicate prediction blocked (409)
  const dupPred = await fetch(`${base}/api/matches/demo/predictions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
    body: JSON.stringify({ innings: 1, over: 1, bucket: '11+' }),
  });
  assert.equal(dupPred.status, 409);

  // Fan 2 predicts 11+ (adjacent to 6-10 → 3 points)
  const pred2 = await fetch(`${base}/api/matches/demo/predictions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan2Token}` },
    body: JSON.stringify({ innings: 1, over: 1, bucket: '11+' }),
  });
  assert.equal(pred2.status, 201);

  // 6. Admin simulates 1st ball (4 runs) → over 1 becomes LOCKED
  const ball1Res = await fetch(`${base}/api/matches/demo/simulate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ ball: { runsOffBat: 4, extras: 0, extraType: 'none' } }),
  });
  assert.equal(ball1Res.status, 201);

  const lockedPred = await fetch(`${base}/api/matches/demo/predictions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
    body: JSON.stringify({ innings: 1, over: 1, bucket: '0-5' }),
  });
  assert.equal(lockedPred.status, 409);

  // Simulate remaining 5 balls of over 1 (total runs = 4 + 1 + 1 + 2 + 0 + 0 = 8 → bucket 6-10)
  const restRuns = [1, 1, 2, 0, 0];
  for (const r of restRuns) {
    const res = await fetch(`${base}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ ball: { runsOffBat: r, extras: 0, extraType: 'none' } }),
    });
    assert.equal(res.status, 201);
  }

  // Leaderboard should now have Fan One = 10 pts, Fan Two = 3 pts
  const lbRes = await fetch(`${base}/api/matches/demo/leaderboard`);
  assert.equal(lbRes.status, 200);
  const { leaderboard } = await lbRes.json();
  assert.equal(leaderboard[0].name, 'Fan One');
  assert.equal(leaderboard[0].points, 10);
  assert.equal(leaderboard[1].name, 'Fan Two');
  assert.equal(leaderboard[1].points, 3);

  // 7. Replay API: GET /api/matches/demo/balls?since=2 returns seq 3..6 in order
  const ballsSinceRes = await fetch(`${base}/api/matches/demo/balls?since=2`);
  assert.equal(ballsSinceRes.status, 200);
  const { balls: sinceBalls } = await ballsSinceRes.json();
  assert.deepEqual(sinceBalls.map((b) => b.seq), [3, 4, 5, 6]);

  // 8. WebSocket reconnect replay: connect with since=2, then deliver seq 7 live
  const client = await connectWs(`${wsBase}/ws?matchId=demo&since=2`);
  const gotReplay = await waitFor(() => client.messages.filter((m) => m.type === 'ball').length >= 4);
  assert.equal(gotReplay, true);
  assert.deepEqual(
    client.messages.filter((m) => m.type === 'ball').map((m) => m.seq),
    [3, 4, 5, 6]
  );

  // Deliver ball 7 (6 runs) live and verify WS receives seq 7 in order with no duplicates
  await fetch(`${base}/api/matches/demo/simulate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ ball: { runsOffBat: 6, extras: 0, extraType: 'none' } }),
  });
  const gotBall7 = await waitFor(() => client.messages.some((m) => m.type === 'ball' && m.seq === 7));
  assert.equal(gotBall7, true);
  assert.deepEqual(
    client.messages.filter((m) => m.type === 'ball').map((m) => m.seq),
    [3, 4, 5, 6, 7]
  );
  client.ws.close();

  // 9. Chat moderation (422) & rate limit (5 per 10s → 429)
  const abusive = await fetch(`${base}/api/matches/demo/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
    body: JSON.stringify({ text: 'you are a bastard' }),
  });
  assert.equal(abusive.status, 422);

  for (let i = 1; i <= 5; i += 1) {
    const ok = await fetch(`${base}/api/matches/demo/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ text: `Great shot #${i}!` }),
    });
    assert.equal(ok.status, 201);
  }
  const limited = await fetch(`${base}/api/matches/demo/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fanToken}` },
    body: JSON.stringify({ text: 'Message #6 too fast!' }),
  });
  assert.equal(limited.status, 429);

  // 10. Ask the match (grounded + refusal)
  const askRes = await fetch(`${base}/api/matches/demo/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: 'What is the current score?' }),
  });
  assert.equal(askRes.status, 200);
  const askJson = await askRes.json();
  assert.match(askJson.answer, /14\/0/);

  const refuseRes = await fetch(`${base}/api/matches/demo/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question: 'Will it rain tomorrow?' }),
  });
  assert.equal(refuseRes.status, 200);
  const refuseJson = await refuseRes.json();
  assert.equal(refuseJson.refused, true);

  // 11. Complete innings 1 (oversLimit=2, need 5 more legal balls) and verify G2 AI summary
  for (let i = 0; i < 5; i += 1) {
    await fetch(`${base}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ ball: { runsOffBat: 2, extras: 0, extraType: 'none' } }),
    });
  }
  const hasSummary = await waitFor(async () => {
    const detail = await (await fetch(`${base}/api/matches/demo`)).json();
    return Array.isArray(detail.inningsSummaries) && detail.inningsSummaries.length >= 1;
  }, 3000);
  assert.equal(hasSummary, true);
  const detailFinal = await (await fetch(`${base}/api/matches/demo`)).json();
  assert.equal(detailFinal.inningsSummaries[0].highlights.length, 3);
});
