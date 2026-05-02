#!/usr/bin/env node
/**
 * Failure Simulation Script
 * Simulates: RDBMS outage → cascading MCP + Cache failures
 * Usage: node scripts/simulate_failure.js [--url http://localhost:4000/api] [--burst]
 */
const http = require('http');
const https = require('https');

const args = process.argv.slice(2);
const BASE_URL = args.find(a => a.startsWith('--url='))?.split('=')[1] || 'http://localhost:4000/api';
const BURST_MODE = args.includes('--burst');

const url = new URL(BASE_URL);
const transport = url.protocol === 'https:' ? https : http;

async function post(path, body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = transport.request({ hostname: url.hostname, port: url.port, path: url.pathname.replace(/\/$/, '') + path, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } }, (res) => {
      let raw = '';
      res.on('data', d => raw += d);
      res.on('end', () => { try { resolve({ status: res.statusCode, body: JSON.parse(raw) }); } catch { resolve({ status: res.statusCode, body: raw }); } });
    });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

const delay = (ms) => new Promise(r => setTimeout(r, ms));

const SCENARIO = [
  // Phase 1: RDBMS failure (P0)
  { componentId: 'POSTGRES_PRIMARY', signalType: 'CRASH', severity: 'P0', message: 'Primary database node unreachable — connection pool exhausted', metadata: { errorCode: 'ECONNREFUSED', connections: 100, maxConnections: 100 } },
  { componentId: 'POSTGRES_PRIMARY', signalType: 'TIMEOUT', severity: 'P0', message: 'Query timeout exceeded 30s threshold on primary replica', metadata: { queryTime: 31234, threshold: 30000 } },
  { componentId: 'POSTGRES_REPLICA', signalType: 'DEGRADED', severity: 'P0', message: 'Read replica falling behind — replication lag > 60s', metadata: { replicationLag: 72000 } },

  // Phase 2: MCP failure cascades
  { componentId: 'MCP_HOST_01', signalType: 'ERROR', severity: 'P1', message: 'MCP host failing to persist tool results — DB unavailable', metadata: { failedWrites: 847, retryCount: 3 } },
  { componentId: 'MCP_HOST_02', signalType: 'LATENCY_SPIKE', severity: 'P1', message: 'MCP response latency p99 = 8.4s (threshold: 2s)', metadata: { p50: 1200, p95: 5400, p99: 8400 } },

  // Phase 3: Cache failures
  { componentId: 'CACHE_CLUSTER_01', signalType: 'ERROR', severity: 'P2', message: 'Redis cluster eviction rate critical — memory pressure from fallback queries', metadata: { evictionRate: 0.42, memoryUsed: '240MB', maxMemory: '256MB' } },
  { componentId: 'CACHE_CLUSTER_01', signalType: 'DEGRADED', severity: 'P2', message: 'Cache hit ratio dropped from 94% to 31%', metadata: { hitRatio: 0.31, prevHitRatio: 0.94 } },

  // Phase 4: Async queue backup
  { componentId: 'KAFKA_TOPIC_EVENTS', signalType: 'LATENCY_SPIKE', severity: 'P1', message: 'Consumer lag growing — downstream processing blocked by DB unavailability', metadata: { consumerLag: 124000, partitions: 12 } },

  // Phase 5: API degradation
  { componentId: 'API_GATEWAY', signalType: 'ERROR', severity: 'P1', message: '503 error rate = 18% on /api/v2/events endpoint', metadata: { errorRate: 0.18, requestsPerMin: 4200 } },
];

async function runScenario() {
  console.log(`🚨 Starting failure simulation against ${BASE_URL}`);
  console.log(`   Mode: ${BURST_MODE ? 'BURST (100 signals/component)' : 'SEQUENTIAL'}\n`);

  for (let i = 0; i < SCENARIO.length; i++) {
    const signal = SCENARIO[i];
    console.log(`[${i+1}/${SCENARIO.length}] Sending signal → ${signal.componentId} [${signal.severity}] ${signal.signalType}`);

    if (BURST_MODE && i < 3) {
      // Simulate 100-signal burst for the first 3 RDBMS signals to test debouncing
      console.log(`  ↳ Burst mode: sending 100 signals for ${signal.componentId} (debounce test)`);
      const batch = Array.from({ length: 100 }, (_, j) => ({
        ...signal,
        message: `${signal.message} [burst ${j+1}]`,
        timestamp: new Date(Date.now() - (100 - j) * 50).toISOString(),
      }));
      const r = await post('/signals/batch', batch);
      console.log(`  ↳ Batch response: ${r.status} — accepted ${r.body?.accepted}/${r.body?.total}`);
    } else {
      const r = await post('/signals', { ...signal, timestamp: new Date().toISOString() });
      console.log(`  ↳ Response: ${r.status} ${JSON.stringify(r.body)}`);
    }
    await delay(500);
  }

  console.log('\n✅ Simulation complete! Check the dashboard at http://localhost:3000');
  console.log('   Expected: 5-6 work items (debouncing merges duplicate CACHE_CLUSTER_01 signals)');
}

runScenario().catch(console.error);
