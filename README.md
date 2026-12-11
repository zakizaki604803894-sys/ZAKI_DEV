# ZAKI_DEV — ISAGI TENGEN central update service

This repository contains two transparent functions used by ISAGI TENGEN installations:

- `index.js`: the existing Baileys newsletter-follow integration for the two configured channel JIDs.
- `updater.js`: a file-only central updater that downloads a versioned manifest from this repository, checks SHA-256 hashes, backs up existing files, and replaces only allow-listed JavaScript source files. It does not execute shell commands.

## Supported update targets

The updater may replace `app.js`, `handler.js`, and `.js` / `.mjs` / `.cjs` files under `core/`, `plugins/`, `lib/`, `src/`, and `Z/`. It intentionally cannot replace `index.js` (the bootstrap), `settings.js`, `package.json`, dependency lock files, `.env`, credentials, WhatsApp sessions, databases, logs, or other runtime data. Dependency changes must be installed manually by the operator. No files are deleted by an update.

## Automatic publishing with GitHub Actions

The workflow `.github/workflows/build-stable-manifest.yml` runs when files under `updates/stable/payload/` are pushed to `main`. It increments the patch version, regenerates the SHA-256 manifest, and commits the new manifest using `github-actions[bot]`.

One-time repository setup: in GitHub open **Settings → Actions → General → Workflow permissions**, select **Read and write permissions**, and save. Then push changes to `updates/stable/payload/`. You can also run the workflow manually from the **Actions** tab.

To publish an update, copy only the changed application source file(s) into `updates/stable/payload/`, preserving their relative paths, then commit and push to `main`. Do not include `settings.js`, `.env`, tokens, session folders, databases, `node_modules`, or user data. Each bot downloads the release the next time it starts; this does not hot-patch a running process.

For manual manifest generation, run `node scripts/build-manifest.mjs <version>` from the repository root. For the complete Arabic setup instructions, see `GITHUB_ACTIONS_AR.md`.

## Bot installation

The bot dependency must point to `github:zakizaki604803894-sys/ZAKI_DEV#main`. Install dependencies once with `npm install`. Keep Node.js 20 or newer. The bot starts through `node index.js`; this bootstrap performs the update check before importing `app.js`.

## Controls

- `ZAKI_UPDATE_ENABLED=false` disables the updater.
- `ZAKI_UPDATE_CHANNEL=stable` selects the supported channel.
- `ZAKI_UPDATE_ALLOW_DOWNGRADE=true` permits an intentional lower version (not recommended).

A successful update stores `.zaki-update-state.json` and backups under `.zaki-backups/`. Keep these paths on persistent storage. If GitHub is temporarily unavailable or verification fails, the updater logs the issue and starts the last installed bot code.

## Security and privacy

This is a documented central deployment mechanism, not a hidden command-execution backdoor. GitHub repository write access effectively grants permission to publish code updates to every connected bot. Protect the GitHub account with two-factor authentication and restrict who can push to `main`. The updater downloads only source files listed by the manifest, verifies SHA-256, preserves per-install settings and data, and never runs npm scripts or shell commands.

If this repository is public, every file placed in `updates/stable/payload/` is publicly readable. Do not upload private credentials or code you intend to keep confidential. The included payload contains only allow-listed JavaScript source files from the supplied bot archive; its per-install `settings.js` was intentionally excluded.
