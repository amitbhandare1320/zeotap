import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { useWebSocket } from '../hooks/useWebSocket';
import { formatDistanceToNow } from 'date-fns';

const SEVERITY_ORDER = { P0: 0, P1: 1, P2: 2, P3: 3 };

export function Dashboard() {
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [filter, setFilter] = useState({ status: '', severity: '' });

  const load = useCallback(async () => {
    try {
      const d = await api.getDashboard();
      setData(d);
      setError(null);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // Auto-refresh every 30s
  useEffect(() => {
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [load]);

  useWebSocket(useCallback((msg) => {
    if (msg.type === 'CREATED' || msg.type === 'UPDATED') {
      load(); // Refresh dashboard on any WI change
    }
  }, [load]));

  const incidents = data?.active_incidents || [];
  const stats = data?.stats || {};

  const filtered = incidents.filter(i => {
    if (filter.status && i.status !== filter.status) return false;
    if (filter.severity && i.severity !== filter.severity) return false;
    return true;
  }).sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9));

  if (loading) return <div style={styles.loading}>Loading incidents...</div>;

  return (
    <div style={styles.page}>
      {/* Stats Bar */}
      <div style={styles.statsBar}>
        <StatCard label="TOTAL" value={stats.total || 0} color="var(--text-primary)" />
        <StatCard label="OPEN" value={stats.open || 0} color="var(--open)" />
        <StatCard label="INVESTIGATING" value={stats.investigating || 0} color="var(--investigating)" />
        <StatCard label="RESOLVED" value={stats.resolved || 0} color="var(--resolved)" />
        <div style={styles.statDivider} />
        <StatCard label="P0" value={stats.p0 || 0} color="var(--p0)" critical={stats.p0 > 0} />
        <StatCard label="P1" value={stats.p1 || 0} color="var(--p1)" />
      </div>

      {/* Filters + header */}
      <div style={styles.header}>
        <div style={styles.headerLeft}>
          <h1 style={styles.title}>ACTIVE INCIDENTS</h1>
          <span style={styles.count}>{filtered.length} items</span>
        </div>
        <div style={styles.filters}>
          <select
            style={styles.select}
            value={filter.status}
            onChange={e => setFilter(f => ({ ...f, status: e.target.value }))}
          >
            <option value="">All Status</option>
            <option value="OPEN">OPEN</option>
            <option value="INVESTIGATING">INVESTIGATING</option>
            <option value="RESOLVED">RESOLVED</option>
          </select>
          <select
            style={styles.select}
            value={filter.severity}
            onChange={e => setFilter(f => ({ ...f, severity: e.target.value }))}
          >
            <option value="">All Severity</option>
            <option value="P0">P0</option>
            <option value="P1">P1</option>
            <option value="P2">P2</option>
            <option value="P3">P3</option>
          </select>
          <button style={styles.refreshBtn} onClick={load}>↻ REFRESH</button>
        </div>
      </div>

      {error && <div style={styles.error}>{error}</div>}

      {/* Incident table */}
      <div style={styles.tableWrap}>
        <table style={styles.table}>
          <thead>
            <tr style={styles.thead}>
              <th style={styles.th}>SEVERITY</th>
              <th style={styles.th}>COMPONENT</th>
              <th style={styles.th}>STATUS</th>
              <th style={styles.th}>SIGNALS</th>
              <th style={styles.th}>AGE</th>
              <th style={styles.th}>ID</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr><td colSpan={6} style={styles.empty}>No incidents found</td></tr>
            ) : filtered.map(incident => (
              <IncidentRow key={incident.id} incident={incident} onClick={() => navigate(`/incidents/${incident.id}`)} />
            ))}
          </tbody>
        </table>
      </div>

      {data?.refreshed_at && (
        <div style={styles.lastRefresh}>
          Last refreshed: {new Date(data.refreshed_at).toLocaleTimeString()}
        </div>
      )}
    </div>
  );
}

function StatCard({ label, value, color, critical }) {
  return (
    <div style={{ ...styles.statCard, ...(critical ? styles.statCardCritical : {}) }}>
      <span style={{ ...styles.statValue, color }}>{value}</span>
      <span style={styles.statLabel}>{label}</span>
    </div>
  );
}

function IncidentRow({ incident, onClick }) {
  const sev = incident.severity?.toLowerCase();
  const sts = incident.status?.toLowerCase();
  const age = incident.created_at
    ? formatDistanceToNow(new Date(incident.created_at), { addSuffix: false })
    : '—';

  return (
    <tr style={styles.tr} onClick={onClick}>
      <td style={styles.td}>
        <span className={`badge badge-${sev}`}>{incident.severity}</span>
        {incident.severity === 'P0' && <span style={styles.p0Pulse} />}
      </td>
      <td style={{ ...styles.td, fontWeight: 500 }}>{incident.component_id}</td>
      <td style={styles.td}>
        <span className={`badge badge-${sts}`}>{incident.status}</span>
      </td>
      <td style={{ ...styles.td, color: 'var(--text-secondary)' }}>{incident.signal_count}</td>
      <td style={{ ...styles.td, color: 'var(--text-secondary)' }}>{age}</td>
      <td style={{ ...styles.td, color: 'var(--text-muted)', fontSize: 11 }}>
        {incident.id?.slice(0, 8)}…
      </td>
    </tr>
  );
}

const styles = {
  page: { padding: 24, display: 'flex', flexDirection: 'column', gap: 16, height: '100%', overflow: 'auto' },
  loading: { padding: 48, textAlign: 'center', color: 'var(--text-secondary)' },
  statsBar: {
    display: 'flex', gap: 1, background: 'var(--border)',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius)',
    overflow: 'hidden',
  },
  statCard: {
    display: 'flex', flexDirection: 'column', alignItems: 'center',
    padding: '12px 20px', background: 'var(--bg-surface)',
    flex: 1, gap: 2,
  },
  statCardCritical: { background: 'rgba(255,59,59,0.06)' },
  statValue: { fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 800, lineHeight: 1 },
  statLabel: { fontSize: 9, letterSpacing: '0.12em', color: 'var(--text-muted)', fontWeight: 600 },
  statDivider: { width: 1, background: 'var(--border-bright)', flexShrink: 0 },
  header: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' },
  headerLeft: { display: 'flex', alignItems: 'baseline', gap: 12 },
  title: { fontFamily: 'var(--font-display)', fontSize: 14, fontWeight: 700, letterSpacing: '0.12em', color: 'var(--text-primary)' },
  count: { fontSize: 11, color: 'var(--text-muted)' },
  filters: { display: 'flex', gap: 8 },
  select: { width: 'auto', padding: '5px 10px', fontSize: 11, height: 32 },
  refreshBtn: {
    padding: '5px 14px', fontSize: 11, fontWeight: 600, letterSpacing: '0.06em',
    background: 'var(--bg-elevated)', border: '1px solid var(--border-bright)',
    color: 'var(--text-secondary)', borderRadius: 4,
    '&:hover': { borderColor: 'var(--accent)', color: 'var(--accent)' },
  },
  error: {
    padding: '10px 16px',
    background: 'rgba(255,59,59,0.1)', border: '1px solid rgba(255,59,59,0.3)',
    color: '#ff7b7b', borderRadius: 6, fontSize: 12,
  },
  tableWrap: { flex: 1, overflow: 'auto', border: '1px solid var(--border)', borderRadius: 'var(--radius)' },
  table: { width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' },
  thead: { background: 'var(--bg-surface)', position: 'sticky', top: 0, zIndex: 1 },
  th: {
    padding: '10px 16px', textAlign: 'left',
    fontSize: 10, fontWeight: 700, letterSpacing: '0.12em',
    color: 'var(--text-muted)', borderBottom: '1px solid var(--border)',
  },
  tr: {
    cursor: 'pointer', borderBottom: '1px solid var(--border)',
    transition: 'background 0.1s',
    '&:hover': { background: 'var(--bg-hover)' },
  },
  td: { padding: '12px 16px', fontSize: 12 },
  empty: { padding: '32px 16px', textAlign: 'center', color: 'var(--text-muted)' },
  lastRefresh: { fontSize: 10, color: 'var(--text-muted)', textAlign: 'right' },
  p0Pulse: {
    display: 'inline-block', width: 6, height: 6, borderRadius: '50%',
    background: 'var(--p0)', marginLeft: 6,
    animation: 'pulse-dot 1s infinite',
  },
};
