import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MessageSquare, Radio, Sparkles, Target, Trophy, WifiOff } from 'lucide-react';
import { api, cacheOfflineSnapshot, getStoredAuth, loadOfflineSnapshot, setStoredAuth } from './api.js';
import { createMatchWsClient } from './wsClient.js';
import Header from './components/Header.jsx';
import Scoreboard from './components/Scoreboard.jsx';
import BallFeed from './components/BallFeed.jsx';
import PredictionsPanel from './components/PredictionsPanel.jsx';
import LeaderboardPanel from './components/LeaderboardPanel.jsx';
import ChatPanel from './components/ChatPanel.jsx';
import AskPanel from './components/AskPanel.jsx';
import ScorecardDrawer from './components/ScorecardDrawer.jsx';
import AdminPanel from './components/AdminPanel.jsx';
import AuthModal from './components/AuthModal.jsx';

const SIDE_TABS = [
  { id: 'predict', label: 'Predict', icon: Target },
  { id: 'chat', label: 'Chat', icon: MessageSquare },
  { id: 'ask', label: 'Ask AI', icon: Sparkles },
  { id: 'board', label: 'Board', icon: Trophy },
];

export default function App() {
  const [matches, setMatches] = useState([]);
  const [matchId, setMatchId] = useState('demo');
  const [match, setMatch] = useState(null);
  const [scorecard, setScorecard] = useState(null);
  const [balls, setBalls] = useState([]);
  const [inningsSummaries, setInningsSummaries] = useState([]);
  const [chatMessages, setChatMessages] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [predictions, setPredictions] = useState([]);
  const [simulatorRunning, setSimulatorRunning] = useState(true);
  const [lastFlashSeq, setLastFlashSeq] = useState(null);

  const [wsStatus, setWsStatus] = useState('connecting');
  const [online, setOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [instanceId, setInstanceId] = useState('');
  const [pubsubMode, setPubsubMode] = useState('');
  const [loadError, setLoadError] = useState('');
  const [isCachedView, setIsCachedView] = useState(false);

  const [user, setUser] = useState(() => getStoredAuth().user);
  const [authOpen, setAuthOpen] = useState(false);
  const [scorecardOpen, setScorecardOpen] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);

  const [desktopTab, setDesktopTab] = useState('predict');
  const [mobileTab, setMobileTab] = useState('live');
  const [toasts, setToasts] = useState([]);
  const [notificationsEnabled, setNotificationsEnabled] = useState(() => {
    try { return localStorage.getItem('krikbuzz_wicket_notify') === '1'; } catch { return false; }
  });

  const lastSeqRef = useRef(0);
  const notifyRef = useRef(notificationsEnabled);
  notifyRef.current = notificationsEnabled;

  const pushToast = useCallback((toast) => {
    const id = `${Date.now()}-${Math.random()}`;
    setToasts((prev) => [...prev.slice(-2), { id, ...toast }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  // Online / Offline listeners for PWA banner
  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Validate stored token on mount
  useEffect(() => {
    const { token } = getStoredAuth();
    if (!token) return;
    api.me(token)
      .then((res) => setUser(res.user))
      .catch(() => {
        setStoredAuth('', null);
        setUser(null);
      });
  }, []);

  // Load match list
  useEffect(() => {
    api.listMatches()
      .then((res) => setMatches(res.matches || []))
      .catch(() => {});
  }, [matchId, scorecard?.lastSeq]);

  const refreshPredictions = useCallback(async () => {
    const { token } = getStoredAuth();
    if (!token) {
      setPredictions([]);
      return;
    }
    try {
      const res = await api.getMyPredictions(matchId);
      setPredictions(res.predictions || []);
    } catch {}
  }, [matchId]);

  // Initial load for selected match (with offline cache fallback!)
  useEffect(() => {
    let active = true;
    setLoadError('');
    setIsCachedView(false);
    lastSeqRef.current = 0;

    async function loadMatchState() {
      try {
        const [detailRes, ballsRes, chatRes, lbRes] = await Promise.all([
          api.getMatch(matchId),
          api.getBallsSince(matchId, 0),
          api.getChat(matchId, 50),
          api.getLeaderboard(matchId),
        ]);
        if (!active) return;

        setMatch(detailRes.match);
        setScorecard(detailRes.scorecard);
        setInningsSummaries(detailRes.inningsSummaries || []);
        setSimulatorRunning(Boolean(detailRes.simulatorRunning));
        const loadedBalls = ballsRes.balls || [];
        setBalls(loadedBalls);
        lastSeqRef.current = detailRes.scorecard?.lastSeq || loadedBalls[loadedBalls.length - 1]?.seq || 0;
        setChatMessages(chatRes.messages || []);
        setLeaderboard(lbRes.leaderboard || []);

        cacheOfflineSnapshot(matchId, {
          match: detailRes.match,
          scorecard: detailRes.scorecard,
          balls: loadedBalls.slice(-30),
          inningsSummaries: detailRes.inningsSummaries || [],
        });
      } catch (err) {
        if (!active) return;
        const cached = loadOfflineSnapshot(matchId);
        if (cached) {
          setMatch(cached.match);
          setScorecard(cached.scorecard);
          setBalls(cached.balls || []);
          setInningsSummaries(cached.inningsSummaries || []);
          lastSeqRef.current = cached.scorecard?.lastSeq || 0;
          setIsCachedView(true);
        } else {
          setLoadError(err.message || 'Unable to load match data.');
        }
      }
    }

    loadMatchState();
    refreshPredictions();

    return () => { active = false; };
  }, [matchId, refreshPredictions, user?.id]);

  // Realtime WebSocket subscription with gap-free reconnect replay
  useEffect(() => {
    const client = createMatchWsClient({
      matchId,
      getLastSeq: () => lastSeqRef.current,
      onStatus: (status) => setWsStatus(status),
      onEvent: (msg) => {
        if (msg.type === 'connected' || msg.type === 'snapshot') {
          if (msg.instanceId) setInstanceId(msg.instanceId);
          if (msg.pubsubMode) setPubsubMode(msg.pubsubMode);
          if (msg.scorecard) setScorecard(msg.scorecard);
          if (msg.inningsSummaries) setInningsSummaries(msg.inningsSummaries);
          if (msg.type === 'snapshot' && Array.isArray(msg.recentBalls) && msg.recentBalls.length) {
            setBalls((prev) => {
              const map = new Map(prev.map((b) => [b.seq, b]));
              for (const b of msg.recentBalls) map.set(b.seq, b);
              const merged = [...map.values()].sort((a, b) => a.seq - b.seq);
              lastSeqRef.current = merged[merged.length - 1]?.seq || lastSeqRef.current;
              return merged;
            });
          }
          setIsCachedView(false);
          return;
        }

        if (msg.type === 'ball') {
          const seq = Number(msg.seq);
          if (seq > lastSeqRef.current) lastSeqRef.current = seq;
          setLastFlashSeq(seq);
          setBalls((prev) => {
            if (prev.some((b) => b.seq === seq)) return prev;
            const next = [...prev, msg].sort((a, b) => a.seq - b.seq);
            return next.slice(-200);
          });
          if (msg.scorecard) {
            setScorecard(msg.scorecard);
            cacheOfflineSnapshot(matchId, {
              match,
              scorecard: msg.scorecard,
              inningsSummaries,
            });
          }
          return;
        }

        if (msg.type === 'commentary') {
          setBalls((prev) =>
            prev.map((b) =>
              b.seq === msg.seq
                ? { ...b, commentary: msg.commentary, commentarySource: msg.commentarySource }
                : b
            )
          );
          return;
        }

        if (msg.type === 'wicket') {
          pushToast({ type: 'wicket', title: msg.title, body: msg.body });
          if (
            notifyRef.current &&
            typeof Notification !== 'undefined' &&
            Notification.permission === 'granted'
          ) {
            try {
              new Notification(msg.title, { body: msg.body, icon: '/icon.svg', tag: `wicket-${msg.seq}` });
            } catch {}
          }
          return;
        }

        if (msg.type === 'chat' && msg.message) {
          setChatMessages((prev) => {
            if (prev.some((m) => m.id === msg.message.id)) return prev;
            return [...prev.slice(-99), msg.message];
          });
          return;
        }

        if (msg.type === 'prediction_update') {
          if (Array.isArray(msg.leaderboard)) setLeaderboard(msg.leaderboard);
          refreshPredictions();
          pushToast({
            type: 'info',
            title: `Over ${msg.over} Scored!`,
            body: `Actual: ${msg.actualRuns} runs (${msg.actualBucket} bucket). Leaderboard updated.`,
          });
          return;
        }

        if (msg.type === 'innings_summary' && msg.inningsSummary) {
          setInningsSummaries((prev) => {
            const filtered = prev.filter((s) => s.innings !== msg.inningsSummary.innings);
            return [...filtered, msg.inningsSummary].sort((a, b) => a.innings - b.innings);
          });
          pushToast({
            type: 'info',
            title: `Innings ${msg.inningsSummary.innings} Complete`,
            body: msg.inningsSummary.summary,
          });
          return;
        }

        if (msg.type === 'match_reset') {
          lastSeqRef.current = 0;
          setBalls([]);
          setInningsSummaries([]);
          setPredictions([]);
          setLeaderboard([]);
          pushToast({
            type: 'info',
            title: 'New Match Edition!',
            body: msg.message || 'Starting fresh live innings.',
          });
          api.getMatch(matchId)
            .then((res) => {
              setMatch(res.match);
              setScorecard(res.scorecard);
            })
            .catch(() => {});
        }
      },
    });

    return () => client.close();
  }, [matchId, pushToast, refreshPredictions]);

  async function toggleNotifications() {
    if (notificationsEnabled) {
      setNotificationsEnabled(false);
      localStorage.setItem('krikbuzz_wicket_notify', '0');
      pushToast({ type: 'info', title: 'Wicket alerts muted', body: 'You can re-enable anytime.' });
      return;
    }

    if (typeof Notification === 'undefined') {
      setNotificationsEnabled(true);
      localStorage.setItem('krikbuzz_wicket_notify', '1');
      pushToast({ type: 'info', title: 'In-app wicket alerts ON', body: 'Browser push not supported here.' });
      return;
    }

    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      setNotificationsEnabled(true);
      localStorage.setItem('krikbuzz_wicket_notify', '1');
      pushToast({ type: 'info', title: 'Wicket Push Alerts ON', body: 'You will get notified on every wicket.' });
    } else {
      pushToast({ type: 'info', title: 'Permission declined', body: 'In-app wicket banners remain enabled.' });
    }
  }

  function handleAuthSuccess(token, nextUser) {
    setStoredAuth(token, nextUser);
    setUser(nextUser);
    pushToast({ type: 'info', title: `Signed in as ${nextUser.name}`, body: `Role: ${nextUser.role}` });
  }

  function handleLogout() {
    setStoredAuth('', null);
    setUser(null);
    setPredictions([]);
    setAdminOpen(false);
  }

  const showLiveOnMobile = mobileTab === 'live';

  return (
    <div className="app-shell">
      <Header
        wsStatus={wsStatus}
        online={online}
        instanceId={instanceId}
        pubsubMode={pubsubMode}
        user={user}
        notificationsEnabled={notificationsEnabled}
        onToggleNotifications={toggleNotifications}
        onOpenAuth={() => setAuthOpen(true)}
        onLogout={handleLogout}
        onOpenAdmin={() => setAdminOpen(true)}
      />

      {/* Match Switcher */}
      <nav className="match-strip" aria-label="Available matches">
        {(matches.length ? matches : [{ id: 'demo', title: 'India vs Australia · Live T5' }]).map((m) => (
          <button
            key={m.id}
            type="button"
            className={`match-chip ${matchId === m.id ? 'active' : ''}`}
            onClick={() => setMatchId(m.id)}
          >
            <span className="dot-live" style={{ color: m.id === 'demo' ? '#10b981' : '#38bdf8' }} />
            <span>{m.title}</span>
            {m.scorecard && (
              <span className="tabular" style={{ color: 'var(--text-muted)', fontSize: 11.5 }}>
                {m.scorecard.battingTeam?.short} {m.scorecard.runs}/{m.scorecard.wickets}
              </span>
            )}
          </button>
        ))}
      </nav>

      {/* Offline / Cached PWA Banner */}
      {(!online || isCachedView) && (
        <div style={{ maxWidth: 1360, width: '100%', margin: '8px auto 0', padding: '0 14px' }}>
          <div className="alert alert-warn" role="status">
            <WifiOff size={15} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>
              Offline PWA mode: displaying your last cached scorecard. Live updates will catch up automatically with zero missed balls when you reconnect.
            </span>
          </div>
        </div>
      )}

      {loadError && (
        <div style={{ maxWidth: 1360, width: '100%', margin: '8px auto 0', padding: '0 14px' }}>
          <div className="alert alert-error" role="alert">{loadError}</div>
        </div>
      )}

      <main className="main-grid">
        {/* Main Column: Scoreboard + Ball-by-ball Feed */}
        <div className="col-main">
          <Scoreboard
            match={match}
            scorecard={scorecard}
            inningsSummaries={inningsSummaries}
            lastSeq={lastSeqRef.current}
            onOpenScorecard={() => setScorecardOpen(true)}
          />

          <div className={showLiveOnMobile ? '' : 'mobile-only-hidden'}>
            <BallFeed balls={balls} latestFlashSeq={lastFlashSeq} />
          </div>
        </div>

        {/* Side Column: Predictions, Chat, Ask AI, Leaderboard */}
        <aside className="col-side" aria-label="Interactive match centre">
          <div className="side-tabs" role="tablist" aria-label="Match centre tools">
            {SIDE_TABS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={desktopTab === id}
                className={`side-tab ${desktopTab === id ? 'active' : ''}`}
                onClick={() => setDesktopTab(id)}
              >
                <Icon size={14} />
                {label}
              </button>
            ))}
          </div>

          {/* Desktop selected tab OR Mobile selected tab */}
          <div className={mobileTab === 'predict' ? '' : desktopTab === 'predict' ? 'mobile-only-hidden' : 'panel-hidden'}>
            <PredictionsPanel
              matchId={matchId}
              scorecard={scorecard}
              user={user}
              predictions={predictions}
              onRefreshPredictions={refreshPredictions}
              onRequireAuth={() => setAuthOpen(true)}
            />
          </div>

          <div className={mobileTab === 'chat' ? '' : desktopTab === 'chat' ? 'mobile-only-hidden' : 'panel-hidden'}>
            <ChatPanel
              matchId={matchId}
              messages={chatMessages}
              user={user}
              onRequireAuth={() => setAuthOpen(true)}
            />
          </div>

          <div className={mobileTab === 'ask' ? '' : desktopTab === 'ask' ? 'mobile-only-hidden' : 'panel-hidden'}>
            <AskPanel matchId={matchId} />
          </div>

          <div className={mobileTab === 'board' ? '' : desktopTab === 'board' ? 'mobile-only-hidden' : 'panel-hidden'}>
            <LeaderboardPanel leaderboard={leaderboard} currentUserId={user?.id} />
          </div>
        </aside>
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="mobile-nav" aria-label="Mobile navigation">
        {[
          { id: 'live', label: 'Live', icon: Radio },
          { id: 'predict', label: 'Predict', icon: Target },
          { id: 'chat', label: 'Chat', icon: MessageSquare },
          { id: 'ask', label: 'Ask AI', icon: Sparkles },
          { id: 'board', label: 'Board', icon: Trophy },
        ].map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            className={`mobile-nav-btn ${mobileTab === id ? 'active' : ''}`}
            onClick={() => setMobileTab(id)}
          >
            <Icon size={18} />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      {/* Toast alerts (wickets, over scored, innings summary) */}
      <div className="toast-container" aria-live="assertive">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.type === 'wicket' ? 'wicket' : ''}`}>
            <div style={{ fontWeight: 700, marginBottom: 2 }}>{t.title}</div>
            <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>{t.body}</div>
          </div>
        ))}
      </div>

      <ScorecardDrawer
        open={scorecardOpen}
        match={match}
        scorecard={scorecard}
        inningsSummaries={inningsSummaries}
        onClose={() => setScorecardOpen(false)}
      />

      <AdminPanel
        open={adminOpen}
        matchId={matchId}
        simulatorRunning={simulatorRunning}
        onSimulatorChange={setSimulatorRunning}
        onClose={() => setAdminOpen(false)}
      />

      <AuthModal
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        onAuthSuccess={handleAuthSuccess}
      />
    </div>
  );
}
