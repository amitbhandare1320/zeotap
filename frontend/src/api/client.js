import axios from 'axios';

const BASE_URL = import.meta.env.VITE_API_URL || '/api';

const client = axios.create({ baseURL: BASE_URL, timeout: 10000 });

client.interceptors.response.use(
  (res) => res,
  (err) => {
    const message = err.response?.data?.error || err.message;
    return Promise.reject(new Error(message));
  }
);

export const api = {
  // Signals
  ingestSignal: (signal) => client.post('/signals', signal).then(r => r.data),
  ingestBatch: (signals) => client.post('/signals/batch', signals).then(r => r.data),

  // Work Items
  getWorkItems: (params = {}) => client.get('/work-items', { params }).then(r => r.data),
  getWorkItem: (id) => client.get(`/work-items/${id}`).then(r => r.data),
  updateStatus: (id, status) => client.patch(`/work-items/${id}/status`, { status }).then(r => r.data),

  // RCA
  submitRca: (rca) => client.post('/rca', rca).then(r => r.data),
  getRca: (workItemId) => client.get(`/rca/${workItemId}`).then(r => r.data),

  // Health / Metrics
  getHealth: () => client.get('/health').then(r => r.data),
  getMetrics: () => client.get('/metrics').then(r => r.data),
};
