import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatOvers,
  calculateRunRate,
  computeInningsStats,
  getBucketForRuns,
  scorePrediction,
  isOverLocked,
  getOverRunsSummary,
} from '../src/services/cricketEngine.js';
import { moderateMessage, hasInventedNumbers, askMatch } from '../src/services/aiService.js';
import { createRateLimiter } from '../src/services/rateLimiter.js';

test('formatOvers counts legal balls only', () => {
  assert.equal(formatOvers(0), '0.0');
  assert.equal(formatOvers(5), '0.5');
  assert.equal(formatOvers(6), '1.0');
  assert.equal(formatOvers(7), '1.1');
  assert.equal(formatOvers(30), '5.0');
});

test('calculateRunRate handles zero legal balls safely', () => {
  assert.equal(calculateRunRate(10, 0), 0);
  assert.equal(calculateRunRate(12, 6), 12);
  assert.equal(calculateRunRate(9, 6), 9);
  assert.equal(calculateRunRate(10, 3), 20);
});

test('computeInningsStats handles wides, no-balls, byes, leg-byes and run outs accurately', () => {
  const balls = [
    { seq: 1, innings: 1, over: 1, ballInOver: 1, overLabel: '0.1', batter: 'Kohli', nonStriker: 'Rohit', bowler: 'Starc', runsOffBat: 4, extras: 0, extraType: 'none', totalRuns: 4, isLegal: true, isWicket: false },
    { seq: 2, innings: 1, over: 1, ballInOver: 2, overLabel: '0.2wd', batter: 'Kohli', nonStriker: 'Rohit', bowler: 'Starc', runsOffBat: 0, extras: 1, extraType: 'wide', totalRuns: 1, isLegal: false, isWicket: false },
    { seq: 3, innings: 1, over: 1, ballInOver: 2, overLabel: '0.2nb', batter: 'Kohli', nonStriker: 'Rohit', bowler: 'Starc', runsOffBat: 6, extras: 1, extraType: 'noball', totalRuns: 7, isLegal: false, isWicket: false },
    { seq: 4, innings: 1, over: 1, ballInOver: 2, overLabel: '0.2', batter: 'Kohli', nonStriker: 'Rohit', bowler: 'Starc', runsOffBat: 0, extras: 2, extraType: 'legbye', totalRuns: 2, isLegal: true, isWicket: false },
    { seq: 5, innings: 1, over: 1, ballInOver: 3, overLabel: '0.3', batter: 'Kohli', nonStriker: 'Rohit', bowler: 'Starc', runsOffBat: 0, extras: 0, extraType: 'none', totalRuns: 0, isLegal: true, isWicket: true, wicketType: 'run out', dismissedPlayer: 'Kohli' },
  ];

  const stats = computeInningsStats(balls, 5, 'India', 'Australia');

  assert.equal(stats.runs, 14);
  assert.equal(stats.wickets, 1);
  assert.equal(stats.legalBalls, 3); // 4, legbye, wicket (wide and noball excluded)
  assert.equal(stats.overs, '0.3');
  assert.equal(stats.runRate, 28); // 14 runs in 0.5 overs = 28.00
  assert.equal(stats.extras.wides, 1);
  assert.equal(stats.extras.noBalls, 1);
  assert.equal(stats.extras.legByes, 2);
  assert.equal(stats.extras.total, 4);

  const kohli = stats.batters.find((b) => b.name === 'Kohli');
  assert.equal(kohli.runs, 10); // 4 + 6 (not wide or legbye)
  assert.equal(kohli.balls, 4); // wide does not count as ball faced
  assert.equal(kohli.out, true);

  const starc = stats.bowlers.find((b) => b.name === 'Starc');
  assert.equal(starc.legalBalls, 3);
  assert.equal(starc.runsConceded, 12); // legbye excluded from bowler runs
  assert.equal(starc.wickets, 0); // run out NOT credited to bowler
});

test('prediction buckets and scoring matrix (10 exact, 3 adjacent, 0 miss)', () => {
  assert.equal(getBucketForRuns(0), '0-5');
  assert.equal(getBucketForRuns(5), '0-5');
  assert.equal(getBucketForRuns(6), '6-10');
  assert.equal(getBucketForRuns(10), '6-10');
  assert.equal(getBucketForRuns(11), '11+');
  assert.equal(getBucketForRuns(24), '11+');

  assert.equal(scorePrediction('0-5', '0-5'), 10);
  assert.equal(scorePrediction('6-10', '6-10'), 10);
  assert.equal(scorePrediction('11+', '11+'), 10);

  assert.equal(scorePrediction('0-5', '6-10'), 3);
  assert.equal(scorePrediction('6-10', '0-5'), 3);
  assert.equal(scorePrediction('6-10', '11+'), 3);
  assert.equal(scorePrediction('11+', '6-10'), 3);

  assert.equal(scorePrediction('0-5', '11+'), 0);
  assert.equal(scorePrediction('11+', '0-5'), 0);
});

test('isOverLocked locks as soon as any ball in that over exists', () => {
  assert.equal(isOverLocked([], 1, 1, 5).locked, false);
  const balls = [
    { seq: 1, innings: 1, over: 1, isLegal: false, extraType: 'wide', totalRuns: 1 },
  ];
  assert.equal(isOverLocked(balls, 1, 1, 5).locked, true);
  assert.equal(isOverLocked(balls, 1, 2, 5).locked, false);
  assert.equal(isOverLocked(balls, 1, 6, 5).locked, true);
});

test('getOverRunsSummary aggregates all deliveries in an over', () => {
  const balls = [
    { seq: 1, innings: 1, over: 1, extraType: 'wide', totalRuns: 1, isLegal: false, isWicket: false },
    { seq: 2, innings: 1, over: 1, extraType: 'none', totalRuns: 4, isLegal: true, isWicket: false },
    { seq: 3, innings: 1, over: 1, extraType: 'none', totalRuns: 6, isLegal: true, isWicket: false },
  ];
  const s = getOverRunsSummary(balls, 1, 1);
  assert.equal(s.runs, 11);
  assert.equal(s.bucket, '11+');
  assert.equal(s.legalBalls, 2);
  assert.equal(s.isComplete, false);
});

test('moderation blocks abuse/profanity/obfuscation and allows cricket banter', async () => {
  const bad1 = await moderateMessage('you are a fucking idiot');
  assert.equal(bad1.allowed, false);

  const bad2 = await moderateMessage('f*ck this bowler');
  assert.equal(bad2.allowed, false);

  const bad3 = await moderateMessage('i will kill you after the match');
  assert.equal(bad3.allowed, false);

  const good1 = await moderateMessage('What a massive SIX! India crushing it!!');
  assert.equal(good1.allowed, true);
});

test('anti-hallucination verifier catches invented numbers', () => {
  const facts = { runs: 42, wickets: 2, overs: '3.2', topScorer: { name: 'Kohli', runs: 28 } };
  assert.equal(hasInventedNumbers('Kohli has 28 runs and the score is 42/2 in 3.2 overs.', facts), false);
  assert.equal(hasInventedNumbers('Kohli has 97 runs and hit 14 sixes.', facts), true);
});

test('grounded askMatch answers stats accurately and refuses unanswerable questions', async () => {
  const match = {
    id: 'demo',
    title: 'India vs Australia',
    venue: 'Bengaluru',
    oversLimit: 5,
    teamA: { name: 'India', short: 'IND' },
    teamB: { name: 'Australia', short: 'AUS' },
  };
  const balls = [
    { seq: 1, innings: 1, over: 1, ballInOver: 1, overLabel: '0.1', batter: 'Virat Kohli', nonStriker: 'Rohit Sharma', bowler: 'Pat Cummins', runsOffBat: 6, extras: 0, extraType: 'none', totalRuns: 6, isLegal: true, isWicket: false },
    { seq: 2, innings: 1, over: 1, ballInOver: 2, overLabel: '0.2', batter: 'Virat Kohli', nonStriker: 'Rohit Sharma', bowler: 'Pat Cummins', runsOffBat: 4, extras: 0, extraType: 'none', totalRuns: 4, isLegal: true, isWicket: false },
  ];

  const ans = await askMatch(match, balls, 'Who is the top scorer?');
  assert.equal(ans.refused, false);
  assert.match(ans.answer, /Virat Kohli/);
  assert.match(ans.answer, /10/);

  const weather = await askMatch(match, balls, 'What is the weather forecast tomorrow?');
  assert.equal(weather.refused, true);

  const career = await askMatch(match, balls, 'What is Virat Kohli jersey number and career ODI rank?');
  assert.equal(career.refused, true);
});

test('sliding window rate limiter enforces 5 messages per 10 seconds', async () => {
  const rl = createRateLimiter({ limit: 5, windowMs: 10_000 });
  for (let i = 0; i < 5; i += 1) {
    const r = await rl.check('user-1');
    assert.equal(r.allowed, true);
  }
  const blocked = await rl.check('user-1');
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 1);

  const otherUser = await rl.check('user-2');
  assert.equal(otherUser.allowed, true);
});
