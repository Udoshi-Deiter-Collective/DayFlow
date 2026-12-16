// Schema DDL by migration version. v1 is the PRD §14.1 store; v2 adds ttl_seconds (WR-10); v3 adds
// the six additive user-tuning tables (TUNE-01); DERIVED_SQL rebuilds the caches.
export { DERIVED_SQL, V1_SQL } from './v1.js';
export { V2_SQL } from './v2.js';
export { V3_SQL } from './v3.js';
