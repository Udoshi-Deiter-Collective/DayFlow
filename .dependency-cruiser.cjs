const { boundaryRules } = require('./tools/boundary-rules.cjs');

module.exports = {
  forbidden: boundaryRules(''),
  options: {
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.base.json' },
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(^|/)(dist|coverage|\\.tsbuild|\\.turbo)/|tools/boundary-fixtures/' },
    reporterOptions: { text: { highlightFocused: true } },
  },
};
