import React, { useEffect, useState } from 'react';
import { Play, Pause, RotateCcw, Shield, X, Zap } from 'lucide-react';
import { api } from '../api.js';

export default function AdminPanel({ open, matchId, simulatorRunning, onSimulatorChange, onClose }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  async function runAction(payload, label) {
    setBusy(true);
    setMsg(null);
    try {
      const res = await api.simulate(matchId, payload);
      if (typeof res.simulatorRunning === 'boolean') {
        onSimulatorChange?.(res.simulatorRunning);
      }
      setMsg({ type: 'ok', text: `${label} succeeded.` });
    } catch (err) {
      setMsg({ type: 'error', text: err.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Admin simulator controls" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="card-header">
          <h2 className="card-title">
            <Shield size={16} color="#10b981" />
            Admin Simulator ({matchId})
          </h2>
          <button type="button" className="btn btn-icon" onClick={onClose} aria-label="Close admin panel">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <p style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 0 }}>
            Server-enforced admin controls wired to <code>POST /api/matches/{matchId}/simulate</code>.
          </p>

          <div className="admin-grid" style={{ marginBottom: 12 }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => runAction({ action: 'ball' }, 'Random ball')}
            >
              <Zap size={14} /> Deliver Ball
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => runAction({ action: simulatorRunning ? 'stop' : 'start' }, simulatorRunning ? 'Stop auto-sim' : 'Start auto-sim')}
            >
              {simulatorRunning ? <><Pause size={14} /> Pause Demo</> : <><Play size={14} /> Start Demo</>}
            </button>
          </div>

          <div className="crease-title">Trigger specific delivery</div>
          <div className="admin-grid" style={{ marginBottom: 12 }}>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => runAction({ ball: { runsOffBat: 4, extras: 0, extraType: 'none' } }, 'Four')}>
              Hit FOUR (4)
            </button>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => runAction({ ball: { runsOffBat: 6, extras: 0, extraType: 'none' } }, 'Six')}>
              Hit SIX (6)
            </button>
            <button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={() => runAction({ ball: { runsOffBat: 0, extras: 0, extraType: 'none', isWicket: true, wicketType: 'bowled' } }, 'Wicket')}>
              Trigger WICKET
            </button>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => runAction({ ball: { runsOffBat: 0, extras: 1, extraType: 'wide' } }, 'Wide')}>
              Bowl WIDE (+1)
            </button>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => runAction({ ball: { runsOffBat: 0, extras: 1, extraType: 'noball' } }, 'No-ball')}>
              Bowl NO-BALL (+1)
            </button>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => runAction({ ball: { runsOffBat: 0, extras: 0, extraType: 'none' } }, 'Dot ball')}>
              Dot ball (0)
            </button>
          </div>

          <button
            type="button"
            className="btn btn-danger"
            style={{ width: '100%' }}
            disabled={busy}
            onClick={() => runAction({ action: 'reset' }, 'Reset match')}
          >
            <RotateCcw size={14} /> Reset Match Edition
          </button>

          {msg && (
            <div className={`alert ${msg.type === 'ok' ? 'alert-ok' : 'alert-error'}`} role="alert" style={{ marginTop: 12 }}>
              {msg.text}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
