import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, ChevronRight, RefreshCw, FileText, Zap } from 'lucide-react';
import { api } from '../api/client';
import { format } from 'date-fns';
import './IncidentDetail.css';

const STATUS_FLOW = ['OPEN', 'INVESTIGATING', 'RESOLVED', 'CLOSED'];

function SignalRow({ signal }) {
  const sevColor = { P0: 'var(--p0)', P1: 'var(--p1)', P2: 'var(--p2)', P3: 'var(--p3)' };
  return (
    <div className="signal-row">
      <span className="signal-type" style={{ color: sevColor[signal.severity] || 'var(--text-secondary)' }}>
        {signal.signalType}
      </span>
      <span className="signal-component">{signal.componentId}</span>
      <span className="signal-message">{signal.message}</span>
      <span className="signal-time">{format(new Date(signal.timestamp), 'HH:mm:ss.SSS')}</span>
    </div>
  );
}

export default function IncidentDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [rca, setRca] = useState(null);
  const [loading, setLoading] = useState(true);
  const [transitioning, setTransitioning] = useState(false);
  const [error, setError] = useState('');

  const fetch = async () => {
    setLoading(true);
    try {
      const [d, r] = await Promise.allSettled([api.getWorkItem(id), api.getRca(id)]);
      if (d.status === 'fulfilled') setData(d.value);
      if (r.status === 'fulfilled') setRca(r.value);
      setError('');
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetch(); }, [id]);

  const transition = async (newStatus) => {
    if (newStatus === 'CLOSED' && !rca) {
      return navigate(`/incidents/${id}/rca`);
    }
    setTransitioning(true);
    try {
      await api.updateStatus(id, newStatus);
      await fetch();
    } catch (e) {
      setError(e.message);
    } finally {
      setTransitioning(false);
    }
  };

  if (loading) return <div className="loading-spinner"><RefreshCw size={16} className="animate-pulse" /> Loading...</div>;
  if (!data) return <div className="error-banner">Incident not found</div>;

  const { workItem, signals } = data;
  const currentIdx = STATUS_FLOW.indexOf(workItem.status);
  const nextStatus = STATUS_FLOW[currentIdx + 1];

  return (
    <div>
      <div className="detail-header">
        <button className="btn btn-ghost btn-sm" onClick={() => navigate(-1)}>
          <ArrowLeft size={13} /> Back
        </button>
        <span className={`badge badge-${workItem.severity.toLowerCase()}`}>{workItem.severity}</span>
        <h1 className="page-title" style={{ margin: 0 }}>{workItem.title}</h1>
      </div>

      {error && <div className="error-banner">{error}</div>}

      {/* Status progression */}
      <div className="status-flow card">
        {STATUS_FLOW.map((s, i) => (
          <React.Fragment key={s}>
            <div className={`flow-step ${workItem.status === s ? 'active' : ''} ${i < currentIdx ? 'done' : ''}`}>
              <div className="flow-dot" />
              <span>{s}</span>
            </div>
            {i < STATUS_FLOW.length - 1 && <ChevronRight size={14} className="flow-arrow" />}
          </React.Fragment>
        ))}
        {nextStatus && (
          <button
            className="btn btn-primary btn-sm"
            style={{ marginLeft: 'auto' }}
            disabled={transitioning}
            onClick={() => transition(nextStatus)}
          >
            {transitioning ? '...' : nextStatus === 'CLOSED' && !rca ? '+ Submit RCA & Close' : `→ ${nextStatus}`}
          </button>
        )}
      </div>

      <div className="detail-grid">
        {/* Metadata */}
        <div className="card">
          <h3 className="section-title">Incident Metadata</h3>
          <div className="meta-grid">
            {[
              ['Component', workItem.component_id],
              ['Status', workItem.status],
              ['Severity', workItem.severity],
              ['Signal Count', workItem.signal_count],
              ['Created', format(new Date(workItem.created_at), 'MMM d, HH:mm:ss')],
              ['Updated', format(new Date(workItem.updated_at), 'MMM d, HH:mm:ss')],
              workItem.resolved_at && ['Resolved', format(new Date(workItem.resolved_at), 'MMM d, HH:mm:ss')],
              workItem.closed_at && ['Closed', format(new Date(workItem.closed_at), 'MMM d, HH:mm:ss')],
            ].filter(Boolean).map(([k, v]) => (
              <div key={k} className="meta-row">
                <span className="meta-key">{k}</span>
                <span className="meta-value mono">{v}</span>
              </div>
            ))}
          </div>

          {rca && (
            <div className="rca-summary">
              <div className="rca-header">
                <FileText size={14} /> RCA Completed — MTTR: {Math.round(rca.mttr_seconds / 60)}m
              </div>
              <div className="meta-grid" style={{ marginTop: 8 }}>
                <div className="meta-row"><span className="meta-key">Category</span><span className="meta-value">{rca.root_cause_category}</span></div>
                <div className="meta-row"><span className="meta-key">Fix</span><span className="meta-value">{rca.fix_applied}</span></div>
                <div className="meta-row"><span className="meta-key">Prevention</span><span className="meta-value">{rca.prevention_steps}</span></div>
              </div>
            </div>
          )}

          {workItem.status === 'RESOLVED' && !rca && (
            <button className="btn btn-primary" style={{ marginTop: 16, width: '100%' }} onClick={() => navigate(`/incidents/${id}/rca`)}>
              <FileText size={13} /> Submit Root Cause Analysis
            </button>
          )}
        </div>

        {/* Raw Signals Feed */}
        <div className="card signals-card">
          <div className="signals-header">
            <h3 className="section-title">
              <Zap size={14} style={{ color: 'var(--accent)' }} /> Raw Signals ({signals?.length || 0})
            </h3>
          </div>
          <div className="signals-list">
            {(signals || []).length === 0 ? (
              <div className="empty-state" style={{ padding: '24px' }}>No signals yet</div>
            ) : (
              (signals || []).map((s) => <SignalRow key={s._id} signal={s} />)
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
