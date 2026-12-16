/**
 * Reference fixture for tools/grit/comparator-required.grit (FORM-02 / D-12).
 *
 * This file documents the three escape hatches the comparator GritQL plugin is meant to catch. The
 * plugin is scoped to `packages/forms/**` in biome.json, so it does NOT fire on THIS file (which
 * lives under tools/) — the plugin is proven to fire by the meta-test in
 * `packages/forms/src/forms/comparator-gate.test.ts`, which stages an equivalent sample inside
 * `packages/forms/**` and shells out to `biome check`. This fixture exists as a readable record of
 * the patterns under test. The biome-ignore comments below suppress ONLY the UNRELATED general-lint
 * rules (noExplicitAny / noUnusedVariables) so this documentation file does not break the gate; they
 * never suppress the comparator rule, which does not apply here anyway.
 */

// Hatch 1: an explicit `undefined` for a required comparator.
// biome-ignore lint/correctness/noUnusedVariables: reference fixture, intentionally unused
const undefinedComparator = { comparator: undefined, label: 'x' };

// Hatch 2: an `as any` cast that erases the comparator requirement.
// biome-ignore lint/suspicious/noExplicitAny: reference fixture, demonstrates the escape hatch
// biome-ignore lint/correctness/noUnusedVariables: reference fixture, intentionally unused
const anyCast = undefinedComparator as any;

// Hatch 3: an `as unknown as` double-cast — the same escape hatch through `unknown`.
// biome-ignore lint/correctness/noUnusedVariables: reference fixture, intentionally unused
const doubleCast = undefinedComparator as unknown as number;
