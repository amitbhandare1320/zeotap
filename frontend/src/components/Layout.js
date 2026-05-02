import React, { useState, useEffect } from 'react';
import { Outlet, NavLink, useNavigate } from 'react-router-dom';
import { useWebSocket } from '../hooks/useWebSocket';
import { api } from '../api/client';

export function Layout() {
  const navigate = useNavigate();
  const [toast, setToast] = useState(null);
  const [health, setHealth] = useState(null);

  const { connected } = useWebSocket((msg) => {
    if (msg.type === 'CREATED') {
      showToast(`🚨 New incident: ${msg.data.component_id} [${msg.data.severity}]`, 'critical');
    } else if (msg.type === 'UPDATED') {
      showToast(`🔄 Updated: ${msg.data.component_id} → ${msg.data.status}`, 'info');
    }
  });

  useEffect(() => {
    api.getHealth().then(setHealth).catch(() => {});
    const t = setInterval(() => api.getHealth().then(setHealth).catch(() => {}), 30000);
    return () => clearInterval(t);
  }, []);

  const showToast = (msg, type = 'info') => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 4000);
  };

  return (
    <div style={styles.root}>
      <nav style={styles.nav}>
        <div style={styles.navLeft}>
          <span style={styles.logo}>
            <span style={styles.logoBracket}>[</span>
            <span style={styles.logoText}>IMS</span>
            <span style={styles.logoBracket}>]</span>
          </span>
          <span style={styles.navSubtitle}>INCIDENT MANAGEMENT SYSTEM</span>
        </div>

        <div style={styles.navLinks}>
          <NavLink
            to="/dashboard"
            style={({ isActive }) => ({ ...styles.navLink, ...(isActive ? styles.navLinkActive : {}) })}
          >
            DASHBOARD
          </NavLink>
        </div>

        <div style={styles.navRight}>
          {/* Health indicators */}
          {health && (
            <div style={styles.healthRow}>
              {['postgres', 'mongodb', 'redis'].map(db => (
                <div key={db} style={styles.healthDot} title={db}>
                  <div style={{
                    ...styles.dot,
                    background: health.checks?.[db] === 'healthy' ? '#10b981' : '#ff3b3b',
                    animation: health.checks?.[db] === 'healthy' ? 'pulse-dot 2s infinite' : 'none',
                  }} />
                  <span style={styles.dotLabel}>{db.slice(0, 2).toUpperCase()}</span>
                </div>
              ))}
            </div>
          )}
          <div style={{ ...styles.wsStatus, color: connected ? '#10b981' : '#ff3b3b' }}>
            <div style={{
              width: 6, height: 6, borderRadius: '50%',
              background: connected ? '#10b981' : '#ff3b3b',
              animation: connected ? 'pulse-dot 2s infinite' : 'none',
            }} />
            {connected ? 'LIVE' : 'OFFLINE'}
          </div>
        </div>
      </nav>

      <main style={styles.main}>
        <Outlet />
      </main>

      {toast && (
        <div style={{ ...styles.toast, ...(toast.type === 'critical' ? styles.toastCritical : styles.toastInfo) }}>
          {toast.msg}
        </div>
      )}
    </div>
  );
}

const styles = {
  root: { display: 'flex', flexDirection: 'column', height: '100vh', overflow: 'hidden' },
  nav: {
    display: 'flex', alignItems: 'center', gap: 24,
    padding: '0 24px', height: 52,
    background: 'var(--bg-surface)',
    borderBottom: '1px solid var(--border)',
    flexShrink: 0,
    position: 'relative',
    zIndex: 10,
  },
  navLeft: { display: 'flex', alignItems: 'center', gap: 12 },
  logo: { fontFamily: 'var(--font-mono)', fontWeight: 700, fontSize: 16, letterSpacing: '0.1em' },
  logoBracket: { color: 'var(--accent)', opacity: 0.8 },
  logoText: { color: 'var(--text-primary)' },
  navSubtitle: { color: 'var(--text-muted)', fontSize: 10, letterSpacing: '0.15em', display: 'none' },
  navLinks: { display: 'flex', gap: 4 },
  navLink: {
    padding: '4px 12px', borderRadius: 4, fontSize: 11, fontWeight: 600,
    letterSpacing: '0.08em', color: 'var(--text-secondary)',
    textDecoration: 'none', transition: 'all 0.15s',
    border: '1px solid transparent',
  },
  navLinkActive: {
    color: 'var(--accent)',
    background: 'rgba(0,212,255,0.08)',
    border: '1px solid rgba(0,212,255,0.2)',
  },
  navRight: { marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 16 },
  healthRow: { display: 'flex', gap: 8 },
  healthDot: { display: 'flex', alignItems: 'center', gap: 4 },
  dot: { width: 6, height: 6, borderRadius: '50%' },
  dotLabel: { fontSize: 9, color: 'var(--text-muted)', letterSpacing: '0.05em' },
  wsStatus: {
    display: 'flex', alignItems: 'center', gap: 6,
    fontSize: 10, fontWeight: 600, letterSpacing: '0.08em',
    fontFamily: 'var(--font-mono)',
  },
  main: { flex: 1, overflow: 'auto', background: 'var(--bg-void)' },
  toast: {
    position: 'fixed', bottom: 24, right: 24,
    padding: '10px 16px', borderRadius: 6,
    fontFamily: 'var(--font-mono)', fontSize: 12,
    zIndex: 1000, maxWidth: 380,
    animation: 'slide-in 0.2s ease',
    boxShadow: '0 8px 32px rgba(0,0,0,0.5)',
  },
  toastCritical: {
    background: 'rgba(255,59,59,0.15)',
    border: '1px solid rgba(255,59,59,0.4)',
    color: '#ff7b7b',
  },
  toastInfo: {
    background: 'rgba(0,212,255,0.1)',
    border: '1px solid rgba(0,212,255,0.3)',
    color: 'var(--accent)',
  },
};
