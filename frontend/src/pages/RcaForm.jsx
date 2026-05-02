import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { ArrowLeft, Send, Clock, CheckCircle } from 'lucide-react';
import { api } from '../api/client';
import './RcaForm.css';

const ROOT_CAUSE_CATEGORIES = [
  'INFRASTRUCTURE', 'CODE_BUG', 'CONFIGURATION', 'DEPENDENCY',
  'CAPACITY', 'SECURITY', 'HUMAN_ERROR', 'UNKNOWN'
];

export default function RcaForm() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [workItem, setWorkItem] = useState(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    incidentStart: '',
    incidentEnd: '',
    rootCauseCategory: '',
    fixApplied: '',
    preventionSteps: '',
    submittedBy: '',
  });

  useEffect(() => {
    api.getWorkItem(id).then(d => {
      setWorkItem(d.workItem);
      // Pre-fill start time
      setForm(f => ({ ...f, incidentStart: d.workItem.created_at?.slice(0, 16) || '' }));
      setLoading(false);
    }).catch(() => setLoading(false));
  }, [id]);

  const set = (key) => (e) => setForm(f => ({ ...f, [key]: e.target.value }));

  const handleSubmit = async () => {
    if (!form.rootCauseCategory || !form.incidentStart || !form.incidentEnd || !form.fixApplied || !form.preventionSteps) {
      return setError('All fields are required');
    }
    setSubmitting(true);
    setError('');
    try {
      await api.submitRca({
        workItemId: id,
        incidentStart: new Date(form.incidentStart).toISOString(),
        incidentEnd: new Date(form.incidentEnd).toISOString(),
        rootCauseCategory: form.rootCauseCategory,
        fixApplied: form.fixApplied,
        preventionSteps: form.preventionSteps,
        submittedBy: form.submittedBy || 'anonymous',
      });
      // Auto-close the work item
      await api.updateStatus(id, 'CLOSED').catch(() => {});
      setSubmitted(true);
    } catch (e) {
      setError(e.message);
    } finally {
      setSubmitting(false);
    }
  };

  const mttrPreview = form.incidentStart && form.incidentEnd
    ? Math.round((new Date(form.incidentEnd) - new Date(form.incidentStart)) / 60000)
    : null;

  if (loading) return <div className="loading-spinner">Loading...</div>;

  if (submitted) {
    return (
      <div className="rca-success">
        <CheckCircle size={48} style={{ color: 'var(--p3)' }} />
        <h2>RCA Submitted</h2>
        <p>The incident has been closed. {mttrPreview !== null && `MTTR: ${mttrPreview} minutes`}</p>
        <button className="btn btn-primary" onClick={() => navigate(`/incidents/${id}`)}>
          View Incident
        </button>
      </div>
    );
  }

  return (
    <div>
      <div className="detail-header" style={{ marginBottom: 24 }}>
        <button className="btn btn-ghost btn-sm" onClick={() => navigate(-1)}>
          <ArrowLeft size={13} /> Back
        </button>
        <h1 className="page-title" style={{ margin: 0 }}>Root Cause Analysis</h1>
        {workItem && <span className={`badge badge-${workItem.severity.toLowerCase()}`}>{workItem.severity}</span>}
      </div>

      {workItem && (
        <div className="card" style={{ marginBottom: 20, padding: '14px 20px', display: 'flex', alignItems: 'center', gap: 16 }}>
          <span className="mono-text" style={{ color: 'var(--text-secondary)' }}>{workItem.component_id}</span>
          <span style={{ color: 'var(--text-muted)' }}>—</span>
          <span style={{ fontSize: 13 }}>{workItem.title}</span>
        </div>
      )}

      {error && <div className="error-banner">{error}</div>}

      <div className="rca-form-grid">
        <div className="card rca-form-card">
          <h3 className="section-title">Incident Timeline</h3>

          <div className="form-group">
            <label className="form-label">Incident Start</label>
            <input type="datetime-local" className="form-control" value={form.incidentStart} onChange={set('incidentStart')} />
          </div>
          <div className="form-group">
            <label className="form-label">Incident End (Resolution)</label>
            <input type="datetime-local" className="form-control" value={form.incidentEnd} onChange={set('incidentEnd')} />
          </div>

          {mttrPreview !== null && (
            <div className="mttr-preview">
              <Clock size={13} />
              Calculated MTTR: <strong>{mttrPreview >= 60 ? `${Math.floor(mttrPreview/60)}h ${mttrPreview%60}m` : `${mttrPreview} min`}</strong>
            </div>
          )}

          <div className="form-group" style={{ marginTop: 24 }}>
            <label className="form-label">Submitted By</label>
            <input type="text" className="form-control" placeholder="Your name or team" value={form.submittedBy} onChange={set('submittedBy')} />
          </div>
        </div>

        <div className="card rca-form-card">
          <h3 className="section-title">Analysis</h3>

          <div className="form-group">
            <label className="form-label">Root Cause Category</label>
            <select className="form-control" value={form.rootCauseCategory} onChange={set('rootCauseCategory')}>
              <option value="">Select a category...</option>
              {ROOT_CAUSE_CATEGORIES.map(c => (
                <option key={c} value={c}>{c.replace('_', ' ')}</option>
              ))}
            </select>
          </div>

          <div className="form-group">
            <label className="form-label">Fix Applied</label>
            <textarea
              className="form-control"
              rows={4}
              placeholder="Describe the fix or mitigation steps taken to resolve the incident..."
              value={form.fixApplied}
              onChange={set('fixApplied')}
            />
            <span className="char-hint">{form.fixApplied.length} chars (min 10)</span>
          </div>

          <div className="form-group">
            <label className="form-label">Prevention Steps</label>
            <textarea
              className="form-control"
              rows={4}
              placeholder="What will be done to prevent this from happening again?..."
              value={form.preventionSteps}
              onChange={set('preventionSteps')}
            />
            <span className="char-hint">{form.preventionSteps.length} chars (min 10)</span>
          </div>

          <button className="btn btn-primary" style={{ width: '100%', marginTop: 8 }} onClick={handleSubmit} disabled={submitting}>
            <Send size={13} /> {submitting ? 'Submitting...' : 'Submit RCA & Close Incident'}
          </button>
        </div>
      </div>
    </div>
  );
}
