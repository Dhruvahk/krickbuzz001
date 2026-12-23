import React from 'react';
import { ClipboardList, Sparkles, Trophy } from 'lucide-react';

function pillClass(b) {
  if (b.isWicket) return 'wicket';
  if (b.extraType === 'wide' || b.extraType === 'noball' || b.extraType === 'bye' || b.extraType === 'legbye') {
    return 'extra';
  }
  if (b.label === '6') return 'six';
  if (b.label === '4') return 'four';
  return '';
}

export default function Scoreboard({ match, scorecard, inningsSummaries, onOpenScorecard, lastSeq }) {
  if (!match || !scorecard) {
    return (
      <section className="card card-pad" aria-label="Loading scoreboard">
        <div className="skeleton" style={{ width: '45%', marginBottom: 12 }} />
        <div className="skeleton" style={{ width: '65%', height: 42, marginBottom: 12 }} />
        <div className="skeleton" style={{ width: '100%', height: 26 }} />
      </section>
    );
  }

  const activeInnings = scorecard.currentInnings === 1 ? scorecard.innings1 : scorecard.innings2;
  const recent = activeInnings?.recentBalls || [];
  const batters = activeInnings?.activeBatters || [];
  const currentBowler = activeInnings?.bowlers?.find((bw) => bw.name === activeInnings.lastBowler) || activeInnings?.bowlers?.slice(-1)[0];

  return (
    <section className="card scoreboard-card" aria-label="Live scoreboard">
      <div className="scoreboard-top">
        <div className="match-meta-row">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span className="innings-badge">
              {scorecard.status === 'completed' ? 'FINAL' : `INNINGS ${scorecard.currentInnings}`}
            </span>
            <span>{match.venue}</span>
          </div>
          <span className="tabular" style={{ color: 'var(--text-dim)' }}>
            Seq #{lastSeq} · T{scorecard.oversLimit}
          </span>
        </div>

        <div className="score-main-row" aria-live="polite" aria-atomic="true">
          <div className="team-score-block">
            <div className="team-name-line">
              <span className="team-dot" style={{ background: scorecard.battingTeam?.color || '#10b981' }} />
              <span>{scorecard.battingTeam?.name}</span>
              <span style={{ color: 'var(--text-dim)' }}>vs {scorecard.bowlingTeam?.short}</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap' }}>
              <span className="score-big tabular">
                {scorecard.runs}/{scorecard.wickets}
              </span>
              <span className="score-overs tabular">
                ({scorecard.overs} / {scorecard.oversLimit}.0 ov)
              </span>
            </div>
          </div>

          <div className="rates-grid">
            <div className="rate-box">
              <div className="rate-label">CRR</div>
              <div className="rate-value tabular">{scorecard.runRate.toFixed(2)}</div>
            </div>
            {scorecard.currentInnings === 2 && scorecard.target !== null && (
              <>
                <div className="rate-box">
                  <div className="rate-label">Target</div>
                  <div className="rate-value tabular">{scorecard.target}</div>
                </div>
                <div className="rate-box">
                  <div className="rate-label">RRR</div>
                  <div className="rate-value tabular">{(scorecard.requiredRunRate ?? 0).toFixed(2)}</div>
                </div>
              </>
            )}
          </div>
        </div>

        {scorecard.currentInnings === 2 && scorecard.innings1?.totalDeliveries > 0 && (
          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 8 }} className="tabular">
            {scorecard.innings1.battingTeam}: <strong style={{ color: 'var(--text)' }}>{scorecard.innings1.runs}/{scorecard.innings1.wickets}</strong> ({scorecard.innings1.overs} ov)
          </div>
        )}

        {scorecard.result ? (
          <div className="result-banner">
            <Trophy size={14} style={{ verticalAlign: -2, marginRight: 6 }} />
            {scorecard.result}
          </div>
        ) : scorecard.currentInnings === 2 && scorecard.runsNeeded !== null ? (
          <div className="chase-banner tabular">
            <span>
              {scorecard.battingTeam?.short} need <strong>{scorecard.runsNeeded}</strong> runs from{' '}
              <strong>{scorecard.ballsRemaining}</strong> balls
            </span>
            <span>Req Rate: {scorecard.requiredRunRate?.toFixed(2)}</span>
          </div>
        ) : null}
      </div>

      {/* Active crease */}
      <div className="creases-strip">
        <div className="crease-box">
          <div className="crease-title">Batters at the crease</div>
          {batters.length === 0 ? (
            <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>Waiting for first delivery…</div>
          ) : (
            batters.map((b) => (
              <div className="player-line" key={b.name}>
                <span className="p-name">
                  {b.name}{b.name === activeInnings.lastStriker ? ' *' : ''}
                </span>
                <span className="p-stats tabular">
                  <strong>{b.runs}</strong> ({b.balls}) · {b.fours}×4 {b.sixes}×6 · SR {b.strikeRate}
                </span>
              </div>
            ))
          )}
        </div>
        <div className="crease-box">
          <div className="crease-title">Current bowler</div>
          {!currentBowler ? (
            <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>—</div>
          ) : (
            <div className="player-line">
              <span className="p-name">{currentBowler.name}</span>
              <span className="p-stats tabular">
                <strong>{currentBowler.wickets}/{currentBowler.runsConceded}</strong> ({currentBowler.overs}) · Ec {currentBowler.economy}
              </span>
            </div>
          )}
          <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 4 }} className="tabular">
            P&apos;ship: {activeInnings.currentPartnership.runs} ({activeInnings.currentPartnership.balls}) · Extras: {activeInnings.extras.total}
          </div>
        </div>
      </div>

      {/* Recent balls & Scorecard button */}
      <div className="recent-balls-row">
        <div className="ball-pills" aria-label="Recent deliveries">
          {recent.length === 0 ? (
            <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>No deliveries bowled yet</span>
          ) : (
            recent.map((b, idx) => (
              <span
                key={b.seq}
                className={`ball-pill tabular ${pillClass(b)} ${idx === recent.length - 1 ? 'latest' : ''}`}
                title={`Over ${b.overLabel} · Seq #${b.seq}`}
              >
                {b.label}
              </span>
            ))
          )}
        </div>

        <button type="button" className="btn btn-sm" onClick={onOpenScorecard}>
          <ClipboardList size={14} />
          Scorecard{inningsSummaries?.length > 0 ? ' & Highlights' : ''}
        </button>
      </div>

      {/* G2: Inline banner when an innings summary is ready */}
      {inningsSummaries?.length > 0 && (
        <div style={{ padding: '10px 16px', borderTop: '1px solid var(--border)', background: 'rgba(167, 139, 250, 0.08)', fontSize: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 4 }}>
            <strong style={{ color: '#ddd6fe', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <Sparkles size={13} />
              Innings {inningsSummaries[inningsSummaries.length - 1].innings} AI Summary
            </strong>
            <button type="button" className="prompt-chip" onClick={onOpenScorecard}>View all</button>
          </div>
          <div style={{ color: '#e2e8f0' }}>{inningsSummaries[inningsSummaries.length - 1].summary}</div>
        </div>
      )}
    </section>
  );
}
