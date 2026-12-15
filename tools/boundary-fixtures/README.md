# Boundary fixtures — deliberately broken on purpose

This tree is **intentionally broken**. It is the only proof that the boundary rules in
`tools/boundary-rules.cjs` actually fire — a rule nobody has ever seen fail is not a gate.

Every file is named `violates-<rule-name>.ts` and contains exactly one import that violates exactly
that rule. The meta-test `tools/boundaries/boundary-gate.test.mjs` runs
`pnpm boundaries:fixtures` against this tree and asserts each named rule appears in the output.

Rules:

- **Adding a boundary rule to `tools/boundary-rules.cjs` without adding a fixture here will fail
  `tools/boundaries/boundary-gate.test.mjs`.** Add the fixture, or record the rule as
  `expectFixture: false` with a reason in the meta-test.
- `packages/core/src/clean.ts` is the negative control: it must produce zero violations.
- This tree is excluded from the production dependency-cruiser config (`.dependency-cruiser.cjs`),
  excluded from Biome (`biome.json`), is not a pnpm workspace package, and is not a `tsc -b`
  project reference.
- **Never import anything from this tree into real code.** It exists only to be cruised by
  `.dependency-cruiser.fixtures.cjs`.
