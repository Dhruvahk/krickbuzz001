import { config, getActiveLlmProvider } from '../config.js';
import { computeMatchScorecard, getBallTotalRuns } from './cricketEngine.js';

// Fast deterministic moderation rules (always run BEFORE storing/broadcasting)
const ABUSE_PATTERNS = [
  { label: 'profanity', regex: /\b(f+u+c+k\w*|s+h+i+t\w*|b+i+t+c+h\w*|a+s+s+h+o+l+e\w*|bastard\w*|motherf\w*|dickhead|prick|cunt|wanker|slut|whore|chutiya|madarchod|bhenchod|bc\s+mc|harami|kamina|gandu)\b/i },
  { label: 'hate-speech', regex: /\b(nigger\w*|faggot\w*|kike|chink|paki|terrorist scum|go back to your country|kill all)\b/i },
  { label: 'harassment-threat', regex: /\b(i will kill you|gonna kill you|hope you die|kill yourself|kys|beat you up|break your legs|die you|murder you|bomb the stadium)\b/i },
  { label: 'scam-spam', regex: /(free crypto|guaranteed fix|match fixing tip|telegram\.me\/\w+|whatsapp\s*\+?\d{8,}|click here to win \$)/i },
];

const UNANSWERABLE_TOPIC_PATTERNS = [
  { topic: 'weather or pitch conditions', regex: /\b(weather|rain|temperature|forecast|humidity|wind|dew|pitch report|clouds?)\b/i },
  { topic: 'future predictions or outcomes', regex: /\b(who will win|will .* win|predict the winner|odds|betting|guarantee|next match|tomorrow|who is going to score)\b/i },
  { topic: 'external career/bio/trivia stats', regex: /\b(career|odi rank|test debut|net worth|salary|ipl price|auction|wife|girlfriend|age|height|jersey number|born|hometown|birthday|world cup 20\d\d|all[- ]time)\b/i },
  { topic: 'stadium/crowd/unrelated info', regex: /\b(ticket price|crowd|attendance|commentator name|tv channel|umpire name|president|prime minister|capital of|recipe|code|stock price|bitcoin|movie)\b/i },
];

async function callLlm(systemPrompt, userPrompt, { timeoutMs = 4500, maxTokens = 220, temperature = 0.2 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    if (config.llm.geminiApiKey) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${config.llm.geminiModel}:generateContent?key=${config.llm.geminiApiKey}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { temperature, maxOutputTokens: maxTokens },
        }),
      });
      if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (text) return { text, provider: `gemini:${config.llm.geminiModel}` };
    }

    const openAiCompatible = config.llm.groqApiKey
      ? { url: 'https://api.groq.com/openai/v1/chat/completions', key: config.llm.groqApiKey, model: config.llm.groqModel, label: 'groq' }
      : config.llm.openrouterApiKey
        ? { url: 'https://openrouter.ai/api/v1/chat/completions', key: config.llm.openrouterApiKey, model: config.llm.openrouterModel, label: 'openrouter' }
        : config.llm.openaiApiKey
          ? { url: 'https://api.openai.com/v1/chat/completions', key: config.llm.openaiApiKey, model: config.llm.openaiModel, label: 'openai' }
          : null;

    if (openAiCompatible) {
      const res = await fetch(openAiCompatible.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${openAiCompatible.key}`,
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: openAiCompatible.model,
          temperature,
          max_tokens: maxTokens,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      });
      if (!res.ok) throw new Error(`${openAiCompatible.label} HTTP ${res.status}`);
      const data = await res.json();
      const text = data?.choices?.[0]?.message?.content?.trim();
      if (text) return { text, provider: `${openAiCompatible.label}:${openAiCompatible.model}` };
    }

    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// 1. Chat Moderation (M5) — deterministic guardrails + optional LLM check
// ---------------------------------------------------------------------------
export async function moderateMessage(text) {
  const cleaned = String(text || '').trim();
  if (!cleaned) {
    return { allowed: false, reason: 'Message cannot be empty', category: 'empty', source: 'rule' };
  }

  // Normalize simple obfuscation (e.g. f*ck, sh1t, spaced letters)
  const normalized = cleaned
    .replace(/\*/g, 'u')
    .replace(/[@4]/g, 'a')
    .replace(/[1!]/g, 'i')
    .replace(/3/g, 'e')
    .replace(/0/g, 'o')
    .replace(/\$/g, 's');

  for (const rule of ABUSE_PATTERNS) {
    if (rule.regex.test(cleaned) || rule.regex.test(normalized)) {
      return {
        allowed: false,
        reason: `Flagged for ${rule.label.replace('-', ' ')}. Keep the chat respectful!`,
        category: rule.label,
        source: 'moderation-guard',
      };
    }
  }

  // Check aggressive shouting/spam repetition
  if (/(.)\1{9,}/.test(cleaned)) {
    return {
      allowed: false,
      reason: 'Message looks like repetitive spam.',
      category: 'spam',
      source: 'moderation-guard',
    };
  }

  // Optional LLM moderation layer when an API key is configured
  const llm = await callLlm(
    'You are a strict live cricket fan-chat moderator. Respond with ONLY valid JSON: {"allowed":true} or {"allowed":false,"reason":"short reason","category":"abuse|hate|harassment|spam"}. Allow friendly banter, team cheers, emojis, and cricket slang (like "what a smash", "destroy the bowling", "crushed that six"). Block real abuse, slurs, insults targeting people, threats, hate speech, and spam.',
    `Message: ${JSON.stringify(cleaned)}`,
    { timeoutMs: 2500, maxTokens: 60, temperature: 0 }
  );

  if (llm?.text) {
    try {
      const jsonMatch = llm.text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]);
        if (parsed.allowed === false) {
          return {
            allowed: false,
            reason: parsed.reason || 'Blocked by AI moderation.',
            category: parsed.category || 'abuse',
            source: llm.provider,
          };
        }
        return { allowed: true, source: llm.provider };
      }
    } catch {
      // Fall through to allowed if LLM output wasn't valid JSON
    }
  }

  return { allowed: true, source: 'moderation-guard' };
}

// ---------------------------------------------------------------------------
// 2. Non-blocking Ball Commentary (M6a) — strictly grounded in ball data only
// ---------------------------------------------------------------------------
function buildDeterministicCommentary(ball) {
  const runs = getBallTotalRuns(ball);
  const bat = ball.batter;
  const bowl = ball.bowler;
  const ov = ball.overLabel;
  const extraType = (ball.extraType || 'none').toLowerCase();

  if (ball.isWicket) {
    const wt = ball.wicketType || 'caught';
    const templates = {
      bowled: `${ov} OUT! ${bowl} castles ${bat} (bowled) — no runs added.`,
      lbw: `${ov} OUT! ${bowl} traps ${bat} LBW — big breakthrough!`,
      caught: `${ov} WICKET! ${bat} is caught off ${bowl} — huge moment in over ${ball.over}.`,
      'run out': `${ov} RUN OUT! ${ball.dismissedPlayer || bat} falls short of the crease!`,
      stumped: `${ov} STUMPED! ${bat} steps out to ${bowl} and pays the price.`,
    };
    return templates[wt] || `${ov} WICKET! ${bat} dismissed off ${bowl} (${wt}).`;
  }

  if (extraType === 'wide') {
    return `${ov} Wide ball from ${bowl} — ${runs} extra run${runs === 1 ? '' : 's'} to the total.`;
  }
  if (extraType === 'noball') {
    const offBat = Number(ball.runsOffBat || 0);
    return offBat > 0
      ? `${ov} No-ball by ${bowl} and ${bat} adds ${offBat} off the bat (${runs} total).`
      : `${ov} No-ball called against ${bowl} — ${runs} extra run and a free hit coming.`;
  }
  if (extraType === 'bye' || extraType === 'legbye') {
    return `${ov} ${runs} ${extraType === 'bye' ? 'bye' : 'leg-bye'}${runs === 1 ? '' : 's'} off ${bowl} to ${bat}.`;
  }

  if (runs === 6) {
    return `${ov} SIX! ${bat} launches ${bowl} cleanly over the rope for 6!`;
  }
  if (runs === 4) {
    return `${ov} FOUR! ${bat} finds the boundary off ${bowl} for 4 runs.`;
  }
  if (runs === 0) {
    return `${ov} Dot ball — tidy delivery from ${bowl} to ${bat}, no run.`;
  }
  if (runs === 1) {
    return `${ov} Single — ${bat} nudges ${bowl} for 1 run to keep the strike moving.`;
  }
  if (runs === 2) {
    return `${ov} Two runs — ${bat} works ${bowl} into the gap and comes back for 2.`;
  }
  return `${ov} ${runs} runs — ${bat} collects ${runs} off ${bowl}.`;
}

export async function generateBallCommentary(ball) {
  const facts = {
    overLabel: ball.overLabel,
    innings: ball.innings,
    over: ball.over,
    batter: ball.batter,
    bowler: ball.bowler,
    runsOffBat: ball.runsOffBat,
    extras: ball.extras,
    extraType: ball.extraType,
    totalRuns: getBallTotalRuns(ball),
    isWicket: ball.isWicket,
    wicketType: ball.wicketType || null,
    dismissedPlayer: ball.dismissedPlayer || null,
  };

  const fallback = buildDeterministicCommentary(ball);

  const llm = await callLlm(
    'You are a crisp cricket commentator. Write EXACTLY ONE lively commentary sentence (max 22 words) using ONLY the facts in the JSON. Do NOT mention any player, shot type, stadium, crowd, speed, or stat that is not implied by the JSON. Never invent numbers.',
    `Ball JSON: ${JSON.stringify(facts)}`,
    { timeoutMs: 3500, maxTokens: 55, temperature: 0.45 }
  );

  if (llm?.text) {
    const oneLine = llm.text.replace(/\s+/g, ' ').replace(/^["']|["']$/g, '').trim();
    if (oneLine.length > 8 && oneLine.length <= 240 && !hasInventedNumbers(oneLine, facts)) {
      return { commentary: oneLine, source: llm.provider };
    }
  }

  return { commentary: fallback, source: 'grounded-local' };
}

// ---------------------------------------------------------------------------
// 3. Anti-hallucination helper: verify every number emitted by an LLM
// ---------------------------------------------------------------------------
function collectAllowedNumbers(value, set = new Set()) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    set.add(String(value));
    set.add(String(Math.round(value)));
    if (!Number.isInteger(value)) {
      set.add(value.toFixed(1));
      set.add(value.toFixed(2));
    }
  } else if (typeof value === 'string') {
    const matches = value.match(/\d+(?:\.\d+)?/g) || [];
    for (const m of matches) set.add(m);
  } else if (Array.isArray(value)) {
    for (const item of value) collectAllowedNumbers(item, set);
  } else if (value && typeof value === 'object') {
    for (const v of Object.values(value)) collectAllowedNumbers(v, set);
  }
  return set;
}

export function hasInventedNumbers(text, factsObject) {
  const allowed = collectAllowedNumbers(factsObject);
  // Always permit trivial grammar ordinals/single small counts like 1, 2, 3, 4, 6 when clearly structural? No — strict check except over notation parts already in facts!
  const found = String(text).match(/\d+(?:\.\d+)?/g) || [];
  for (const numStr of found) {
    if (allowed.has(numStr)) continue;
    // Allow integer conversion (e.g. 6.0 vs 6)
    const asFloat = String(Number(numStr));
    if (allowed.has(asFloat)) continue;
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// 4. Grounded Match Q&A ("Ask the match", M6b)
// ---------------------------------------------------------------------------
export function buildMatchFacts(match, allBalls, inningsSummaries = []) {
  const scorecard = computeMatchScorecard(match, allBalls);
  return {
    matchTitle: match.title,
    venue: match.venue,
    toss: match.toss || 'not recorded',
    format: match.format,
    oversLimit: match.oversLimit,
    status: scorecard.status,
    result: scorecard.result,
    currentInnings: scorecard.currentInnings,
    totalBallsRecorded: allBalls.length,
    score: `${scorecard.battingTeam.name} ${scorecard.runs}/${scorecard.wickets} in ${scorecard.overs} overs`,
    currentRunRate: scorecard.runRate,
    target: scorecard.target,
    runsNeeded: scorecard.runsNeeded,
    ballsRemaining: scorecard.ballsRemaining,
    requiredRunRate: scorecard.requiredRunRate,
    topScorer: scorecard.topScorer,
    topWicketTaker: scorecard.topWicketTaker,
    innings1: {
      team: scorecard.innings1.battingTeam,
      bowlingTeam: scorecard.innings1.bowlingTeam,
      runs: scorecard.innings1.runs,
      wickets: scorecard.innings1.wickets,
      overs: scorecard.innings1.overs,
      runRate: scorecard.innings1.runRate,
      fours: scorecard.innings1.fours,
      sixes: scorecard.innings1.sixes,
      dotBalls: scorecard.innings1.dotBalls,
      extras: scorecard.innings1.extras,
      batters: scorecard.innings1.batters,
      bowlers: scorecard.innings1.bowlers,
      fallOfWickets: scorecard.innings1.fallOfWickets,
      oversBreakdown: scorecard.innings1.oversBreakdown,
      currentPartnership: scorecard.innings1.currentPartnership,
    },
    innings2: {
      team: scorecard.innings2.battingTeam,
      bowlingTeam: scorecard.innings2.bowlingTeam,
      runs: scorecard.innings2.runs,
      wickets: scorecard.innings2.wickets,
      overs: scorecard.innings2.overs,
      runRate: scorecard.innings2.runRate,
      fours: scorecard.innings2.fours,
      sixes: scorecard.innings2.sixes,
      dotBalls: scorecard.innings2.dotBalls,
      extras: scorecard.innings2.extras,
      batters: scorecard.innings2.batters,
      bowlers: scorecard.innings2.bowlers,
      fallOfWickets: scorecard.innings2.fallOfWickets,
      oversBreakdown: scorecard.innings2.oversBreakdown,
      currentPartnership: scorecard.innings2.currentPartnership,
    },
    lastBall: scorecard.lastBall,
    inningsSummaries,
  };
}

function answerDeterministically(question, facts, allBalls) {
  const q = String(question || '').trim().toLowerCase();
  if (!q) {
    return {
      answer: 'Please ask a question about the current match (for example: "Who is the top scorer?", "What is the current score?", or "How many sixes have been hit?").',
      grounded: true,
      refused: false,
      sources: ['validation'],
    };
  }

  // Strictly refuse questions outside match data scope
  for (const pat of UNANSWERABLE_TOPIC_PATTERNS) {
    if (pat.regex.test(q)) {
      return {
        answer: `I can't answer that because the match database does not contain ${pat.topic}. I only answer from stored ball-by-ball match data (scores, batters, bowlers, overs, wickets, extras, boundaries, and run rates).`,
        grounded: true,
        refused: true,
        sources: ['guardrail'],
      };
    }
  }

  if (allBalls.length === 0) {
    return {
      answer: 'No balls have been recorded in this match yet, so I cannot report match statistics yet.',
      grounded: true,
      refused: true,
      sources: ['balls:0'],
    };
  }

  const allBatters = [...facts.innings1.batters, ...facts.innings2.batters];
  const allBowlers = [...facts.innings1.bowlers, ...facts.innings2.bowlers];
  const allOvers = [
    ...facts.innings1.oversBreakdown.map((o) => ({ ...o, innings: 1, team: facts.innings1.team })),
    ...facts.innings2.oversBreakdown.map((o) => ({ ...o, innings: 2, team: facts.innings2.team })),
  ];
  const allFow = [
    ...facts.innings1.fallOfWickets.map((w) => ({ ...w, innings: 1, team: facts.innings1.team })),
    ...facts.innings2.fallOfWickets.map((w) => ({ ...w, innings: 2, team: facts.innings2.team })),
  ];

  // Check if user asks about a specific player in our dataset
  const mentionedBatter = allBatters.find((b) => q.includes(b.name.toLowerCase()) || b.name.toLowerCase().split(' ').some((part) => part.length >= 4 && q.includes(part)));
  const mentionedBowler = allBowlers.find((bw) => q.includes(bw.name.toLowerCase()) || bw.name.toLowerCase().split(' ').some((part) => part.length >= 4 && q.includes(part)));

  // Top scorer / most runs / highest score
  if (/(top\s*scorer|most\s*runs|leading\s*run|highest\s*(individual\s*)?score|best\s*bat)/.test(q)) {
    const sorted = [...allBatters].sort((a, b) => b.runs - a.runs || a.balls - b.balls);
    const top = sorted[0];
    if (!top) return { answer: 'No batting data is recorded yet.', grounded: true, refused: true, sources: ['batters'] };
    const runner = sorted[1];
    const extra = runner ? ` Next is ${runner.name} with ${runner.runs} (${runner.balls}).` : '';
    return {
      answer: `${top.name} is the top scorer with ${top.runs} runs off ${top.balls} balls (${top.fours} fours, ${top.sixes} sixes, SR ${top.strikeRate}).${extra}`,
      grounded: true,
      refused: false,
      sources: ['batters'],
    };
  }

  // Top wicket taker / best bowler / most wickets
  if (/(most\s*wickets|top\s*wicket|leading\s*wicket|best\s*bowler|wicket\s*taker)/.test(q)) {
    const sorted = [...allBowlers].sort((a, b) => b.wickets - a.wickets || a.economy - b.economy);
    const top = sorted[0];
    if (!top) return { answer: 'No bowling data is recorded yet.', grounded: true, refused: true, sources: ['bowlers'] };
    if (top.wickets === 0) {
      return {
        answer: `No bowler has taken a wicket yet. Best economy so far is ${[...allBowlers].sort((a, b) => a.economy - b.economy)[0].name} (${[...allBowlers].sort((a, b) => a.economy - b.economy)[0].economy}).`,
        grounded: true,
        refused: false,
        sources: ['bowlers'],
      };
    }
    return {
      answer: `${top.name} leads the wickets with ${top.wickets} wicket${top.wickets === 1 ? '' : 's'} for ${top.runsConceded} runs in ${top.overs} overs (economy ${top.economy}).`,
      grounded: true,
      refused: false,
      sources: ['bowlers'],
    };
  }

  // Economy / most economical
  if (/(economy|economical|cheapest\s*bowler|most\s*expensive)/.test(q)) {
    const bowled = allBowlers.filter((bw) => bw.legalBalls > 0);
    if (!bowled.length) return { answer: 'No legal overs bowled yet.', grounded: true, refused: true, sources: ['bowlers'] };
    const isExp = /expensive/.test(q);
    const picked = [...bowled].sort((a, b) => (isExp ? b.economy - a.economy : a.economy - b.economy))[0];
    return {
      answer: `${picked.name} is the ${isExp ? 'most expensive' : 'most economical'} bowler with an economy rate of ${picked.economy} (${picked.runsConceded} runs in ${picked.overs} overs, ${picked.wickets} wicket${picked.wickets === 1 ? '' : 's'}).`,
      grounded: true,
      refused: false,
      sources: ['bowlers'],
    };
  }

  // Strike rate
  if (/(strike\s*rate|fastest\s*scorer|highest\s*sr)/.test(q)) {
    if (mentionedBatter) {
      return {
        answer: `${mentionedBatter.name} has a strike rate of ${mentionedBatter.strikeRate} (${mentionedBatter.runs} runs off ${mentionedBatter.balls} balls).`,
        grounded: true,
        refused: false,
        sources: ['batters'],
      };
    }
    const faced = allBatters.filter((b) => b.balls > 0);
    if (!faced.length) return { answer: 'No balls faced yet.', grounded: true, refused: true, sources: ['batters'] };
    const top = [...faced].sort((a, b) => b.strikeRate - a.strikeRate || b.runs - a.runs)[0];
    return {
      answer: `${top.name} has the highest strike rate at ${top.strikeRate} (${top.runs} runs off ${top.balls} balls).`,
      grounded: true,
      refused: false,
      sources: ['batters'],
    };
  }

  // Specific batter/bowler stats
  if (mentionedBatter && mentionedBowler && (q.includes('bowl') || q.includes('wicket') || q.includes('econ'))) {
    return {
      answer: `${mentionedBowler.name} has bowling figures of ${mentionedBowler.wickets}/${mentionedBowler.runsConceded} in ${mentionedBowler.overs} overs (economy ${mentionedBowler.economy}, ${mentionedBowler.wides} wides, ${mentionedBowler.noBalls} no-balls).`,
      grounded: true,
      refused: false,
      sources: ['bowlers'],
    };
  }
  if (mentionedBatter) {
    return {
      answer: `${mentionedBatter.name}: ${mentionedBatter.runs} runs off ${mentionedBatter.balls} balls (${mentionedBatter.fours} fours, ${mentionedBatter.sixes} sixes, SR ${mentionedBatter.strikeRate}) — ${mentionedBatter.out ? mentionedBatter.dismissal : 'not out'}.`,
      grounded: true,
      refused: false,
      sources: ['batters'],
    };
  }
  if (mentionedBowler) {
    return {
      answer: `${mentionedBowler.name}: ${mentionedBowler.wickets}/${mentionedBowler.runsConceded} in ${mentionedBowler.overs} overs (economy ${mentionedBowler.economy}, ${mentionedBowler.dots} dots, ${mentionedBowler.wides} wides, ${mentionedBowler.noBalls} no-balls).`,
      grounded: true,
      refused: false,
      sources: ['bowlers'],
    };
  }

  // Specific over question (e.g. "what happened in over 2")
  const overMatch = q.match(/over\s*(\d+)/);
  if (overMatch) {
    const ovNum = Number(overMatch[1]);
    const matching = allOvers.filter((o) => o.over === ovNum);
    if (!matching.length) {
      return {
        answer: `Over ${ovNum} has not been bowled yet, so there is no data for it.`,
        grounded: true,
        refused: true,
        sources: ['overs'],
      };
    }
    const lines = matching.map(
      (o) => `Innings ${o.innings} (${o.team}) over ${o.over}: ${o.runs} runs, ${o.wickets} wicket${o.wickets === 1 ? '' : 's'} [${o.balls.join(' ')}]`
    );
    return { answer: lines.join(' | '), grounded: true, refused: false, sources: ['overs'] };
  }

  // Highest/lowest scoring over
  if (/(biggest\s*over|highest\s*over|most\s*expensive\s*over|best\s*over|lowest\s*over)/.test(q)) {
    if (!allOvers.length) return { answer: 'No overs recorded yet.', grounded: true, refused: true, sources: ['overs'] };
    const wantLow = /lowest/.test(q);
    const picked = [...allOvers].sort((a, b) => (wantLow ? a.runs - b.runs : b.runs - a.runs))[0];
    return {
      answer: `The ${wantLow ? 'lowest' : 'highest'} scoring over is Innings ${picked.innings} over ${picked.over} (${picked.team}): ${picked.runs} runs and ${picked.wickets} wicket${picked.wickets === 1 ? '' : 's'} [${picked.balls.join(' ')}].`,
      grounded: true,
      refused: false,
      sources: ['overs'],
    };
  }

  // Extras
  if (/(extra|wide|no[- ]?ball|bye)/.test(q)) {
    const e1 = facts.innings1.extras;
    const e2 = facts.innings2.extras;
    const total = e1.total + e2.total;
    return {
      answer: `Total extras across the match: ${total} (Innings 1: ${e1.total} — ${e1.wides} wd, ${e1.noBalls} nb, ${e1.byes} b, ${e1.legByes} lb; Innings 2: ${e2.total} — ${e2.wides} wd, ${e2.noBalls} nb, ${e2.byes} b, ${e2.legByes} lb).`,
      grounded: true,
      refused: false,
      sources: ['extras'],
    };
  }

  // Sixes / fours / boundaries
  if (/(six|four|boundar)/.test(q)) {
    const totalFours = facts.innings1.fours + facts.innings2.fours;
    const totalSixes = facts.innings1.sixes + facts.innings2.sixes;
    return {
      answer: `So far there are ${totalFours} fours and ${totalSixes} sixes (${totalFours + totalSixes} boundaries total). Innings 1: ${facts.innings1.fours}x4, ${facts.innings1.sixes}x6. Innings 2: ${facts.innings2.fours}x4, ${facts.innings2.sixes}x6.`,
      grounded: true,
      refused: false,
      sources: ['boundaries'],
    };
  }

  // Fall of wickets / wickets
  if (/(wicket|dismiss|out|fall of)/.test(q)) {
    if (!allFow.length) {
      return { answer: 'No wickets have fallen yet in this match.', grounded: true, refused: false, sources: ['fallOfWickets'] };
    }
    const last = allFow[allFow.length - 1];
    const summary = allFow.map((w) => `${w.batter} (${w.runs}/${w.wicket}, ${w.over} ov)`).join(', ');
    return {
      answer: `${allFow.length} wicket${allFow.length === 1 ? '' : 's'} fallen so far. Most recent: ${last.batter} dismissed by ${last.bowler} (${last.wicketType}) at ${last.runs}/${last.wicket}. All: ${summary}.`,
      grounded: true,
      refused: false,
      sources: ['fallOfWickets'],
    };
  }

  // Target / chase / required run rate
  if (/(target|need|chase|required|rrr)/.test(q)) {
    if (facts.target === null) {
      return {
        answer: `Innings 1 is still in progress (${facts.score}), so no target has been set yet.`,
        grounded: true,
        refused: false,
        sources: ['scorecard'],
      };
    }
    return {
      answer: `Target is ${facts.target}. ${facts.innings2.team} are ${facts.innings2.runs}/${facts.innings2.wickets} (${facts.innings2.overs} ov) and need ${facts.runsNeeded} runs from ${facts.ballsRemaining} balls (RRR ${facts.requiredRunRate}).`,
      grounded: true,
      refused: false,
      sources: ['scorecard'],
    };
  }

  // Last ball / recent
  if (/(last\s*ball|latest|just\s*happened|previous\s*ball)/.test(q) && facts.lastBall) {
    return {
      answer: `Latest ball (#${facts.lastBall.seq}, ${facts.lastBall.overLabel}): ${facts.lastBall.commentary || `${facts.lastBall.batter} vs ${facts.lastBall.bowler} — ${facts.lastBall.label}`}`,
      grounded: true,
      refused: false,
      sources: [`ball:${facts.lastBall.seq}`],
    };
  }

  // Venue / toss / teams
  if (/(venue|stadium|where|toss|teams?)/.test(q)) {
    return {
      answer: `${facts.matchTitle} is being played at ${facts.venue}. Toss: ${facts.toss}.`,
      grounded: true,
      refused: false,
      sources: ['match'],
    };
  }

  // Current score / summary / run rate / status / partnership
  if (/(score|summary|status|run\s*rate|crr|partnership|innings|how.*going|update|result|who\s*won)/.test(q)) {
    const parts = [`Current score: ${facts.score} (CRR ${facts.currentRunRate}).`];
    if (facts.result) parts.push(`Result: ${facts.result}.`);
    else if (facts.target !== null) parts.push(`Target ${facts.target}, need ${facts.runsNeeded} off ${facts.ballsRemaining} balls (RRR ${facts.requiredRunRate}).`);
    if (facts.topScorer) parts.push(`Top scorer: ${facts.topScorer.name} ${facts.topScorer.runs} (${facts.topScorer.balls}).`);
    if (facts.topWicketTaker && facts.topWicketTaker.wickets > 0) parts.push(`Top bowler: ${facts.topWicketTaker.name} ${facts.topWicketTaker.wickets}/${facts.topWicketTaker.runsConceded}.`);
    return { answer: parts.join(' '), grounded: true, refused: false, sources: ['scorecard'] };
  }

  // Unknown question — strictly refuse instead of guessing or fabricating!
  return {
    answer: `I don't have enough data in the stored match records to answer "${question.trim()}". Try asking about the current score, top scorer, top wicket-taker, run rate, extras, boundaries, a specific over, or a player who has appeared in this match.`,
    grounded: true,
    refused: true,
    sources: ['guardrail'],
  };
}

export async function askMatch(match, allBalls, question, inningsSummaries = []) {
  const cleanedQ = String(question || '').trim();
  const facts = buildMatchFacts(match, allBalls, inningsSummaries);

  // Always check explicit unanswerable guardrails FIRST so even an LLM cannot hallucinate
  for (const pat of UNANSWERABLE_TOPIC_PATTERNS) {
    if (pat.regex.test(cleanedQ)) {
      return {
        answer: `I can't answer that because the match database does not contain ${pat.topic}. I only answer from stored ball-by-ball match data (scores, batters, bowlers, overs, wickets, extras, boundaries, and run rates).`,
        grounded: true,
        refused: true,
        provider: 'guardrail',
        sources: ['guardrail'],
      };
    }
  }

  const fallback = answerDeterministically(cleanedQ, facts, allBalls);

  // Try configured LLM with strict grounding + numeric verification
  const llm = await callLlm(
    `You are Krikbuzz Live's grounded cricket analyst.
STRICT RULES:
1. Answer ONLY using the MATCH_DATA JSON below.
2. NEVER invent any number, player, stat, career record, weather, prediction, or fact not in MATCH_DATA.
3. If MATCH_DATA cannot answer the question, reply starting with "I cannot answer that from the match data."
4. Keep your answer concise (1-3 sentences) and cite exact figures from MATCH_DATA.`,
    `MATCH_DATA: ${JSON.stringify(facts)}\n\nQUESTION: ${cleanedQ}`,
    { timeoutMs: 4500, maxTokens: 160, temperature: 0 }
  );

  if (llm?.text) {
    if (hasInventedNumbers(llm.text, facts)) {
      // Guardrail tripped! LLM introduced an unverified number — return deterministic grounded answer
      return {
        ...fallback,
        provider: `${llm.provider}:verified-fallback`,
        numericGuardrailTriggered: true,
      };
    }
    const refused = /cannot answer|don't have|not available|no data/i.test(llm.text);
    return {
      answer: llm.text,
      grounded: true,
      refused,
      provider: llm.provider,
      sources: fallback.sources,
    };
  }

  return {
    ...fallback,
    provider: getActiveLlmProvider().name,
  };
}

// ---------------------------------------------------------------------------
// 5. AI Innings Summary with 3 highlights (G2)
// ---------------------------------------------------------------------------
export async function generateInningsSummary(match, allBalls, inningsNumber) {
  const scorecard = computeMatchScorecard(match, allBalls);
  const inn = inningsNumber === 1 ? scorecard.innings1 : scorecard.innings2;

  const topBat = [...inn.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
  const bestBowl = [...inn.bowlers].sort((a, b) => b.wickets - a.wickets || a.economy - b.economy)[0];
  const bestOver = [...inn.oversBreakdown].sort((a, b) => b.runs - a.runs)[0];

  const highlights = [
    topBat
      ? `${topBat.name} led ${inn.battingTeam} with ${topBat.runs} runs off ${topBat.balls} balls (${topBat.fours} fours, ${topBat.sixes} sixes, SR ${topBat.strikeRate}).`
      : `${inn.battingTeam} posted ${inn.runs}/${inn.wickets} in ${inn.overs} overs.`,
    bestBowl
      ? `${bestBowl.name} spearheaded ${inn.bowlingTeam}'s attack with ${bestBowl.wickets}/${bestBowl.runsConceded} in ${bestBowl.overs} overs (econ ${bestBowl.economy}).`
      : `${inn.bowlingTeam} conceded ${inn.runs} runs at ${inn.runRate} per over.`,
    bestOver
      ? `Momentum peaked in over ${bestOver.over}, which yielded ${bestOver.runs} runs and ${bestOver.wickets} wicket${bestOver.wickets === 1 ? '' : 's'} [${bestOver.balls.join(' ')}].`
      : `${inn.fours} fours, ${inn.sixes} sixes, and ${inn.extras.total} extras shaped the innings.`,
  ];

  const summary = `${inn.battingTeam} finished innings ${inningsNumber} at ${inn.runs}/${inn.wickets} in ${inn.overs} overs (run rate ${inn.runRate}), with ${inn.fours} fours, ${inn.sixes} sixes, and ${inn.extras.total} extras.`;

  const llmFacts = {
    innings: inningsNumber,
    battingTeam: inn.battingTeam,
    bowlingTeam: inn.bowlingTeam,
    runs: inn.runs,
    wickets: inn.wickets,
    overs: inn.overs,
    runRate: inn.runRate,
    fours: inn.fours,
    sixes: inn.sixes,
    extras: inn.extras.total,
    topBat,
    bestBowl,
    bestOver,
  };

  const llm = await callLlm(
    'Summarize this completed cricket innings strictly from JSON. Return ONLY valid JSON: {"summary":"1 concise sentence","highlights":["h1","h2","h3"]}. Do NOT invent any number or fact not in the JSON.',
    JSON.stringify(llmFacts),
    { timeoutMs: 4500, maxTokens: 220, temperature: 0.25 }
  );

  if (llm?.text) {
    try {
      const m = llm.text.match(/\{[\s\S]*\}/);
      if (m) {
        const parsed = JSON.parse(m[0]);
        if (
          typeof parsed.summary === 'string' &&
          Array.isArray(parsed.highlights) &&
          parsed.highlights.length === 3 &&
          !hasInventedNumbers(JSON.stringify(parsed), llmFacts)
        ) {
          return {
            summary: parsed.summary,
            highlights: parsed.highlights,
            source: llm.provider,
          };
        }
      }
    } catch {
      // Use deterministic fallback
    }
  }

  return { summary, highlights, source: 'grounded-local' };
}
