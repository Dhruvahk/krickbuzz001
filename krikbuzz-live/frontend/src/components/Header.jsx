import React from 'react';
import { Bell, BellOff, LogIn, LogOut, Shield, Wifi, WifiOff, Server } from 'lucide-react';

export default function Header({
  wsStatus,
  online,
  instanceId,
  pubsubMode,
  user,
  notificationsEnabled,
  onToggleNotifications,
  onOpenAuth,
  onLogout,
  onOpenAdmin,
}) {
  const statusLabel = !online
    ? 'Offline'
    : wsStatus === 'live'
      ? 'Live'
      : wsStatus === 'replaying'
        ? 'Catching up'
        : wsStatus === 'reconnecting'
          ? 'Reconnecting…'
          : 'Connecting…';

  const statusClass = !online ? 'offline' : wsStatus;

  return (
    <header className="topbar" role="banner">
      <div className="topbar-inner">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">KB</div>
          <div>
            <div className="brand-title">Krikbuzz Live</div>
            <div className="brand-sub">Real-time match centre · AI grounded</div>
          </div>
        </div>

        <div className="topbar-actions">
          <span
            className={`status-pill ${statusClass}`}
            role="status"
            aria-live="polite"
            title={`WebSocket status: ${statusLabel}`}
          >
            {!online ? <WifiOff size={13} /> : wsStatus === 'live' ? <span className="dot-live" /> : <Wifi size={13} />}
            {statusLabel}
          </span>

          {instanceId && (
            <span className="instance-tag" title={`Served by ${instanceId} via ${pubsubMode || 'local'} pub/sub`}>
              <Server size={11} />
              {instanceId}{pubsubMode === 'redis' ? ' · Redis' : ''}
            </span>
          )}

          <button
            type="button"
            className={`btn btn-icon ${notificationsEnabled ? 'active' : ''}`}
            onClick={onToggleNotifications}
            aria-label={notificationsEnabled ? 'Disable wicket push notifications' : 'Enable wicket push notifications'}
            title={notificationsEnabled ? 'Wicket alerts ON' : 'Enable wicket alerts'}
          >
            {notificationsEnabled ? <Bell size={16} /> : <BellOff size={16} />}
          </button>

          {user ? (
            <>
              {user.role === 'admin' && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={onOpenAdmin}
                  aria-label="Open admin simulator panel"
                >
                  <Shield size={14} />
                  Admin
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm"
                onClick={onLogout}
                title={`Signed in as ${user.email} (${user.role})`}
                aria-label="Sign out"
              >
                <span style={{ maxWidth: 110, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {user.name}
                </span>
                <LogOut size={14} />
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-primary btn-sm" onClick={onOpenAuth}>
              <LogIn size={14} />
              Sign In
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
