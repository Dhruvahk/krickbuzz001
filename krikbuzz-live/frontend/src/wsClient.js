/**
 * Reconnecting WebSocket client that tracks `lastSeq` and requests
 * exact gap-free replay via `/ws?matchId=<id>&since=<seq>` on every reconnect.
 */
export function createMatchWsClient({ matchId, getLastSeq, onEvent, onStatus }) {
  let ws = null;
  let closedByCaller = false;
  let reconnectAttempts = 0;
  let reconnectTimer = null;
  let hasConnectedOnce = false;

  function buildWsUrl() {
    const custom = import.meta.env.VITE_WS_URL;
    if (custom) {
      const base = custom.replace(/\/$/, '');
      const since = getLastSeq();
      return hasConnectedOnce
        ? `${base}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`
        : `${base}/ws?matchId=${encodeURIComponent(matchId)}`;
    }
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const host = window.location.host;
    const since = getLastSeq();
    return hasConnectedOnce
      ? `${proto}//${host}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`
      : `${proto}//${host}/ws?matchId=${encodeURIComponent(matchId)}`;
  }

  function scheduleReconnect() {
    if (closedByCaller) return;
    reconnectAttempts += 1;
    const delayMs = Math.min(8000, 600 * Math.pow(1.6, reconnectAttempts - 1));
    onStatus?.('reconnecting', { attempt: reconnectAttempts, delayMs });
    reconnectTimer = setTimeout(connect, delayMs);
  }

  function connect() {
    if (closedByCaller) return;
    onStatus?.(hasConnectedOnce ? 'reconnecting' : 'connecting', { attempt: reconnectAttempts });

    try {
      ws = new WebSocket(buildWsUrl());
    } catch {
      scheduleReconnect();
      return;
    }

    ws.onopen = () => {
      const isReconnect = hasConnectedOnce;
      hasConnectedOnce = true;
      reconnectAttempts = 0;
      onStatus?.(isReconnect ? 'replaying' : 'live', { attempt: 0 });
      if (isReconnect) {
        setTimeout(() => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            onStatus?.('live', { attempt: 0 });
          }
        }, 450);
      }
    };

    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        onEvent?.(msg);
      } catch {
        // Ignore malformed frame
      }
    };

    ws.onerror = () => {
      try { ws?.close(); } catch {}
    };

    ws.onclose = () => {
      if (!closedByCaller) {
        scheduleReconnect();
      }
    };
  }

  function handleOnline() {
    if (!closedByCaller && (!ws || ws.readyState !== WebSocket.OPEN)) {
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectAttempts = 0;
      connect();
    }
  }

  window.addEventListener('online', handleOnline);
  connect();

  return {
    close() {
      closedByCaller = true;
      window.removeEventListener('online', handleOnline);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (ws) {
        try { ws.close(); } catch {}
      }
    },
    reconnectNow() {
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectAttempts = 0;
      try { ws?.close(); } catch {}
    },
  };
}
