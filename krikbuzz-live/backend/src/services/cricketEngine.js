export const PREDICTION_BUCKETS = ['0-5', '6-10', '11+'];

const NON_LEGAL_EXTRAS = new Set(['wide', 'noball']);
const NON_BOWLER_WICKETS = new Set(['run out', 'retired out', 'retired hurt', 'obstructing the field', 'timed out']);

export function isLegalDelivery(ball) {
  const extraType = (ball.extraType || 'none').toLowerCase();
  if (typeof ball.isLegal === 'boolean') return ball.isLegal;
  return !NON_LEGAL_EXTRAS.has(extraType);
}

export function formatOvers(legalBalls) {
  const whole = Math.floor(Math.max(0, legalBalls) / 6);
  const rem = Math.max(0, legalBalls) % 6;
  return `${whole}.${rem}`;
}

export function calculateRunRate(runs, legalBalls) {
  if (!legalBalls || legalBalls <= 0) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

export function getBallTotalRuns(ball) {
  if (typeof ball.totalRuns === 'number' && !Number.isNaN(ball.totalRuns)) {
    return ball.totalRuns;
  }
  return (Number(ball.runsOffBat ?? ball.runs ?? 0)) + Number(ball.extras || 0);
}

export function getBucketForRuns(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function isValidBucket(bucket) {
  return PREDICTION_BUCKETS.includes(bucket);
}

export function scorePrediction(predictedBucket, actualBucket) {
  const pIdx = PREDICTION_BUCKETS.indexOf(predictedBucket);
  const aIdx = PREDICTION_BUCKETS.indexOf(actualBucket);
  if (pIdx === -1 || aIdx === -1) return 0;
  const dist = Math.abs(pIdx - aIdx);
  if (dist === 0) return 10;
  if (dist === 1) return 3;
  return 0;
}

export function formatBallLabel(ball) {
  if (ball.isWicket) return 'W';
  const extraType = (ball.extraType || 'none').toLowerCase();
  const total = getBallTotalRuns(ball);
  if (extraType === 'wide') return total > 1 ? `${total}Wd` : 'Wd';
  if (extraType === 'noball') return total > 1 ? `${total}Nb` : 'Nb';
  if (extraType === 'bye') return `${total}B`;
  if (extraType === 'legbye') return `${total}Lb`;
  return String(ball.runsOffBat ?? total);
}

export function computeInningsStats(balls, maxOvers = 20, battingTeam = '', bowlingTeam = '') {
  const sorted = [...balls].sort((a, b) => a.seq - b.seq);

  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let fours = 0;
  let sixes = 0;
  let dotBalls = 0;
  const extras = { wides: 0, noBalls: 0, byes: 0, legByes: 0, total: 0 };

  const battersMap = new Map();
  const bowlersMap = new Map();
  const oversMap = new Map();
  const fallOfWickets = [];

  let currentPartnership = { runs: 0, balls: 0, batters: new Set() };
  const partnerships = [];

  const ensureBatter = (name) => {
    if (!name) return null;
    if (!battersMap.has(name)) {
      battersMap.set(name, {
        name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        out: false,
        dismissal: 'not out',
      });
    }
    return battersMap.get(name);
  };

  const ensureBowler = (name) => {
    if (!name) return null;
    if (!bowlersMap.has(name)) {
      bowlersMap.set(name, {
        name,
        legalBalls: 0,
        overs: '0.0',
        runsConceded: 0,
        wickets: 0,
        wides: 0,
        noBalls: 0,
        dots: 0,
        economy: 0,
      });
    }
    return bowlersMap.get(name);
  };

  let lastBatter = null;
  let lastNonStriker = null;
  let lastBowler = null;

  for (const ball of sorted) {
    const extraType = (ball.extraType || 'none').toLowerCase();
    const legal = isLegalDelivery(ball);
    const runsOffBat = Number(ball.runsOffBat ?? (extraType === 'none' ? ball.runs ?? 0 : 0));
    const extraRuns = Number(ball.extras || 0);
    const totalRuns = getBallTotalRuns(ball);
    const overNum = Number(ball.over) || (Math.floor(legalBalls / 6) + 1);

    runs += totalRuns;
    if (legal) legalBalls += 1;

    if (extraType === 'wide') extras.wides += extraRuns || totalRuns;
    else if (extraType === 'noball') extras.noBalls += extraRuns || 1;
    else if (extraType === 'bye') extras.byes += extraRuns || totalRuns;
    else if (extraType === 'legbye') extras.legByes += extraRuns || totalRuns;
    extras.total = extras.wides + extras.noBalls + extras.byes + extras.legByes;

    if (runsOffBat === 4) fours += 1;
    if (runsOffBat === 6) sixes += 1;
    if (legal && totalRuns === 0 && !ball.isWicket) dotBalls += 1;

    const batter = ensureBatter(ball.batter);
    const bowler = ensureBowler(ball.bowler);
    lastBatter = ball.batter || lastBatter;
    lastNonStriker = ball.nonStriker || lastNonStriker;
    lastBowler = ball.bowler || lastBowler;

    if (batter) {
      batter.runs += runsOffBat;
      if (extraType !== 'wide') batter.balls += 1;
      if (runsOffBat === 4) batter.fours += 1;
      if (runsOffBat === 6) batter.sixes += 1;
    }

    if (bowler) {
      if (legal) bowler.legalBalls += 1;
      if (extraType === 'wide') {
        bowler.wides += 1;
        bowler.runsConceded += totalRuns;
      } else if (extraType === 'noball') {
        bowler.noBalls += 1;
        bowler.runsConceded += runsOffBat + extraRuns;
      } else if (extraType === 'bye' || extraType === 'legbye') {
        // Byes and leg-byes are NOT conceded by the bowler
      } else {
        bowler.runsConceded += totalRuns;
        if (legal && totalRuns === 0) bowler.dots += 1;
      }
      if (ball.isWicket && !NON_BOWLER_WICKETS.has((ball.wicketType || '').toLowerCase())) {
        bowler.wickets += 1;
      }
    }

    currentPartnership.runs += totalRuns;
    if (legal) currentPartnership.balls += 1;
    if (ball.batter) currentPartnership.batters.add(ball.batter);
    if (ball.nonStriker) currentPartnership.batters.add(ball.nonStriker);

    if (!oversMap.has(overNum)) {
      oversMap.set(overNum, {
        over: overNum,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        bowler: ball.bowler || '',
        balls: [],
        completed: false,
      });
    }
    const ov = oversMap.get(overNum);
    ov.runs += totalRuns;
    if (legal) ov.legalBalls += 1;
    if (ball.isWicket) ov.wickets += 1;
    if (ov.legalBalls >= 6) ov.completed = true;
    ov.balls.push(formatBallLabel(ball));

    if (ball.isWicket) {
      wickets += 1;
      const dismissedName = ball.dismissedPlayer || ball.batter;
      const dismissedBatter = ensureBatter(dismissedName);
      const wType = ball.wicketType || 'caught';
      if (dismissedBatter) {
        dismissedBatter.out = true;
        dismissedBatter.dismissal =
          wType === 'bowled'
            ? `b ${ball.bowler}`
            : wType === 'lbw'
              ? `lbw b ${ball.bowler}`
              : wType === 'run out'
                ? 'run out'
                : wType === 'stumped'
                  ? `st b ${ball.bowler}`
                  : `c&b / c b ${ball.bowler}`;
      }
      fallOfWickets.push({
        wicket: wickets,
        runs,
        over: formatOvers(legalBalls),
        batter: dismissedName,
        bowler: ball.bowler,
        wicketType: wType,
        seq: ball.seq,
      });
      partnerships.push({
        wicket: wickets,
        runs: currentPartnership.runs,
        balls: currentPartnership.balls,
        batters: [...currentPartnership.batters],
      });
      currentPartnership = { runs: 0, balls: 0, batters: new Set() };
    }
  }

  const batters = [...battersMap.values()].map((b) => ({
    ...b,
    strikeRate: b.balls > 0 ? Number(((b.runs * 100) / b.balls).toFixed(2)) : 0,
  }));

  const bowlers = [...bowlersMap.values()].map((bw) => ({
    ...bw,
    overs: formatOvers(bw.legalBalls),
    economy: bw.legalBalls > 0 ? Number(((bw.runsConceded * 6) / bw.legalBalls).toFixed(2)) : 0,
  }));

  const overs = [...oversMap.values()]
    .sort((a, b) => a.over - b.over)
    .map((ov) => ({
      ...ov,
      bucket: getBucketForRuns(ov.runs),
    }));

  const completedOversCount = overs.filter((o) => o.completed).length;
  const maxLegalBalls = maxOvers * 6;
  const isAllOut = wickets >= 10;
  const isOversComplete = legalBalls >= maxLegalBalls;

  const activeBatters = batters.filter((b) => !b.out).slice(-2);
  const currentOverNum = legalBalls >= maxLegalBalls ? maxOvers : Math.floor(legalBalls / 6) + 1;

  return {
    battingTeam,
    bowlingTeam,
    runs,
    wickets,
    legalBalls,
    totalDeliveries: sorted.length,
    overs: formatOvers(legalBalls),
    maxOvers,
    runRate: calculateRunRate(runs, legalBalls),
    fours,
    sixes,
    dotBalls,
    extras,
    batters,
    bowlers,
    oversBreakdown: overs,
    completedOversCount,
    currentOver: currentOverNum,
    fallOfWickets,
    partnerships,
    currentPartnership: {
      runs: currentPartnership.runs,
      balls: currentPartnership.balls,
      batters: [...currentPartnership.batters],
    },
    activeBatters,
    lastStriker: lastBatter,
    lastNonStriker,
    lastBowler,
    recentBalls: sorted.slice(-12).map((b) => ({
      seq: b.seq,
      over: b.over,
      ballInOver: b.ballInOver,
      overLabel: b.overLabel,
      label: formatBallLabel(b),
      totalRuns: getBallTotalRuns(b),
      isWicket: Boolean(b.isWicket),
      isLegal: isLegalDelivery(b),
      extraType: b.extraType || 'none',
    })),
    isComplete: isAllOut || isOversComplete,
    isAllOut,
    isOversComplete,
  };
}

export function computeMatchScorecard(match, allBalls) {
  const maxOvers = Number(match.oversLimit || 5);
  const teamA = match.teamA || { name: 'India', short: 'IND', color: '#2563eb' };
  const teamB = match.teamB || { name: 'Australia', short: 'AUS', color: '#f59e0b' };

  const inn1Balls = allBalls.filter((b) => Number(b.innings || 1) === 1).sort((a, b) => a.seq - b.seq);
  const inn2Balls = allBalls.filter((b) => Number(b.innings || 1) === 2).sort((a, b) => a.seq - b.seq);

  const innings1 = computeInningsStats(inn1Balls, maxOvers, teamA.name, teamB.name);
  const innings2 = computeInningsStats(inn2Balls, maxOvers, teamB.name, teamA.name);

  const target = inn1Balls.length > 0 && innings1.isComplete ? innings1.runs + 1 : null;
  const inn2Chased = target !== null && innings2.runs >= target;
  if (inn2Chased) {
    innings2.isComplete = true;
  }

  let currentInnings = 1;
  if (inn2Balls.length > 0 || (innings1.isComplete && !inn2Chased)) {
    currentInnings = 2;
  }

  const active = currentInnings === 1 ? innings1 : innings2;
  const maxLegalBalls = maxOvers * 6;
  const ballsRemaining = Math.max(0, maxLegalBalls - active.legalBalls);
  const runsNeeded = currentInnings === 2 && target !== null ? Math.max(0, target - innings2.runs) : null;
  const requiredRunRate =
    currentInnings === 2 && runsNeeded !== null && ballsRemaining > 0
      ? Number(((runsNeeded * 6) / ballsRemaining).toFixed(2))
      : runsNeeded === 0
        ? 0
        : null;

  let result = null;
  let status = match.status || 'live';
  if (innings1.isComplete && innings2.isComplete) {
    status = 'completed';
    if (innings2.runs >= innings1.runs + 1) {
      result = `${teamB.name} won by ${10 - innings2.wickets} wicket${10 - innings2.wickets === 1 ? '' : 's'}`;
    } else if (innings1.runs > innings2.runs) {
      const margin = innings1.runs - innings2.runs;
      result = `${teamA.name} won by ${margin} run${margin === 1 ? '' : 's'}`;
    } else {
      result = 'Match tied';
    }
  }

  // Determine next open over for predictions
  const startedOversInCurrent = new Set(
    (currentInnings === 1 ? inn1Balls : inn2Balls).map((b) => Number(b.over))
  );
  let nextOpenOver = null;
  if (status !== 'completed') {
    for (let ov = 1; ov <= maxOvers; ov += 1) {
      if (!startedOversInCurrent.has(ov)) {
        nextOpenOver = ov;
        break;
      }
    }
  }

  const lastBall = allBalls.length > 0 ? allBalls[allBalls.length - 1] : null;

  // Combined leaders
  const allBatters = [...innings1.batters, ...innings2.batters];
  const allBowlers = [...innings1.bowlers, ...innings2.bowlers];
  const topScorer = allBatters.length
    ? [...allBatters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0]
    : null;
  const topWicketTaker = allBowlers.length
    ? [...allBowlers].sort((a, b) => b.wickets - a.wickets || a.economy - b.economy)[0]
    : null;

  return {
    matchId: match.id,
    status,
    result,
    currentInnings,
    oversLimit: maxOvers,
    runs: active.runs,
    wickets: active.wickets,
    legalBalls: active.legalBalls,
    overs: active.overs,
    runRate: active.runRate,
    target,
    runsNeeded,
    ballsRemaining,
    requiredRunRate,
    battingTeam: currentInnings === 1 ? teamA : teamB,
    bowlingTeam: currentInnings === 1 ? teamB : teamA,
    innings1,
    innings2,
    nextOpenOver,
    lastSeq: lastBall ? lastBall.seq : 0,
    lastBall: lastBall
      ? {
          seq: lastBall.seq,
          innings: lastBall.innings,
          over: lastBall.over,
          ballInOver: lastBall.ballInOver,
          overLabel: lastBall.overLabel,
          label: formatBallLabel(lastBall),
          totalRuns: getBallTotalRuns(lastBall),
          isWicket: Boolean(lastBall.isWicket),
          batter: lastBall.batter,
          bowler: lastBall.bowler,
          commentary: lastBall.commentary || '',
        }
      : null,
    topScorer,
    topWicketTaker,
  };
}

export function isOverLocked(balls, innings, over, maxOvers) {
  const innNum = Number(innings);
  const ovNum = Number(over);
  if (!Number.isInteger(ovNum) || ovNum < 1 || ovNum > maxOvers) {
    return { locked: true, reason: `Over must be between 1 and ${maxOvers}` };
  }

  // If innings 1 is already complete and user tries to predict innings 1
  const inn1Balls = balls.filter((b) => Number(b.innings || 1) === 1);
  const inn2Balls = balls.filter((b) => Number(b.innings || 1) === 2);

  if (innNum === 1 && inn2Balls.length > 0) {
    return { locked: true, reason: 'Innings 1 has already finished' };
  }
  if (innNum === 1) {
    const s1 = computeInningsStats(inn1Balls, maxOvers);
    if (s1.isComplete) return { locked: true, reason: 'Innings 1 has already finished' };
  }
  if (innNum === 2) {
    const s2 = computeInningsStats(inn2Balls, maxOvers);
    const s1 = computeInningsStats(inn1Balls, maxOvers);
    if (s2.isComplete || (s1.isComplete && s2.runs >= s1.runs + 1)) {
      return { locked: true, reason: 'Innings 2 has already finished' };
    }
  }

  const started = balls.some((b) => Number(b.innings || 1) === innNum && Number(b.over) === ovNum);
  if (started) {
    return { locked: true, reason: `Over ${ovNum} of innings ${innNum} has already started; predictions are locked` };
  }

  return { locked: false };
}

export function getOverRunsSummary(balls, innings, over) {
  const overBalls = balls.filter(
    (b) => Number(b.innings || 1) === Number(innings) && Number(b.over) === Number(over)
  );
  const runs = overBalls.reduce((sum, b) => sum + getBallTotalRuns(b), 0);
  const legalBalls = overBalls.filter(isLegalDelivery).length;
  const wickets = overBalls.filter((b) => b.isWicket).length;
  return {
    innings: Number(innings),
    over: Number(over),
    runs,
    legalBalls,
    wickets,
    bucket: getBucketForRuns(runs),
    isComplete: legalBalls >= 6,
  };
}
