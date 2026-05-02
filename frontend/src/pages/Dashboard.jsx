import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { RefreshCw, Filter, AlertCircle, Clock, CheckCircle, XCircle, Activity, Cpu } from 'lucide-react';
import { api } from '../api/client';
import { useWebSocket } from '../hooks/useWebSocket';
import { formatDistanceToNow } from 'date-fns';
import './Dashboard.css';

const SEV_ORDER = { P0: 0, P1: 1, P2: 2, P3: 3 };

function SeverityBadge({ severity }) {
  return <span className={`badge badge-${severity.toLowerCase()}`}>{severity}</span>;
}

function StatusIcon({ status }) {
  const map = {
    OPEN: <AlertCircle size={14} className="status-open" />,
    INVESTIGATING: <Clock size={14} className="status-investigating" />,
    RESOLVED: <CheckCircle size={14} className="status-resolved" />,
    CLOSED: <XCircle size={14} className="status-closed" />,
  };
  return map[status] || null;
}

function StatCard({ label, value, color, icon: Icon }) {
  return (
    <div className="stat-card">
      <div className="stat-icon" style={{ color }}><Icon size={18} /></div>
      <div>
        <div className="stat-value" style={{ color }}>{value}</div>
        <div className="stat-label">{label}</div>
      </div>
    </div>
  );
}

export default function Dashboard() {
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState({ status: '', severity: '' });
  const [metrics, setMetrics] = useState(null);
  const navigate = useNavigate();

  const fetchItems = useCallback(async () => {
    try {
      const data = await api.getWorkItems({ status: filter.status, severity: filter.severity, limit: 100 });
      setItems(data.items || []);
      setTotal(data.total || 0);
      setError('');
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [filter]);

  const fetchMetrics = useCallback(async () => {
    try {
      const m = await api.getMetrics();
      setMetrics(m);
    } catch {}
  }, []);

  useEffect(() => { fetchItems(); }, [fetchItems]);
  useEffect(() => {
    fetchMetrics();
    const t = setInterval(fetchMetrics, 5000);
    return () => clearInterval(t);
  }, [fetchMetrics]);

  // Real-time updates via WebSocket
  useWebSocket(useCallback((msg) => {
    if (msg.type === 'NEW_SIGNAL') {
      fetchItems();
    }
  }, [fetchItems]));

  const counts = items.reduce((acc, i) => {
    acc[i.status] = (acc[i.status] || 0) + 1;
    return acc;
  }, {});

  return (
    <div>
      <div className="page-header">
        <div className="header-row">
          <div>
            <h1 className="page-title">Incident Dashboard</h1>
            <p className="page-subtitle">Real-time monitoring across your distributed stack</p>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={fetchItems}>
            <RefreshCw size={13} /> Refresh
          </button>
        </div>
      </div>

      {/* Stats Row */}
      <div className="stats-row">
        <StatCard label="Open" value={counts.OPEN || 0} color="var(--p0)" icon={AlertCircle} />
        <StatCard label="Investigating" value={counts.INVESTIGATING || 0} color="var(--p1)" icon={Clock} />
        <StatCard label="Resolved" value={counts.RESOLVED || 0} color="var(--p2)" icon={CheckCircle} />
        <StatCard label="Closed" value={counts.CLOSED || 0} color="var(--p3)" icon={XCircle} />
        {metrics && (
          <StatCard label="Signals/sec" value={metrics.signalsPerSec} color="var(--accent)" icon={Activity} />
        )}
        {metrics && (
          <StatCard label="Buffer" value={`${metrics.bufferSize}`} color="var(--text-secondary)" icon={Cpu} />
        )}
      </div>

      {/* Filters */}
      <div className="filters-row card" style={{ marginBottom: 20 }}>
        <Filter size={14} className="filter-icon" />
        <select className="form-control filter-select" value={filter.status} onChange={e => setFilter(f => ({ ...f, status: e.target.value }))}>
          <option value="">All Statuses</option>
          {['OPEN','INVESTIGATING','RESOLVED','CLOSED'].map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        <select className="form-control filter-select" value={filter.severity} onChange={e => setFilter(f => ({ ...f, severity: e.target.value }))}>
          <option value="">All Severities</option>
          {['P0','P1','P2','P3'].map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        <span className="total-count">{total} total</span>
      </div>

      {error && <div className="error-banner">{error}</div>}

      {/* Incident Table */}
      {loading ? (
        <div className="loading-spinner"><RefreshCw size={16} className="animate-pulse" /> Loading incidents...</div>
      ) : (
        <div className="incidents-table card">
          {items.length === 0 ? (
            <div className="empty-state">
              <CheckCircle size={32} style={{ color: 'var(--text-muted)' }} />
              <p>No incidents found</p>
            </div>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Severity</th>
                  <th>Component</th>
                  <th>Title</th>
                  <th>Status</th>
                  <th>Signals</th>
                  <th>Age</th>
                  <th>MTTR</th>
                </tr>
              </thead>
              <tbody>
                {items.map(item => (
                  <tr key={item.id} className="table-row" onClick={() => navigate(`/incidents/${item.id}`)}>
                    <td><SeverityBadge severity={item.severity} /></td>
                    <td><span className="mono-text">{item.component_id}</span></td>
                    <td className="title-cell">{item.title}</td>
                    <td>
                      <div className="status-cell">
                        <StatusIcon status={item.status} />
                        <span className={`status-${item.status.toLowerCase()}`}>{item.status}</span>
                      </div>
                    </td>
                    <td><span className="mono-text signal-count">{item.signal_count}</span></td>
                    <td className="muted-text">{formatDistanceToNow(new Date(item.created_at), { addSuffix: true })}</td>
                    <td className="muted-text">{item.mttr_seconds ? `${Math.round(item.mttr_seconds / 60)}m` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}
