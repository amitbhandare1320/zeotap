# Prompts & Planning Used

## Spec Decomposition
The assignment was decomposed into the following implementation tasks:

1. **Storage layer** — 3 databases with distinct responsibilities
2. **Ingestion pipeline** — ring buffer → batch processor → multi-sink writes
3. **Debounce engine** — Redis sliding window counters
4. **Design patterns** — Strategy (alerting) + State (work item lifecycle)
5. **API surface** — REST endpoints with rate limiting and Joi validation
6. **Frontend** — React dashboard with WebSocket live feed
7. **Observability** — /health endpoint + 5s console metrics

## Key Design Reasoning

**Ring buffer capacity**: 50,000 slots × ~200 bytes per signal ≈ 10MB max footprint. At 10k signals/sec ingestion and 2k/sec drain rate, this provides ~4 seconds of burst absorption before backpressure activates.

**Batch drain timing**: 200 signals per 100ms interval = 2,000 signals/sec throughput to databases. MongoDB `insertMany` with `ordered: false` maximises write throughput.

**Debounce window key design**: `debounce:<componentId>` with `PEXPIRE 10000ms` (sliding). Companion key `component:workitem:<componentId>` with `SETEX` maps component to active work item ID.

**RCA guard placement**: In the `ResolvedState` class rather than in the API handler, so the guard is enforced regardless of how the transition is triggered (API, admin script, tests).

## Test Strategy

Unit tests target the highest-risk logic:
- **RCA Joi schema**: all 8 categories, min-length enforcement, date ordering
- **State machine guards**: CLOSED without RCA, CLOSED re-open attempt
- **Ring buffer**: FIFO ordering, wrap-around (circular), fillRatio accuracy
