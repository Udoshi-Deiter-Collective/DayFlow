// rules/ — the pure, declarative cross-domain recipe evaluator (D-09 / PRD F2). A recipe is an
// IF/THEN projection the user authors; `evaluateRecipes` reads a pre-computed `RecipeContext` and
// returns the recipes that fired, each bounded (<=0.15 boost), named for the Why overlay, and
// carrying its confirmation flag — never auto-applied, never an LLM. Zero runtime deps; the
// top-level `@widgethub/core` re-export of this barrel is published by 04-06 (single-writer of the
// core index), so Wave 3 stays conflict-free.

export {
  evaluateRecipes,
  type FiredRecipe,
  MAX_RECIPE_BOOST,
  type RecipeContext,
} from './recipes.js';
