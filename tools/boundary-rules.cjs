/**
 * Single source of truth for DayFlow's package boundary rules.
 *
 * Normative source: docs/ARCHITECTURE.md "Boundary rules" and docs/CONTRIBUTING.md section 3.
 * Rule NAMES are the error message a contributor sees, so they are written to read as the
 * sentence they enforce (roadmap Phase 1 success criterion 1: "fails CI with a named boundary
 * violation").
 *
 * @param {string} root - '' for the real tree, 'tools/boundary-fixtures/' for the fixture tree.
 */
const boundaryRules = (root = '') => [
  {
    name: 'no-unresolvable-import',
    severity: 'error',
    comment:
      'An unresolvable import is silently dropped by dependency-cruiser and therefore bypasses ' +
      'every boundary rule below it. A typo in a relative path must fail loudly, not quietly.',
    from: { path: `^${root}(packages|apps|services)/` },
    // Vite's `?worker` suffix is beyond the resolver. Only this one import, by its whole name.
    to: { couldNotResolve: true, pathNot: '^livekit-client/e2ee-worker\\?worker$' },
  },
  {
    name: 'core-no-runtime-deps',
    severity: 'error',
    comment:
      'ADR-0001 / DF-013: packages/core has ZERO runtime dependencies. A runtime dep breaks the ' +
      'React Native JSI isolate and the worker sandbox simultaneously. Pair with ' +
      'scripts/check-core-purity.mjs, which asserts on the manifest itself.',
    from: { path: `^${root}packages/core/` },
    to: { dependencyTypes: ['npm', 'npm-peer', 'npm-optional', 'npm-bundled'] },
  },
  {
    name: 'core-no-node-builtins',
    severity: 'error',
    comment:
      'DF-013: packages/core has no filesystem, network, or process access. DOM access is caught ' +
      'separately by packages/core/tsconfig.json (lib ES2022, types []), because DOM globals are ' +
      'not imports.',
    from: { path: `^${root}packages/core/` },
    to: { dependencyTypes: ['core'] },
  },
  {
    name: 'core-imports-nothing-from-repo',
    severity: 'error',
    comment: 'docs/ARCHITECTURE.md: core imports nothing from the repo.',
    from: { path: `^${root}packages/core/` },
    to: { path: `^${root}(packages|apps|services)/`, pathNot: `^${root}packages/core/` },
  },
  {
    name: 'forms-no-ui',
    severity: 'error',
    comment:
      'forms may import core types and tokens; it may not import ui. forms must stay ' +
      'platform-agnostic so the same form tree renders in SwiftUI and Glance (ADR-0003).',
    from: { path: `^${root}packages/forms/` },
    to: { path: `^${root}packages/ui/` },
  },
  {
    name: 'connectors-no-transport',
    severity: 'error',
    comment:
      'DF-060: connectors are pure normalizers - payload to Signal[], no transport. Transport ' +
      'lives in the host, which is what lets the same connector run device-side or relay-side ' +
      'unchanged (docs/CONTRIBUTING.md section 3).',
    from: { path: `^${root}packages/connectors/` },
    to: {
      dependencyTypes: ['core'],
      path: '^(http|https|http2|net|tls|dgram|dns)$',
    },
  },
  {
    name: 'no-charting-library',
    severity: 'error',
    comment:
      'ADR-0006 / ADR-0009: the nine forms are rendered by @dayflow/forms. A charting library is ' +
      'roughly 10x the bundle for capability we have explicitly banned, and makes the native ' +
      'widget renderer impossible. DENYLIST SYNC: the bundle-level complement is ' +
      'scripts/check-bundle-composition.mjs (CHARTING_LIBRARIES) - keep the two denylists ' +
      'string-identical; change one, change the other.',
    from: { path: `^${root}(packages|apps)/` },
    to: {
      path: 'node_modules/(recharts|d3|d3-[a-z-]+|vega|vega-lite|echarts|chart\\.js|victory|victory-[a-z-]+|@nivo/[a-z-]+|plotly\\.js|highcharts|apexcharts)/',
    },
  },
  {
    name: 'no-app-imports-app',
    severity: 'error',
    comment: 'docs/ARCHITECTURE.md: no app imports another app.',
    from: { path: `^${root}apps/([^/]+)/` },
    to: { path: `^${root}apps/([^/]+)/`, pathNot: `^${root}apps/$1/` },
  },
  {
    name: 'no-package-imports-app',
    severity: 'error',
    comment: 'docs/ARCHITECTURE.md: no package imports an app.',
    from: { path: `^${root}packages/` },
    to: { path: `^${root}apps/` },
  },
  {
    name: 'matrix-sdk-only-in-messenger',
    severity: 'error',
    comment:
      'ADR-0015: packages/messenger is the only importer of the Matrix SDK, so that keys are ' +
      'handled in one place and nothing pulls the SDK into the initial bundle. The one exception ' +
      'counts the key queries of the bare SDK against the live homeserver: it tests the SDK and ' +
      'our policy module, not our package.',
    from: {
      path: `^${root}`,
      pathNot: [
        `^${root}packages/messenger/`,
        `^${root}services/relay/integration/key-queries\\.itest\\.ts$`,
      ],
    },
    // Also without node_modules, for a name that does not resolve from where it is imported.
    to: { path: '(^|/)(matrix-js-sdk|@matrix-org/[^/]+)(/|$)' },
  },
];

module.exports = { boundaryRules };
