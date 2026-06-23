# Markra Dictionaries

Dictionary assets and manifests for Markra spellcheck.

Dictionary packages are published as GitHub Release assets so Markra can download them on demand without bundling language data into the desktop app.

## Release workflow

Dictionary releases are built by the GitHub Actions workflow in `.github/workflows/release.yml`.

1. Update `dictionaries.json` when adding a language or bumping a source package.
2. Update `package.json` and `pnpm-lock.yaml` to match the pinned package versions.
3. Run `pnpm install --frozen-lockfile`.
4. Run `pnpm verify`.
5. In GitHub, run the `Release dictionaries` workflow and choose the target release tag.

The workflow creates or updates the release, uploads the generated `.trie` assets, uploads `SHA256SUMS`, and uploads `markra-dictionaries.manifest.json`.

Generated files are written to `dist/` and are not committed.
