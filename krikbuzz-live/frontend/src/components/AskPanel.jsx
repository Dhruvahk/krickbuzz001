import React, { useRef, useState } from 'react';
import { Mic, MicOff, Send, Sparkles, ShieldCheck, ShieldOff } from 'lucide-react';
import { api } from '../api.js';

const SUGGESTED_PROMPTS = [
  'Who is the top scorer?',
  'What is the current score and run rate?',
  'Who has the most wickets?',
  'How many fours and sixes?',
  'What happened on the last ball?',
  'What is the weather tomorrow?',
];

export default function AskPanel({ matchId }) {
  const [question, setQuestion] = useState('');
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState('');
  const recognitionRef = useRef(null);

  async function submitQuestion(qText) {
    const trimmed = String(qText || '').trim();
    if (!trimmed || loading) return;

    setLoading(true);
    setQuestion('');
    setVoiceError('');
    try {
      const res = await api.askMatch(matchId, trimmed);
      setHistory((prev) => [
        {
          id: `${Date.now()}-${Math.random()}`,
          question: trimmed,
          answer: res.answer,
          refused: Boolean(res.refused),
          grounded: Boolean(res.grounded),
          provider: res.provider || 'grounded',
          sources: res.sources || [],
        },
        ...prev,
      ]);
    } catch (err) {
      setHistory((prev) => [
        {
          id: `${Date.now()}`,
          question: trimmed,
          answer: `Error: ${err.message}`,
          refused: true,
          grounded: false,
          provider: 'error',
          sources: [],
        },
        ...prev,
      ]);
    } finally {
      setLoading(false);
    }
  }

  function toggleVoice() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      setVoiceError('Voice input is not supported in this browser. Try Chrome or Edge.');
      return;
    }

    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    const rec = new SpeechRec();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    recognitionRef.current = rec;

    rec.onstart = () => {
      setListening(true);
      setVoiceError('');
    };
    rec.onerror = (e) => {
      setListening(false);
      setVoiceError(`Voice error: ${e.error || 'could not hear speech'}`);
    };
    rec.onend = () => {
      setListening(false);
    };
    rec.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript || '';
      if (transcript) {
        setQuestion(transcript);
        submitQuestion(transcript);
      }
    };

    rec.start();
  }

  return (
    <section className="card card-pad" aria-label="Ask the match AI">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <h2 className="card-title">
          <Sparkles size={15} color="#a78bfa" />
          Ask the Match
        </h2>
        <span style={{ fontSize: 10.5, color: 'var(--text-dim)' }}>Grounded · No guessing</span>
      </div>

      <div className="prompt-chips">
        {SUGGESTED_PROMPTS.map((prompt) => (
          <button
            key={prompt}
            type="button"
            className="prompt-chip"
            onClick={() => submitQuestion(prompt)}
            disabled={loading}
          >
            {prompt}
          </button>
        ))}
      </div>

      {voiceError && (
        <div className="alert alert-warn" role="alert">{voiceError}</div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          submitQuestion(question);
        }}
        style={{ display: 'flex', gap: 8, marginBottom: 12 }}
      >
        <label htmlFor="ask-input" className="sr-only">Ask a question about the match</label>
        <input
          id="ask-input"
          className="input"
          type="text"
          placeholder="Ask stats, players, overs, or test a refusal…"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          disabled={loading}
        />
        <button
          type="button"
          className={`btn btn-icon ${listening ? 'btn-danger' : ''}`}
          onClick={toggleVoice}
          aria-label={listening ? 'Stop voice input' : 'Ask by voice'}
          title="Voice Ask the Match"
        >
          {listening ? <MicOff size={16} /> : <Mic size={16} />}
        </button>
        <button
          type="submit"
          className="btn btn-primary btn-icon"
          aria-label="Submit question"
          disabled={loading || !question.trim()}
        >
          <Send size={16} />
        </button>
      </form>

      {loading && (
        <div className="qa-card" style={{ marginBottom: 10 }}>
          <div className="skeleton" style={{ width: '50%', marginBottom: 8 }} />
          <div className="skeleton" style={{ width: '90%' }} />
        </div>
      )}

      <div className="ask-history" aria-live="polite">
        {history.length === 0 ? (
          <div className="empty-state" style={{ padding: '14px 8px' }}>
            Every answer is computed strictly from stored ball-by-ball records. Questions outside match data are refused.
          </div>
        ) : (
          history.map((item) => (
            <div className="qa-card" key={item.id}>
              <div className="qa-q">{item.question}</div>
              <div className="qa-a">{item.answer}</div>
              <div className="qa-tags">
                {item.refused ? (
                  <span className="ai-badge" style={{ background: 'var(--amber-soft)', color: '#fde68a' }}>
                    <ShieldOff size={10} /> Refused · Out of scope
                  </span>
                ) : (
                  <span className="ai-badge" style={{ background: 'var(--emerald-soft)', color: '#6ee7b7' }}>
                    <ShieldCheck size={10} /> Grounded in DB
                  </span>
                )}
                {item.sources?.length > 0 && (
                  <span style={{ fontSize: 10, color: 'var(--text-dim)' }}>
                    src: {item.sources.join(', ')}
                  </span>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
