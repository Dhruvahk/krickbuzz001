import React, { useEffect, useRef, useState } from 'react';
import { MessageSquare, Send, ShieldAlert, AlertTriangle } from 'lucide-react';
import { api } from '../api.js';

export default function ChatPanel({ matchId, messages, user, onRequireAuth }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const endRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  async function handleSend(e) {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed || sending) return;

    setSending(true);
    setFeedback(null);
    try {
      await api.sendChat(matchId, trimmed);
      setText('');
    } catch (err) {
      if (err.status === 422) {
        setFeedback({ type: 'moderation', text: err.message || 'Blocked by AI moderation.' });
      } else if (err.status === 429) {
        setFeedback({ type: 'rate', text: err.message || 'Slow down! Max 5 messages per 10 seconds.' });
      } else {
        setFeedback({ type: 'error', text: err.message });
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="card" aria-label="Fan chat">
      <div className="card-header">
        <h2 className="card-title">
          <MessageSquare size={15} color="#38bdf8" />
          Fan Chat
        </h2>
        <span style={{ fontSize: 10.5, color: 'var(--text-dim)' }}>AI moderated · 5 / 10s</span>
      </div>

      <div className="chat-messages" aria-live="polite">
        {messages.length === 0 ? (
          <div className="empty-state">
            Stadium chat is quiet. Be the first fan to cheer!
          </div>
        ) : (
          messages.map((m) => {
            const mine = user && m.userId === user.id;
            const time = new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            return (
              <div className={`chat-msg ${mine ? 'mine' : ''}`} key={m.id}>
                <div className="chat-msg-head">
                  <strong>{m.userName}</strong>
                  {m.userRole === 'admin' && (
                    <span className="ai-badge" style={{ background: 'rgba(16,185,129,0.2)', color: '#6ee7b7' }}>
                      ADMIN
                    </span>
                  )}
                  <span style={{ marginLeft: 'auto', fontSize: 10 }}>{time}</span>
                </div>
                <div className="chat-text">{m.text}</div>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {feedback && (
        <div style={{ padding: '0 12px' }}>
          <div className={`alert ${feedback.type === 'rate' ? 'alert-warn' : 'alert-error'}`} role="alert">
            {feedback.type === 'moderation' ? <ShieldAlert size={15} /> : <AlertTriangle size={15} />}
            <span>{feedback.text}</span>
          </div>
        </div>
      )}

      <form className="chat-form" onSubmit={handleSend}>
        <label htmlFor="chat-input" className="sr-only">Chat message</label>
        <input
          id="chat-input"
          className="input"
          type="text"
          maxLength={400}
          placeholder={user ? 'Cheer your team…' : 'Sign in to join fan chat'}
          value={text}
          onChange={(e) => setText(e.target.value)}
          disabled={sending}
        />
        <button type="submit" className="btn btn-primary btn-icon" aria-label="Send message" disabled={sending}>
          <Send size={16} />
        </button>
      </form>
    </section>
  );
}
