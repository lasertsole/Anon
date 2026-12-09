# Versioning

The desktop app version is bumped **only on `dev`**. `main` is an empty orphan
branch and never carries a version; release tags point at commits on `dev`.

Single source of truth: [`src-tauri/tauri.conf.json`](src-tauri/tauri.conf.json).
[`scripts/version.mjs`](scripts/version.mjs) mirrors it into
`src-tauri/Cargo.toml` and `src-tauri/Cargo.lock`, so the installer, the Rust
crate and the lockfile can never disagree.

```bash
pnpm version:check        # do every carrier agree?
pnpm version:set 0.1.7    # bump tauri.conf.json + Cargo.toml + Cargo.lock
```

## Release flow

1. On `dev`, bump once and commit:
   `pnpm version:set X.Y.Z` (or `node scripts/version.mjs set X.Y.Z`).
2. Tag that commit: `git tag vX.Y.Z && git push origin vX.Y.Z`.
3. CI checks out the tag commit, runs
   `node scripts/version.mjs check --tag vX.Y.Z`, stamps `X.Y.Z` into the
   carriers, and builds. A tag that does not match the committed version fails
   the build, so an installer can never silently carry a stale version.

The test workflow runs `node scripts/version.mjs check` on every push, and the
desktop build does the same for `workflow_dispatch` runs. Never bump `main`, and
never tag a version that `dev` does not already carry.
