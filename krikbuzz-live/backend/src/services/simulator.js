import {
  computeMatchScorecard,
  getOverRunsSummary,
  scorePrediction,
  isLegalDelivery,
} from './cricketEngine.js';
import { generateBallCommentary, generateInningsSummary } from './aiService.js';

export const DEMO_TEAMS = {
  teamA: {
    name: 'India',
    short: 'IND',
    color: '#2563eb',
    batters: [
      'Rohit Sharma',
      'Shubman Gill',
      'Virat Kohli',
      'Suryakumar Yadav',
      'KL Rahul',
      'Hardik Pandya',
      'Ravindra Jadeja',
      'Axar Patel',
      'Jasprit Bumrah',
      'Mohammed Siraj',
      'Arshdeep Singh',
    ],
    bowlers: ['Jasprit Bumrah', 'Arshdeep Singh', 'Hardik Pandya', 'Ravindra Jadeja', 'Mohammed Siraj'],
  },
  teamB: {
    name: 'Australia',
    short: 'AUS',
    color: '#eab308',
    batters: [
      'Travis Head',
      'David Warner',
      'Mitchell Marsh',
      'Glenn Maxwell',
      'Marcus Stoinis',
      'Tim David',
      'Josh Inglis',
      'Pat Cummins',
      'Mitchell Starc',
      'Adam Zampa',
      'Josh Hazlewood',
    ],
    bowlers: ['Mitchell Starc', 'Pat Cummins', 'Josh Hazlewood', 'Adam Zampa', 'Glenn Maxwell'],
  },
};

export const SECONDARY_MATCH = {
  id: 'ipl-final',
  title: 'Mumbai Challengers vs Chennai Kings',
  format: 'T20 Showcase',
  venue: 'Wankhede Stadium, Mumbai',
  oversLimit: 5,
  toss: 'Mumbai Challengers won the toss and opted to bat',
  teamA: {
    name: 'Mumbai Challengers',
    short: 'MCH',
    color: '#06b6d4',
    batters: [
      'Ishan Kishan',
      'Aryan Mehta',
      'Tilak Varma',
      'Devansh Rao',
      'Nihal Verma',
      'Karan Nair',
      'Rohan Kulkarni',
      'Sagar Deshmukh',
      'Varun Joshi',
      'Pratik Shah',
      'Vikram Iyer',
    ],
    bowlers: ['Varun Joshi', 'Pratik Shah', 'Vikram Iyer', 'Karan Nair', 'Sagar Deshmukh'],
  },
  teamB: {
    name: 'Chennai Kings',
    short: 'CKG',
    color: '#f59e0b',
    batters: [
      'Ruturaj Gaikwad',
      'Devon Conway',
      'Shivam Dube',
      'Ajinkya Rahane',
      'MS Dhoni',
      'Moeen Ali',
      'Deepak Chahar',
      'Shardul Thakur',
      'Maheesh Theekshana',
      'Matheesha Pathirana',
      'Tushar Deshpande',
    ],
    bowlers: ['Deepak Chahar', 'Matheesha Pathirana', 'Maheesh Theekshana', 'Shardul Thakur', 'Moeen Ali'],
  },
};

function weightedPick(items) {
  const total = items.reduce((acc, item) => acc + item.weight, 0);
  let r = Math.random() * total;
  for (const item of items) {
    r -= item.weight;
    if (r <= 0) return item;
  }
  return items[items.length - 1];
}

function getTeamsForMatch(match) {
  if (match.id === 'ipl-final') {
    return { teamA: SECONDARY_MATCH.teamA, teamB: SECONDARY_MATCH.teamB };
  }
  return { teamA: DEMO_TEAMS.teamA, teamB: DEMO_TEAMS.teamB };
}

function instantFactualLine(ball) {
  if (ball.isWicket) {
    return `${ball.overLabel} WICKET! ${ball.batter} is out (${ball.wicketType}) off ${ball.bowler}.`;
  }
  if (ball.extraType === 'wide') return `${ball.overLabel} Wide by ${ball.bowler} (${ball.totalRuns} extra).`;
  if (ball.extraType === 'noball') return `${ball.overLabel} No-ball by ${ball.bowler}, ${ball.runsOffBat} off the bat (${ball.totalRuns} total).`;
  if (ball.extraType === 'bye' || ball.extraType === 'legbye') {
    return `${ball.overLabel} ${ball.totalRuns} ${ball.extraType} off ${ball.bowler}.`;
  }
  if (ball.totalRuns === 6) return `${ball.overLabel} SIX! ${ball.batter} sends ${ball.bowler} over the fence.`;
  if (ball.totalRuns === 4) return `${ball.overLabel} FOUR! ${ball.batter} pierces the gap off ${ball.bowler}.`;
  return `${ball.overLabel} ${ball.batter} vs ${ball.bowler} — ${ball.totalRuns} run${ball.totalRuns === 1 ? '' : 's'}.`;
}

function pickNextDeliveryState(match, allBalls) {
  const maxOvers = Number(match.oversLimit || 5);
  const scorecard = computeMatchScorecard(match, allBalls);
  const { teamA, teamB } = getTeamsForMatch(match);

  const innings = scorecard.currentInnings;
  const innStats = innings === 1 ? scorecard.innings1 : scorecard.innings2;
  const battingSquad = innings === 1 ? teamA : teamB;
  const bowlingSquad = innings === 1 ? teamB : teamA;

  const over = Math.floor(innStats.legalBalls / 6) + 1;
  const legalInThisOver = innStats.legalBalls % 6;
  const nextLegalSlot = legalInThisOver + 1;

  // Determine striker & non-striker cleanly
  const outSet = new Set(innStats.batters.filter((b) => b.out).map((b) => b.name));
  const available = battingSquad.batters.filter((name) => !outSet.has(name));

  let striker = available[0] || battingSquad.batters[0];
  let nonStriker = available[1] || available[0] || battingSquad.batters[1];

  const prevInnBalls = allBalls.filter((b) => Number(b.innings || 1) === innings);
  if (prevInnBalls.length > 0) {
    const prev = prevInnBalls[prevInnBalls.length - 1];
    let pStriker = prev.batter;
    let pNonStriker = prev.nonStriker || available.find((n) => n !== pStriker) || available[0];

    if (prev.isWicket) {
      const dismissed = prev.dismissedPlayer || prev.batter;
      const nextBatter = available.find((n) => n !== pStriker && n !== pNonStriker) || available[0];
      if (dismissed === pStriker) pStriker = nextBatter;
      else pNonStriker = nextBatter;
    }

    // Rotate strike on odd runs off bat
    const oddRuns = (Number(prev.runsOffBat || 0) % 2 === 1) || ((prev.extraType === 'bye' || prev.extraType === 'legbye') && Number(prev.extras || 0) % 2 === 1);
    if (oddRuns) {
      [pStriker, pNonStriker] = [pNonStriker, pStriker];
    }

    // Rotate strike at end of over
    if (legalInThisOver === 0 && prev.isLegal) {
      [pStriker, pNonStriker] = [pNonStriker, pStriker];
    }

    striker = outSet.has(pStriker) ? available[0] : pStriker;
    nonStriker = outSet.has(pNonStriker) || pNonStriker === striker
      ? (available.find((n) => n !== striker) || striker)
      : pNonStriker;
  }

  const bowler = bowlingSquad.bowlers[(over - 1) % bowlingSquad.bowlers.length];

  return {
    innings,
    over,
    nextLegalSlot,
    striker,
    nonStriker,
    bowler,
    maxOvers,
    scorecard,
  };
}

function generateRandomOutcome() {
  return weightedPick([
    { weight: 23, runsOffBat: 0, extras: 0, extraType: 'none', isWicket: false },
    { weight: 28, runsOffBat: 1, extras: 0, extraType: 'none', isWicket: false },
    { weight: 12, runsOffBat: 2, extras: 0, extraType: 'none', isWicket: false },
    { weight: 2, runsOffBat: 3, extras: 0, extraType: 'none', isWicket: false },
    { weight: 13, runsOffBat: 4, extras: 0, extraType: 'none', isWicket: false },
    { weight: 7, runsOffBat: 6, extras: 0, extraType: 'none', isWicket: false },
    {
      weight: 6,
      runsOffBat: 0,
      extras: 0,
      extraType: 'none',
      isWicket: true,
      wicketType: weightedPick([
        { weight: 45, value: 'caught' },
        { weight: 25, value: 'bowled' },
        { weight: 15, value: 'lbw' },
        { weight: 10, value: 'run out' },
        { weight: 5, value: 'stumped' },
      ]).value,
    },
    { weight: 4, runsOffBat: 0, extras: 1, extraType: 'wide', isWicket: false },
    { weight: 2, runsOffBat: 0, extras: 1, extraType: 'noball', isWicket: false },
    { weight: 1, runsOffBat: 1, extras: 1, extraType: 'noball', isWicket: false },
    { weight: 1, runsOffBat: 4, extras: 1, extraType: 'noball', isWicket: false },
    { weight: 1, runsOffBat: 0, extras: 1, extraType: 'legbye', isWicket: false },
  ]);
}

export function createSimulator({ store, pubsub, intervalMs = 2500, enabled = true, overs = 5 }) {
  let timer = null;
  let running = false;
  let loopCooldown = false;

  function seedMatches() {
    store.upsertMatch({
      id: 'demo',
      title: 'India vs Australia · Live T5',
      format: `T${overs} Demo`,
      venue: 'M. Chinnaswamy Stadium, Bengaluru',
      oversLimit: overs,
      toss: 'India won the toss and opted to bat',
      teamA: { name: DEMO_TEAMS.teamA.name, short: DEMO_TEAMS.teamA.short, color: DEMO_TEAMS.teamA.color },
      teamB: { name: DEMO_TEAMS.teamB.name, short: DEMO_TEAMS.teamB.short, color: DEMO_TEAMS.teamB.color },
      status: 'live',
      edition: 1,
    });

    store.upsertMatch({
      id: SECONDARY_MATCH.id,
      title: SECONDARY_MATCH.title,
      format: `T${overs} Showcase`,
      venue: SECONDARY_MATCH.venue,
      oversLimit: overs,
      toss: SECONDARY_MATCH.toss,
      teamA: { name: SECONDARY_MATCH.teamA.name, short: SECONDARY_MATCH.teamA.short, color: SECONDARY_MATCH.teamA.color },
      teamB: { name: SECONDARY_MATCH.teamB.name, short: SECONDARY_MATCH.teamB.short, color: SECONDARY_MATCH.teamB.color },
      status: 'live',
      edition: 1,
    });
  }

  async function scoreOverIfComplete(matchId, innings, over, allBalls, forceScore = false) {
    const summary = getOverRunsSummary(allBalls, innings, over);
    if (!summary.isComplete && !forceScore) return null;

    const pending = store.getUnscoredPredictionsForOver(matchId, innings, over);
    if (!pending.length) return null;

    const scoredResults = [];
    for (const pred of pending) {
      const points = scorePrediction(pred.bucket, summary.bucket);
      const updated = store.scorePredictionRow(pred.id, {
        actualRuns: summary.runs,
        actualBucket: summary.bucket,
        points,
      });
      scoredResults.push(updated);
    }

    const leaderboard = store.getLeaderboard(matchId);
    await pubsub.publish(matchId, {
      type: 'prediction_update',
      matchId,
      innings,
      over,
      actualRuns: summary.runs,
      actualBucket: summary.bucket,
      scoredCount: scoredResults.length,
      leaderboard,
    });

    return { summary, scoredResults, leaderboard };
  }

  async function maybeGenerateInningsSummary(match, allBalls, inningsNum) {
    const existing = store.getInningsSummary(match.id, inningsNum);
    if (existing) return existing;

    const generated = await generateInningsSummary(match, allBalls, inningsNum);
    const saved = store.saveInningsSummary({
      matchId: match.id,
      innings: inningsNum,
      summary: generated.summary,
      highlights: generated.highlights,
      source: generated.source,
    });

    await pubsub.publish(match.id, {
      type: 'innings_summary',
      matchId: match.id,
      inningsSummary: saved,
    });

    return saved;
  }

  async function stepBall(matchId = 'demo', customOutcome = null) {
    const match = store.getMatch(matchId);
    if (!match) return null;

    let allBalls = store.getAllBalls(matchId);
    const currentScorecard = computeMatchScorecard(match, allBalls);

    // Loop forever: if match already completed, reset cleanly and start edition + 1
    if (currentScorecard.status === 'completed') {
      const resetMatch = store.resetMatchData(matchId, { bumpEdition: true });
      await pubsub.publish(matchId, {
        type: 'match_reset',
        matchId,
        edition: resetMatch.edition,
        message: 'New match edition kicked off!',
      });
      allBalls = [];
    }

    const state = pickNextDeliveryState(match, allBalls);
    const outcome = customOutcome ? {
      runsOffBat: Number(customOutcome.runsOffBat ?? customOutcome.runs ?? 0),
      extras: Number(customOutcome.extras ?? 0),
      extraType: customOutcome.extraType || 'none',
      isWicket: Boolean(customOutcome.isWicket),
      wicketType: customOutcome.wicketType || (customOutcome.isWicket ? 'caught' : null),
    } : generateRandomOutcome();

    const isLegal = isLegalDelivery({ extraType: outcome.extraType });
    const totalRuns = Number(outcome.runsOffBat || 0) + Number(outcome.extras || 0);
    const suffix =
      outcome.extraType === 'wide' ? 'wd' : outcome.extraType === 'noball' ? 'nb' : '';
    const overLabel = `${state.over - 1}.${state.nextLegalSlot}${suffix}`;

    let eventTag = null;
    if (outcome.isWicket) eventTag = 'WICKET';
    else if (outcome.runsOffBat === 6) eventTag = 'SIX';
    else if (outcome.runsOffBat === 4) eventTag = 'FOUR';
    else if (outcome.extraType === 'wide') eventTag = 'WIDE';
    else if (outcome.extraType === 'noball') eventTag = 'NO BALL';

    const draftBall = {
      matchId,
      innings: state.innings,
      over: state.over,
      ballInOver: state.nextLegalSlot,
      overLabel,
      batter: state.striker,
      nonStriker: state.nonStriker,
      bowler: state.bowler,
      runsOffBat: Number(outcome.runsOffBat || 0),
      extras: Number(outcome.extras || 0),
      extraType: outcome.extraType || 'none',
      totalRuns,
      isLegal,
      isWicket: Boolean(outcome.isWicket),
      wicketType: outcome.isWicket ? (outcome.wicketType || 'caught') : null,
      dismissedPlayer: outcome.isWicket ? state.striker : null,
      eventTag,
    };

    // Fast factual line so the ball is NEVER blocked by AI latency (M6a)
    draftBall.commentary = instantFactualLine(draftBall);
    draftBall.commentarySource = 'instant';

    const savedBall = store.appendBall(draftBall);
    const updatedBalls = [...allBalls, savedBall];
    const scorecard = computeMatchScorecard(match, updatedBalls);

    if (scorecard.status !== match.status) {
      store.updateMatchMeta(matchId, { status: scorecard.status });
    }

    // Immediate fan-out over WebSocket / Redis pub/sub (< 10ms)
    await pubsub.publish(matchId, {
      type: 'ball',
      ...savedBall,
      seq: savedBall.seq,
      scorecard,
    });

    // Dedicated wicket notification event (Bonus push notification trigger)
    if (savedBall.isWicket) {
      await pubsub.publish(matchId, {
        type: 'wicket',
        matchId,
        seq: savedBall.seq,
        title: `WICKET! ${savedBall.dismissedPlayer} out`,
        body: `${savedBall.dismissedPlayer} dismissed (${savedBall.wicketType}) by ${savedBall.bowler} — ${scorecard.battingTeam.short} ${scorecard.runs}/${scorecard.wickets} (${scorecard.overs})`,
        scorecard: {
          runs: scorecard.runs,
          wickets: scorecard.wickets,
          overs: scorecard.overs,
          team: scorecard.battingTeam.short,
        },
      });
    }

    // Score predictions if the over (or innings) completed
    const innStatsAfter = state.innings === 1 ? scorecard.innings1 : scorecard.innings2;
    const isOverEnd = isLegal && state.nextLegalSlot === 6;
    if (isOverEnd || innStatsAfter.isComplete) {
      await scoreOverIfComplete(matchId, state.innings, state.over, updatedBalls, innStatsAfter.isComplete);
    }

    // Async non-blocking AI commentary enrichment (M6a)
    setImmediate(async () => {
      try {
        const ai = await generateBallCommentary(savedBall);
        if (ai?.commentary) {
          store.updateBallCommentary(matchId, savedBall.seq, ai.commentary, ai.source);
          await pubsub.publish(matchId, {
            type: 'commentary',
            matchId,
            seq: savedBall.seq,
            commentary: ai.commentary,
            commentarySource: ai.source,
          });
        }
      } catch {
        // Never disrupt live feed
      }
    });

    // G2: Async AI innings summary with 3 highlights when innings finishes
    if (innStatsAfter.isComplete) {
      setImmediate(async () => {
        try {
          await maybeGenerateInningsSummary(match, updatedBalls, state.innings);
        } catch {
          // Never disrupt live feed
        }
      });
    }

    return { ball: savedBall, scorecard, match: store.getMatch(matchId) };
  }

  async function tick() {
    if (!running || loopCooldown) return;
    try {
      const match = store.getMatch('demo');
      if (!match) return;
      const allBalls = store.getAllBalls('demo');
      const sc = computeMatchScorecard(match, allBalls);

      if (sc.status === 'completed') {
        loopCooldown = true;
        setTimeout(async () => {
          try {
            const resetMatch = store.resetMatchData('demo', { bumpEdition: true });
            await pubsub.publish('demo', {
              type: 'match_reset',
              matchId: 'demo',
              edition: resetMatch.edition,
              message: 'Match finished — starting next live edition!',
            });
          } finally {
            loopCooldown = false;
          }
        }, Math.min(4000, intervalMs * 2));
        return;
      }

      await stepBall('demo');
    } catch (err) {
      console.error('[simulator] tick error:', err.message);
    }
  }

  function start() {
    if (running) return false;
    running = true;
    timer = setInterval(tick, intervalMs);
    timer.unref?.();
    console.log(`[simulator] running for match "demo" every ${intervalMs}ms`);
    return true;
  }

  function stop() {
    if (!running) return false;
    running = false;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    console.log('[simulator] stopped');
    return true;
  }

  async function reset(matchId = 'demo') {
    const updated = store.resetMatchData(matchId, { bumpEdition: true });
    if (!updated) return null;
    await pubsub.publish(matchId, {
      type: 'match_reset',
      matchId,
      edition: updated.edition,
      message: 'Match reset by admin',
    });
    return updated;
  }

  seedMatches();

  // Ensure demo match has a few initial balls on very first boot so new visitors see immediate live stats
  if (store.getAllBalls('demo').length === 0 && enabled) {
    // Seed 2 quick deliveries asynchronously right after startup starts
    setTimeout(async () => {
      if (store.getAllBalls('demo').length === 0) {
        await stepBall('demo');
      }
    }, 300).unref?.();
  }

  return {
    isRunning: () => running,
    intervalMs,
    start,
    stop,
    stepBall,
    reset,
    seedMatches,
  };
}
