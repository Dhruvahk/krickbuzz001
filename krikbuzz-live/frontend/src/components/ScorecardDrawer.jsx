import React, { useEffect } from 'react';
import { Sparkles, X } from 'lucide-react';

function InningsTable({ inn, title, summary }) {
  if (!inn || inn.totalDeliveries === 0) {
    return (
      <div style={{ marginBottom: 18 }}>
        <h3 style={{ margin: '0 0 8px', fontSize: 14 }}>{title}</h3>
        <div style={{ fontSize: 12.5, color: 'var(--text-dim)' }}>Yet to bat.</div>
      </div>
    );
  }

  return (
    <div style={{ marginBottom: 22 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 }}>
        <h3 style={{ margin: 0, fontSize: 15 }}>
          {title} — {inn.battingTeam}
        </h3>
        <span className="tabular" style={{ fontWeight: 700, color: '#6ee7b7' }}>
          {inn.runs}/{inn.wickets} ({inn.overs} ov · RR {inn.runRate})
        </span>
      </div>

      {summary && (
        <div className="alert alert-info" style={{ flexDirection: 'column', gap: 4, marginBottom: 12 }}>
          <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: '#e0f2fe' }}>
            <Sparkles size={14} /> AI Innings Highlights
          </strong>
          <div style={{ fontSize: 12.5 }}>{summary.summary}</div>
          <ul className="summary-highlight-list">
            {summary.highlights.map((h, i) => (
              <li key={i}>{h}</li>
            ))}
          </ul>
        </div>
      )}

      <div style={{ overflowX: 'auto' }}>
        <table className="score-table tabular">
          <thead>
            <tr>
              <th>Batter</th>
              <th>Dismissal</th>
              <th className="num">R</th>
              <th className="num">B</th>
              <th className="num">4s</th>
              <th className="num">6s</th>
              <th className="num">SR</th>
            </tr>
          </thead>
          <tbody>
            {inn.batters.map((b) => (
              <tr key={b.name}>
                <td style={{ fontWeight: 600 }}>{b.name}</td>
                <td style={{ color: 'var(--text-muted)', fontSize: 11.5 }}>{b.out ? b.dismissal : 'not out'}</td>
                <td className="num"><strong>{b.runs}</strong></td>
                <td className="num">{b.balls}</td>
                <td className="num">{b.fours}</td>
                <td className="num">{b.sixes}</td>
                <td className="num">{b.strikeRate}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div style={{ fontSize: 11.5, color: 'var(--text-muted)', margin: '8px 0 12px' }} className="tabular">
        Extras: <strong style={{ color: 'var(--text)' }}>{inn.extras.total}</strong>{' '}
        (wd {inn.extras.wides}, nb {inn.extras.noBalls}, b {inn.extras.byes}, lb {inn.extras.legByes})
      </div>

      <div style={{ overflowX: 'auto' }}>
        <table className="score-table tabular">
          <thead>
            <tr>
              <th>Bowler</th>
              <th className="num">O</th>
              <th className="num">R</th>
              <th className="num">W</th>
              <th className="num">Econ</th>
              <th className="num">Wd/Nb</th>
            </tr>
          </thead>
          <tbody>
            {inn.bowlers.map((bw) => (
              <tr key={bw.name}>
                <td style={{ fontWeight: 600 }}>{bw.name}</td>
                <td className="num">{bw.overs}</td>
                <td className="num">{bw.runsConceded}</td>
                <td className="num"><strong>{bw.wickets}</strong></td>
                <td className="num">{bw.economy}</td>
                <td className="num">{bw.wides}/{bw.noBalls}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {inn.fallOfWickets.length > 0 && (
        <div style={{ marginTop: 10, fontSize: 11.5, color: 'var(--text-muted)' }}>
          <strong style={{ color: 'var(--text)' }}>Fall of wickets: </strong>
          {inn.fallOfWickets.map((w) => `${w.runs}/${w.wicket} (${w.batter}, ${w.over})`).join(' · ')}
        </div>
      )}
    </div>
  );
}

export default function ScorecardDrawer({ open, match, scorecard, inningsSummaries, onClose }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open || !scorecard) return null;

  const s1 = inningsSummaries?.find((s) => s.innings === 1);
  const s2 = inningsSummaries?.find((s) => s.innings === 2);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Full scorecard" onClick={onClose}>
      <div className="modal-card wide" onClick={(e) => e.stopPropagation()}>
        <div className="card-header">
          <div>
            <h2 className="card-title">{match?.title} — Full Scorecard</h2>
            <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{match?.toss}</div>
          </div>
          <button type="button" className="btn btn-icon" onClick={onClose} aria-label="Close scorecard">
            <X size={16} />
          </button>
        </div>
        <div className="modal-body">
          <InningsTable inn={scorecard.innings1} title="Innings 1" summary={s1} />
          <InningsTable inn={scorecard.innings2} title="Innings 2" summary={s2} />
        </div>
      </div>
    </div>
  );
}
