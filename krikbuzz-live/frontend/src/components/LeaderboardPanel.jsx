import React from 'react';
import { Trophy } from 'lucide-react';

export default function LeaderboardPanel({ leaderboard, currentUserId }) {
  return (
    <section className="card" aria-label="Live prediction leaderboard">
      <div className="card-header">
        <h2 className="card-title">
          <Trophy size={15} color="#f59e0b" />
          Live Leaderboard
        </h2>
        <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>Updates every over</span>
      </div>

      {leaderboard.length === 0 ? (
        <div className="empty-state">
          No predictions scored yet. Make a prediction before the next over starts!
        </div>
      ) : (
        <div>
          {leaderboard.map((row) => {
            const rankCls = row.rank === 1 ? 'r1' : row.rank === 2 ? 'r2' : row.rank === 3 ? 'r3' : '';
            const isMe = currentUserId && row.userId === currentUserId;
            return (
              <div className={`lb-row ${isMe ? 'me' : ''}`} key={row.userId}>
                <span className={`lb-rank tabular ${rankCls}`}>{row.rank}</span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {row.name}{isMe ? ' (You)' : ''}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--text-dim)' }} className="tabular">
                    {row.exactHits} exact · {row.adjacentHits} adjacent · {row.totalPredictions} picks
                  </div>
                </div>
                <strong className="tabular" style={{ fontSize: 15, color: '#fde68a' }}>
                  {row.points} <span style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>pts</span>
                </strong>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
