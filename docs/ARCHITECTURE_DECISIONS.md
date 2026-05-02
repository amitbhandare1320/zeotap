# Architecture Decision Records (ADRs)

## ADR-001: Ring Buffer for Burst Absorption

**Status**: Accepted

**Context**: The system must handle 10,000 signals/sec without crashing when the persistence layer is slow.

**Decision**: Fixed-capacity circular ring buffer in application memory as a temporary queue between the HTTP ingestion endpoint and the async database writers.

**Consequences**: 
- System absorbs bursts without blocking the HTTP thread pool
- Backpressure is explicit: API returns 503 when buffer is full
- Signals can be lost on hard crash — acceptable for a real-time metrics pipeline; MongoDB serves as the durable audit log once processed

---

## ADR-002: Redis for Debounce Counting

**Status**: Accepted

**Context**: Need to efficiently detect "100 signals for same componentId within 10s".

**Decision**: Redis `INCR` + `PEXPIRE` (sliding window counter per componentId). One atomic operation per signal.

**Alternatives considered**: Bloom filter (no count; can't detect threshold), PostgreSQL counter (too slow for high-throughput path), in-process Map (breaks under multi-instance deployment).

**Consequences**: Sub-millisecond count check + reset. Scales horizontally.

---

## ADR-003: MongoDB for Raw Signals

**Status**: Accepted

**Context**: Raw signal payloads are heterogeneous — different `metadata` shapes per component type (RDBMS signals carry connection counts; Cache signals carry hit ratios; etc.).

**Decision**: MongoDB with flexible `metadata: Mixed` field. TTL index auto-expires records after 30 days.

**Consequences**: Schema flexibility. Fast bulk writes via `insertMany`. Can query `{ workItemId }` to retrieve all linked signals for the incident detail view.

---

## ADR-004: State Pattern over Enum Switch

**Status**: Accepted

**Context**: Work item transitions have non-trivial guards (e.g., must check for RCA before allowing CLOSED).

**Decision**: Each lifecycle state (`OPEN`, `INVESTIGATING`, `RESOLVED`, `CLOSED`) is a class implementing a `transition(newStatus)` method with its own validation logic.

**Consequences**: Adding a new state (e.g., `ESCALATED`) requires only a new class and zero changes to existing states. No 40-line switch statement to maintain.

---

## ADR-005: Express over Fastify/Hapi

**Status**: Accepted

**Context**: Need a production-grade HTTP framework with a rich middleware ecosystem.

**Decision**: Express.js. Mature, well-understood, vast ecosystem (helmet, express-rate-limit, cors all have first-class Express support).

**Consequences**: Slightly higher overhead than Fastify per request, but negligible for this use case where the bottleneck is I/O.
