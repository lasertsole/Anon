/**
 * Staged-file gate (run by .husky/pre-commit via `pnpm exec lint-staged`).
 *
 * Format first, then lint-fix, so eslint --fix never fights prettier's layout.
 * Markdown goes through prettier only: eslint-plugin-prettier cannot parse it
 * through the @eslint/markdown language plugin.
 *
 * pnpm-lock.yaml (yaml), src-tauri/target (Rust build output) and binaries are
 * never matched by these globs; both tools additionally ignore them via
 * .prettierignore / eslint.config.mjs, so a `git add -f` cannot drag them in.
 */
export default {
  '*.{ts,tsx,vue,js,mjs,cjs,json,jsonc,scss,css}': ['prettier --write', 'eslint --fix'],
  '*.md': ['prettier --write']
};
