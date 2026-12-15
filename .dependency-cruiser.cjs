const { boundaryRules } = require('./tools/boundary-rules.cjs');

module.exports = {
  forbidden: boundaryRules(''),
  options: {
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.base.json' },
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(^|/)(dist|coverage|\\.tsbuild|\\.turbo)/|tools/boundary-fixtures/' },
    // vite 8, @vitejs/plugin-react 6 and the workspace packages are exports-map-only (no "main"),
    // which enhanced-resolve only honours when told to read the exports field.
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['types', 'import', 'require', 'node', 'default'],
    },
    reporterOptions: { text: { highlightFocused: true } },
  },
};
