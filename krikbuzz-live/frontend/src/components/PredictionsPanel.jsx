import React, { useEffect, useState } from 'react';
import { Lock, Target, AlertCircle, CheckCircle2 } from 'lucide-react';
import { api } from '../api.js';

const BUCKETS = [
  { id: '0-5', label: '0–5', desc: 'Quiet over' },
  { id: '6-10', label: '6–10', desc: 'Balanced' },
  { id: '11+', label: '11+', desc: 'Big over!' },
];

export default function PredictionsPanel({ matchId, scorecard, user, predictions, onRefreshPredictions, onRequireAuth }) {
  const [selectedBucket, setSelectedBucket] = useState('6-10');
  const [selectedOver, setSelectedOver] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null);

  const innings = scorecard?.currentInnings || 1;
  const openOver = scorecard?.nextOpenOver;
  const targetOver = selectedOver ?? openOver;

  useEffect(() => {
    setSelectedOver(openOver);
  }, [openOver, innings, matchId]);

  const alreadyPredictedForTarget = predictions.some(
    (p) => p.innings === innings && p.over === targetOver
  );

  async function handleSubmit() {
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!targetOver) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await api.submitPrediction(matchId, {
        innings,
        over: targetOver,
        bucket: selectedBucket,
      });
      setFeedback({ type: 'ok', text: `Locked in ${selectedBucket} runs for Innings ${innings}, Over ${targetOver}!` });
      await onRefreshPredictions();
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="card card-pad" aria-label="Over predictions">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
        <h2 className="card-title">
          <Target size={15} color="#f59e0b" />
          Over Runs Prediction
        </h2>
        <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>+10 exact · +3 adjacent</span>
      </div>

      {!openOver || scorecard?.status === 'completed' ? (
        <div className="alert alert-info">
          <Lock size={15} style={{ flexShrink: 0, marginTop: 1 }} />
          <span>
            {scorecard?.status === 'completed'
              ? 'Match complete — all overs locked. Predictions reopen on the next live edition!'
              : 'All overs in this innings have started and are locked.'}
          </span>
        </div>
      ) : (
        <>
          <p style={{ fontSize: 12.5, color: 'var(--text-muted)', margin: '4px 0 10px' }}>
            Predict total runs for <strong style={{ color: 'var(--text)' }}>Innings {innings}, Over {targetOver}</strong>.
            Locks automatically on ball 1 of that over.
          </p>

          <div className="bucket-grid" role="radiogroup" aria-label="Runs bucket">
            {BUCKETS.map((b) => (
              <button
                key={b.id}
                type="button"
                role="radio"
                aria-checked={selectedBucket === b.id}
                className={`bucket-btn ${selectedBucket === b.id ? 'selected' : ''}`}
                disabled={alreadyPredictedForTarget || submitting}
                onClick={() => setSelectedBucket(b.id)}
              >
                <div className="bucket-value tabular">{b.label}</div>
                <div className="bucket-sub">{b.desc}</div>
              </button>
            ))}
          </div>

          <button
            type="button"
            className="btn btn-primary"
            style={{ width: '100%' }}
            disabled={alreadyPredictedForTarget || submitting}
            onClick={handleSubmit}
          >
            {alreadyPredictedForTarget ? (
              <>
                <CheckCircle2 size={15} />
                Predicted for Over {targetOver}
              </>
            ) : !user ? (
              'Sign in to submit prediction'
            ) : submitting ? (
              'Locking in…'
            ) : (
              `Predict ${selectedBucket} for Over ${targetOver}`
            )}
          </button>
        </>
      )}

      {feedback && (
        <div className={`alert ${feedback.type === 'ok' ? 'alert-ok' : 'alert-error'}`} role="alert">
          {feedback.type === 'ok' ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
          <span>{feedback.text}</span>
        </div>
      )}

      <div style={{ marginTop: 14 }}>
        <div className="crease-title">Your predictions ({predictions.length})</div>
        {!user ? (
          <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>Sign in to track your predictions and climb the leaderboard.</div>
        ) : predictions.length === 0 ? (
          <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>No predictions submitted for this match yet.</div>
        ) : (
          <div className="pred-list">
            {predictions.map((p) => {
              const cls = !p.scored ? 'pending' : p.points === 10 ? 'exact' : p.points === 3 ? 'adj' : 'miss';
              const label = !p.scored ? 'Pending' : `+${p.points} pts`;
              return (
                <div className="pred-item tabular" key={p.id}>
                  <div>
                    <strong>Inn {p.innings} · Ov {p.over}</strong>
                    <span style={{ color: 'var(--text-muted)', marginLeft: 8 }}>Picked {p.bucket}</span>
                    {p.scored && (
                      <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                        Actual: {p.actualRuns} runs ({p.actualBucket})
                      </div>
                    )}
                  </div>
                  <span className={`points-pill ${cls}`}>{label}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
