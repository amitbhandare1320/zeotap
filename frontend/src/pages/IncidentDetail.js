import React, { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { formatDistanceToNow, format } from 'date-fns';

const STATE_TRANSITIONS = {
  OPEN: ['INVESTIGATING'],
  INVESTIGATING: ['RESOLVED', 'OPEN'],
  RESOLVED: ['CLOSED', 'INVESTIGATING'],
  CLOSED: [],
};

const ROOT_CAUSE_CATEGORIES = [
  'INFRASTRUCTURE', 'APPLICATION', 'DATABASE',
  'NETWORK', 'CONFIGURATION', 'EXTERNAL_DEPENDENCY', 'HUMAN_ERROR', 'UNKNOWN',
];

export function IncidentDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [incident, setIncident] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [transitioning, setTransitioning] = useState(false);
  const [activeTab, setActiveTab] = useState('signals');
  const [rcaForm, setRcaForm] = useState({
    incident_start: '',
    incident_end: '',
    root_cause_category: '',
    fix_applied: '',
    prevention_steps: '',
  });
  const [rcaErrors, setRcaErrors] = useState({});

  const load = useCallback(async () => {
    try {
      const d = await api.getWorkItem(id);
      setIncident(d);
      // Pre-fill RCA dates if we have them
      if (d.incident_start) setRcaForm(f => ({ ...f, incident_start: d.incident_start?.slice(0, 16) || '' }));
      if (d.incident_end) setRcaForm(f => ({ ...f, incident_end: d.incident_end?.slice(0, 16) || '' }));
      if (d.root_cause_category) setRcaForm(f => ({ ...f, ...d }));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  const handleTransition = async (targetStatus) => {
    setTransitioning(true);
    try {
      let rca = null;
      if (targetStatus === 'CLOSED') {
        const errs = validateRCA(rcaForm);
        if (Object.keys(errs).length) { setRcaErrors(errs); setTransitioning(false); return; }
        rca = { ...rcaForm };
      }
      await api.transitionWorkItem(id, targetStatus, rca);
      await load();
    } catch (e) {
      setError(e.data?.message || e.message);
    } finally {
      setTransitioning(false);
    }
  };

  const validateRCA = (form) => {
    const errs = {};
    if (!form.incident_start) errs.incident_start = 'Required';
    if (!form.incident_end) errs.incident_end = 'Required';
    if (form.incident_start && form.incident_end && form.incident_end <= form.incident_start)
      errs.incident_end = 'Must be after start';
    if (!form.root_cause_category) errs.root_cause_category = 'Required';
    if (!form.fix_applied || form.fix_applied.trim().length < 10) errs.fix_applied = 'Min 10 characters';
    if (!form.prevention_steps || form.prevention_steps.trim().length < 10) errs.prevention_steps = 'Min 10 characters';
    return errs;
  };

  if (loading) return <div style={styles.loading}>Loading incident...</div>;
  if (error && !incident) return <div style={styles.error}>{error}</div>;
  if (!incident) return null;

  const allowedTransitions = STATE_TRANSITIONS[incident.status] || [];
  const sev = incident.severity?.toLowerCase();
  const sts = incident.status?.toLowerCase();
  const mttr = incident.mttr_minutes;

  return (
    <div style={styles.page}>
      {/* Back + header */}
      <div style={styles.topBar}>
        <button style={styles.backBtn} onClick={() => navigate('/dashboard')}>← BACK</button>
        <div style={styles.incidentId}>INC-{incident.id?.slice(0, 8).toUpperCase()}</div>
      </div>

      <div style={styles.content}>
        {/* Left column: info + actions */}
        <div style={styles.sidebar}>
          <div style={styles.card}>
            <div style={styles.cardHeader}>INCIDENT INFO</div>
            <div style={styles.infoGrid}>
              <InfoRow label="Component" value={incident.component_id} />
              <InfoRow label="Severity">
                <span className={`badge badge-${sev}`}>{incident.severity}</span>
              </InfoRow>
              <InfoRow label="Status">
                <span className={`badge badge-${sts}`}>{incident.status}</span>
              </InfoRow>
              <InfoRow label="Signals" value={incident.signal_count} />
              <InfoRow label="Created" value={incident.created_at ? format(new Date(incident.created_at), 'MMM d, HH:mm:ss') : '—'} />
              {incident.resolved_at && <InfoRow label="Resolved" value={format(new Date(incident.resolved_at), 'MMM d, HH:mm:ss')} />}
              {incident.closed_at && <InfoRow label="Closed" value={format(new Date(incident.closed_at), 'MMM d, HH:mm:ss')} />}
              {mttr && <InfoRow label="MTTR" value={`${mttr} min`} highlight />}
            </div>
          </div>

          {/* State transitions */}
          {allowedTransitions.length > 0 && (
            <div style={styles.card}>
              <div style={styles.cardHeader}>ACTIONS</div>
              <div style={styles.actions}>
                {allowedTransitions.map(ts => (
                  <button
                    key={ts}
                    style={{ ...styles.actionBtn, ...(ts === 'CLOSED' ? styles.actionBtnClose : {}) }}
                    onClick={() => { if (ts === 'CLOSED') setActiveTab('rca'); else handleTransition(ts); }}
                    disabled={transitioning}
                  >
                    {transitioning ? '...' : `→ ${ts}`}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* RCA summary (if closed) */}
          {incident.status === 'CLOSED' && incident.root_cause_category && (
            <div style={styles.card}>
              <div style={styles.cardHeader}>ROOT CAUSE ANALYSIS</div>
              <div style={styles.infoGrid}>
                <InfoRow label="Category" value={incident.root_cause_category} />
                <InfoRow label="MTTR" value={mttr ? `${mttr} min` : '—'} />
                {incident.incident_start && <InfoRow label="Start" value={format(new Date(incident.incident_start), 'MMM d, HH:mm')} />}
                {incident.incident_end && <InfoRow label="End" value={format(new Date(incident.incident_end), 'MMM d, HH:mm')} />}
              </div>
              <div style={styles.rcaSummaryBlock}>
                <div style={styles.rcaLabel}>FIX APPLIED</div>
                <div style={styles.rcaText}>{incident.fix_applied}</div>
              </div>
              <div style={styles.rcaSummaryBlock}>
                <div style={styles.rcaLabel}>PREVENTION</div>
                <div style={styles.rcaText}>{incident.prevention_steps}</div>
              </div>
            </div>
          )}
        </div>

        {/* Right column: signals + RCA form */}
        <div style={styles.main}>
          <div style={styles.tabs}>
            {['signals', 'rca'].map(tab => (
              <button
                key={tab}
                style={{ ...styles.tab, ...(activeTab === tab ? styles.tabActive : {}) }}
                onClick={() => setActiveTab(tab)}
              >
                {tab === 'signals' ? `SIGNALS (${incident.signals?.length || 0})` : 'RCA FORM'}
              </button>
            ))}
          </div>

          {activeTab === 'signals' && (
            <div style={styles.signalList}>
              {(!incident.signals || incident.signals.length === 0) ? (
                <div style={styles.empty}>No raw signals linked yet</div>
              ) : incident.signals.map((sig, i) => (
                <SignalRow key={sig.id || i} signal={sig} />
              ))}
            </div>
          )}

          {activeTab === 'rca' && (
            <RCAForm
              form={rcaForm}
              errors={rcaErrors}
              isClosed={incident.status === 'CLOSED'}
              onChange={(k, v) => { setRcaForm(f => ({ ...f, [k]: v })); setRcaErrors(e => ({ ...e, [k]: null })); }}
              onSubmit={() => handleTransition('CLOSED')}
              submitting={transitioning}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function InfoRow({ label, value, children, highlight }) {
  return (
    <div style={styles.infoRow}>
      <span style={styles.infoLabel}>{label}</span>
      <span style={{ ...styles.infoValue, ...(highlight ? { color: 'var(--accent)' } : {}) }}>
        {children || value}
      </span>
    </div>
  );
}

function SignalRow({ signal }) {
  return (
    <div style={styles.signalRow}>
      <div style={styles.signalTime}>
        {signal.received_at ? format(new Date(signal.received_at), 'HH:mm:ss.SSS') : '—'}
      </div>
      <div style={styles.signalBody}>
        <span style={styles.signalComponent}>{signal.component_id}</span>
        {signal.error_code && <span style={styles.signalCode}>{signal.error_code}</span>}
        {signal.error_message && <span style={styles.signalMsg}>{signal.error_message}</span>}
        {signal.latency_ms && <span style={styles.signalMeta}>latency: {signal.latency_ms}ms</span>}
      </div>
    </div>
  );
}

function RCAForm({ form, errors, isClosed, onChange, onSubmit, submitting }) {
  return (
    <div style={styles.rcaForm}>
      <div style={styles.rcaHeader}>
        {isClosed
          ? '✅ RCA submitted — this incident is closed.'
          : '⚠️ Complete the Root Cause Analysis to close this incident.'}
      </div>

      <div style={styles.formGrid}>
        <FormField label="INCIDENT START *" error={errors.incident_start}>
          <input
            type="datetime-local"
            value={form.incident_start}
            onChange={e => onChange('incident_start', e.target.value)}
            disabled={isClosed}
          />
        </FormField>
        <FormField label="INCIDENT END *" error={errors.incident_end}>
          <input
            type="datetime-local"
            value={form.incident_end}
            onChange={e => onChange('incident_end', e.target.value)}
            disabled={isClosed}
          />
        </FormField>
      </div>

      <FormField label="ROOT CAUSE CATEGORY *" error={errors.root_cause_category}>
        <select
          value={form.root_cause_category}
          onChange={e => onChange('root_cause_category', e.target.value)}
          disabled={isClosed}
        >
          <option value="">Select category...</option>
          {['INFRASTRUCTURE', 'APPLICATION', 'DATABASE', 'NETWORK', 'CONFIGURATION', 'EXTERNAL_DEPENDENCY', 'HUMAN_ERROR', 'UNKNOWN'].map(c => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      </FormField>

      <FormField label="FIX APPLIED *" error={errors.fix_applied}>
        <textarea
          rows={4}
          value={form.fix_applied}
          onChange={e => onChange('fix_applied', e.target.value)}
          placeholder="Describe the fix that resolved the incident..."
          disabled={isClosed}
          style={styles.textarea}
        />
      </FormField>

      <FormField label="PREVENTION STEPS *" error={errors.prevention_steps}>
        <textarea
          rows={4}
          value={form.prevention_steps}
          onChange={e => onChange('prevention_steps', e.target.value)}
          placeholder="What steps will prevent recurrence..."
          disabled={isClosed}
          style={styles.textarea}
        />
      </FormField>

      {!isClosed && (
        <button
          style={{ ...styles.submitBtn, opacity: submitting ? 0.6 : 1 }}
          onClick={onSubmit}
          disabled={submitting}
        >
          {submitting ? 'SUBMITTING...' : '✓ SUBMIT RCA & CLOSE INCIDENT'}
        </button>
      )}
    </div>
  );
}

function FormField({ label, error, children }) {
  return (
    <div style={styles.formField}>
      <label style={styles.fieldLabel}>{label}</label>
      {children}
      {error && <span style={styles.fieldError}>{error}</span>}
    </div>
  );
}

const styles = {
  page: { padding: 24, height: '100%', overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 16 },
  loading: { padding: 48, textAlign: 'center', color: 'var(--text-secondary)' },
  error: { padding: '10px 16px', background: 'rgba(255,59,59,0.1)', border: '1px solid rgba(255,59,59,0.3)', color: '#ff7b7b', borderRadius: 6 },
  topBar: { display: 'flex', alignItems: 'center', gap: 16 },
  backBtn: { background: 'none', border: '1px solid var(--border)', color: 'var(--text-secondary)', padding: '5px 12px', borderRadius: 4, fontSize: 11, fontWeight: 600, letterSpacing: '0.06em' },
  incidentId: { fontFamily: 'var(--font-mono)', fontSize: 13, fontWeight: 700, color: 'var(--accent)', letterSpacing: '0.1em' },
  content: { display: 'flex', gap: 16, flex: 1, minHeight: 0 },
  sidebar: { width: 280, flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 12 },
  main: { flex: 1, display: 'flex', flexDirection: 'column', gap: 0, border: '1px solid var(--border)', borderRadius: 'var(--radius)', overflow: 'hidden' },
  card: { background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', overflow: 'hidden' },
  cardHeader: { padding: '8px 14px', fontSize: 10, fontWeight: 700, letterSpacing: '0.12em', color: 'var(--text-muted)', background: 'var(--bg-elevated)', borderBottom: '1px solid var(--border)' },
  infoGrid: { display: 'flex', flexDirection: 'column' },
  infoRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '7px 14px', borderBottom: '1px solid rgba(255,255,255,0.03)' },
  infoLabel: { fontSize: 10, color: 'var(--text-muted)', letterSpacing: '0.08em' },
  infoValue: { fontSize: 12, color: 'var(--text-primary)', fontFamily: 'var(--font-mono)' },
  actions: { display: 'flex', flexDirection: 'column', gap: 6, padding: 12 },
  actionBtn: { padding: '8px 14px', background: 'var(--bg-elevated)', border: '1px solid var(--border-bright)', color: 'var(--text-primary)', borderRadius: 4, fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', textAlign: 'left' },
  actionBtnClose: { background: 'rgba(16,185,129,0.08)', borderColor: 'rgba(16,185,129,0.3)', color: 'var(--resolved)' },
  rcaSummaryBlock: { padding: '8px 14px', borderTop: '1px solid var(--border)' },
  rcaLabel: { fontSize: 9, fontWeight: 700, letterSpacing: '0.1em', color: 'var(--text-muted)', marginBottom: 4 },
  rcaText: { fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.5 },
  tabs: { display: 'flex', borderBottom: '1px solid var(--border)', background: 'var(--bg-surface)' },
  tab: { padding: '10px 20px', background: 'none', color: 'var(--text-muted)', fontSize: 11, fontWeight: 700, letterSpacing: '0.1em', borderBottom: '2px solid transparent', transition: 'all 0.15s' },
  tabActive: { color: 'var(--accent)', borderBottomColor: 'var(--accent)' },
  signalList: { flex: 1, overflow: 'auto', background: 'var(--bg-void)' },
  signalRow: { display: 'flex', gap: 12, padding: '7px 16px', borderBottom: '1px solid rgba(255,255,255,0.03)', alignItems: 'flex-start' },
  signalTime: { fontSize: 11, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', flexShrink: 0, paddingTop: 1 },
  signalBody: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  signalComponent: { fontSize: 12, fontWeight: 600, color: 'var(--text-primary)' },
  signalCode: { fontSize: 10, background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 3, padding: '1px 6px', color: 'var(--p0)' },
  signalMsg: { fontSize: 11, color: 'var(--text-secondary)' },
  signalMeta: { fontSize: 10, color: 'var(--text-muted)' },
  empty: { padding: 32, textAlign: 'center', color: 'var(--text-muted)' },
  rcaForm: { padding: 20, display: 'flex', flexDirection: 'column', gap: 16, overflow: 'auto', flex: 1 },
  rcaHeader: { padding: '10px 14px', background: 'rgba(234,179,8,0.08)', border: '1px solid rgba(234,179,8,0.25)', borderRadius: 6, fontSize: 12, color: '#d4a500' },
  formGrid: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 },
  formField: { display: 'flex', flexDirection: 'column', gap: 6 },
  fieldLabel: { fontSize: 10, fontWeight: 700, letterSpacing: '0.1em', color: 'var(--text-muted)' },
  fieldError: { fontSize: 11, color: 'var(--p0)' },
  textarea: { resize: 'vertical', minHeight: 80, lineHeight: 1.5 },
  submitBtn: {
    padding: '12px 24px', background: 'rgba(16,185,129,0.12)',
    border: '1px solid rgba(16,185,129,0.4)', color: '#10b981',
    borderRadius: 6, fontSize: 12, fontWeight: 700, letterSpacing: '0.08em',
    alignSelf: 'flex-start', cursor: 'pointer',
  },
};
