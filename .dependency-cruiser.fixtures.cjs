const { boundaryRules } = require('./tools/boundary-rules.cjs');

module.exports = {
  forbidden: boundaryRules('tools/boundary-fixtures/'),
  options: {
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tools/boundary-fixtures/tsconfig.json' },
    doNotFollow: { path: 'node_modules' },
  },
};
