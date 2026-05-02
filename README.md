# Incident Management System (IMS)

> A mission-critical, production-grade incident management platform for distributed stacks. Built for Zeotap Infrastructure / SRE Engineering Challenge.

## Architecture Diagram

```
┌─────────────────────────────────────────────────────────────────────┐
│                        IMS Architecture                              │
│                                                                     │
│  ┌──────────┐   HTTP/WS   ┌─────────────────────────────────────┐  │
│  │          │────────────▶│         Express API Server           │  │
│  │  React   │             │   ┌──────────┐  ┌────────────────┐  │  │
│  │  Frontend│◀────────────│   │Rate Limit│  │  WebSocket /ws │  │  │
│  │  :3000   │  Real-time  │   └──────────┘  └────────────────┘  │  │
│  └──────────┘  WS Push    └──────────────┬──────────────────────┘  │
│                                           │                          │
│                            ┌──────────────▼──────────────────────┐  │
│                            │       Signal Processor               │  │
│                            │   ┌─────────────────────────────┐   │  │
│                            │   │  In-Memory Ring Buffer       │   │  │
│                            │   │  (50k capacity, backpressure)│   │  │
│                            │   └──────────────┬──────────────┘   │  │
│                            │                  │ batch drain       │  │
│                            └──────────────────┼──────────────────┘  │
│                                               │                      │
│                 ┌─────────────────────────────▼──────────────────┐  │
│                 │              Persistence Layer                   │  │
│                 │                                                  │  │
│  ┌──────────────┤  ┌──────────────────┐  ┌─────────────────────┐ │  │
│  │  Redis       │  │  MongoDB         │  │  PostgreSQL         │ │  │
│  │  (Hot cache) │  │  (Data Lake)     │  │  (Source of Truth)  │ │  │
│  │              │  │                  │  │                     │ │  │
│  │ • Dashboard  │  │ • Raw signals    │  │ • work_items        │ │  │
│  │   state      │  │ • Audit log      │  │ • rca_records       │ │  │
│  │ • Debounce   │  │ • TTL 30d        │  │ • ACID transactions │ │  │
│  │   counters   │  │ • Per-workitem   │  │ • State machine     │ │  │
│  │ • Throughput │  │   queries        │  │   guarded           │ │  │
│  │   metrics    │  └──────────────────┘  └─────────────────────┘ │  │
│  └──────────────┘                                                  │  │
│                 └──────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────┘
```

## Quick Start (Docker Compose)

### Prerequisites
- Docker ≥ 24.0
- Docker Compose v2

### 1. Clone and start
```bash
git clone <repo-url>
cd ims
docker compose up --build
```

### 2. Access
- **Dashboard**: http://localhost:3000
- **API**: http://localhost:4000/api
- **Health**: http://localhost:4000/api/health

### 3. Simulate a failure scenario
```bash
# Sequential (default)
node scripts/simulate_failure.js

# Burst mode — sends 100 signals per RDBMS component to test debouncing
node scripts/simulate_failure.js --burst
```

### 4. Run unit tests
```bash
cd backend
npm install
npm test
```

## Local Development (without Docker)

```bash
# Start infrastructure
docker compose up postgres mongodb redis -d

# Backend
cd backend
cp .env.example .env
npm install
npm run dev

# Frontend (new terminal)
cd frontend
npm install
npm run dev
```

---

## Design Decisions & Architecture Rationale

### Tech Stack Choices

| Component | Choice | Rationale |
|-----------|--------|-----------|
| **Signal Ingestion** | HTTP REST + Batch endpoint | Universal, easy to test; HTTP/2 multiplexing for efficiency |
| **In-Memory Buffer** | Custom Ring Buffer (Node.js) | O(1) push/pop, zero GC pressure vs Array.push; provides backpressure primitive |
| **Data Lake (Signals)** | MongoDB | Schemaless raw payloads; natural fit for heterogeneous signal metadata; TTL indexes for 30d retention |
| **Source of Truth** | PostgreSQL | ACID transactions for state transitions; relational joins for work item + RCA queries |
| **Hot Cache** | Redis | Sub-millisecond dashboard reads; atomic INCR for debounce counting; sliding window throughput |
| **API Framework** | Express.js | Battle-tested, minimal overhead; rate-limit middleware ecosystem |
| **Real-time Push** | WebSocket (ws) | Low-overhead duplex for live feed; heartbeat keeps connections fresh |
| **Frontend** | React + Vite | Fast HMR; lightweight bundle; react-router-dom for SPA routing |

### How Backpressure Is Handled

The system uses a **three-layer backpressure model**:

1. **Rate Limiter (L1)** — `express-rate-limit` rejects ingestion requests exceeding 5,000/second per window. Returns `503 + Retry-After` so producers back off.

2. **Ring Buffer (L2)** — A 50,000-slot circular buffer absorbs bursts when the persistence layer is slow. `enqueue()` returns `false` (instead of throwing) when full, and the API responds `503` with a clear backpressure message. This means the system **never crashes** even if MongoDB/PostgreSQL is slow.

3. **Batch Drain (L3)** — The processor drains the ring buffer in configurable batches (200 signals every 100ms) rather than one-by-one, amortizing I/O overhead and preventing thundering-herd writes.

When the ring buffer fill ratio exceeds 80%, a warning is logged every 5 seconds so operators can observe the pressure.

### Debouncing Logic

For every ingested signal:
1. `INCR debounce:<componentId>` in Redis with a 10-second expiry.
2. If no work item mapping exists (`component:workitem:<componentId>` key absent), a new work item is created in PostgreSQL and the mapping is cached.
3. If a mapping exists, only the `signal_count` is incremented — no new work item.
4. All 100 raw signals are individually stored in MongoDB (full audit trail).

This satisfies: *"100 signals for the same Component ID within 10 seconds → 1 Work Item, all 100 signals linked."*

### Design Patterns

**Strategy Pattern — Alerting**

`src/workflow/alertingStrategy.js` implements a family of `AlertStrategy` classes (`P0DatabaseAlertStrategy`, `P1ServiceAlertStrategy`, `P2CacheAlertStrategy`, `P3DefaultAlertStrategy`). `getAlertStrategy(componentId, severity)` inspects the component ID and returns the correct strategy. The signal processor calls `strategy.alert(signal)` without knowing the concrete type — swapping alert logic is a one-line change.

**State Pattern — Work Item Lifecycle**

`src/workflow/workItemState.js` models each lifecycle state as a class (`OpenState`, `InvestigatingState`, `ResolvedState`, `ClosedState`). Each state encapsulates which transitions are valid and what guards apply (e.g., `ResolvedState.transition('CLOSED')` checks for an existing RCA record before allowing the transition). Invalid transitions throw `TRANSITION_BLOCKED` errors that the API converts to `422 Unprocessable Entity`.

### RCA Enforcement

The system hard-blocks `CLOSED` status without an RCA:
1. `PATCH /work-items/:id/status` with `{ status: "CLOSED" }` on a RESOLVED item triggers `ResolvedState.transition`.
2. The state checks PostgreSQL for an existing `rca_records` row.
3. If absent: `throws 'TRANSITION_BLOCKED: RCA must be submitted before closing'`.
4. The frontend detects this and automatically redirects to the RCA form.

### MTTR Calculation

`submitRca()` computes: `mttr_seconds = (incidentEnd - incidentStart) / 1000` using the operator-supplied timestamps (not server timestamps), stored in PostgreSQL alongside the RCA record.

### Concurrency & Race Conditions

- PostgreSQL uses `SELECT ... FOR UPDATE` in RCA submission to prevent duplicate RCAs under concurrent requests.
- State transitions use `WHERE id = $1` atomic updates — last-write-wins is acceptable since the state machine guards invalid transitions.
- Redis INCR is atomic — no race condition in debounce counting.
- The ring buffer uses single-threaded Node.js event loop semantics; no lock needed.

### Resilience

- **Retry logic**: Postgres queries retry up to 3 times with exponential backoff (`100ms * attempt`).
- **Redis reconnect**: Automatic reconnection with `retryStrategy: times => min(times * 50, 2000)`.
- **MongoDB connection pool**: `maxPoolSize: 20` with `serverSelectionTimeoutMS: 5000`.
- **Graceful shutdown**: SIGTERM/SIGINT handlers flush in-flight work before exit.

### Observability

- `GET /api/health` — returns `{ status, services: { postgres, mongodb, redis }, processor: { bufferSize, fillRatio, ... } }`
- `GET /api/metrics` — returns `{ signalsPerSec, throughputLast5s, ... }`
- Console throughput log every **5 seconds**: `signalsPerSec`, `bufferFill`, `totalProcessed`, `totalDropped`

### Security (Bonus)

- **Helmet.js** — sets secure HTTP headers (X-Frame-Options, CSP, HSTS, etc.)
- **CORS** — configurable origin whitelist (defaults to `*` for dev; lock down in prod)
- **Rate limiting** — prevents ingestion endpoint abuse
- **Joi validation** — all inputs validated before processing
- **No sensitive data logged** — passwords/tokens never appear in logs

---

## API Reference

### Signal Ingestion
```
POST /api/signals         # Single signal
POST /api/signals/batch   # Up to 1000 signals
```

### Work Items
```
GET    /api/work-items          # List with optional ?status=&severity=
GET    /api/work-items/:id      # Detail + raw signals from MongoDB
PATCH  /api/work-items/:id/status { "status": "INVESTIGATING" }
```

### RCA
```
POST /api/rca          # Submit RCA (required before CLOSED)
GET  /api/rca/:workId  # Fetch RCA for a work item
```

### System
```
GET /api/health   # Service health
GET /api/metrics  # Throughput metrics
```

---

## Sample Signal Payload

```json
{
  "componentId": "POSTGRES_PRIMARY",
  "signalType": "CRASH",
  "severity": "P0",
  "message": "Primary database node unreachable",
  "metadata": { "errorCode": "ECONNREFUSED", "connections": 100 },
  "timestamp": "2024-01-15T10:00:00Z",
  "source": "monitoring-agent-01"
}
```

## Sample RCA Payload

```json
{
  "workItemId": "<uuid>",
  "incidentStart": "2024-01-15T10:00:00Z",
  "incidentEnd": "2024-01-15T11:30:00Z",
  "rootCauseCategory": "CAPACITY",
  "fixApplied": "Scaled connection pool from 20 to 100 and promoted replica to primary",
  "preventionSteps": "Add auto-scaling alerts at 80% connection utilisation; implement circuit breaker",
  "submittedBy": "sre-team"
}
```

---

## Prompts & Planning Docs

See `docs/` directory for all prompts and planning notes used during development.
