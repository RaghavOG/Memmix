# Memmix Release & Publishing Instructions

This guide covers how automated **beta**, **stable**, and **GitHub Release** publishing works for both:
- **Node.js CLI (`memmix`)** on [npmjs.com](https://www.npmjs.com/package/memmix)
- **Python CLI (`memmix`)** on [pypi.org](https://pypi.org/project/memmix/)
- **GitHub Releases** on [RaghavOG/Memmix/releases](https://github.com/RaghavOG/Memmix/releases)

The workflow lives at [`.github/workflows/release.yml`](.github/workflows/release.yml).

---

## 1. One-Time GitHub Secrets Setup

Open **GitHub Repo → Settings → Secrets and variables → Actions → New repository secret** and add:

| Secret Name | Where to Get It |
| --- | --- |
| `NPM_TOKEN` | [npmjs.com](https://www.npmjs.com) → Avatar → **Access Tokens** → **Generate New Token (Granular Access Token)** → Scope: `memmix`, Permission: **Read and write** (enable *Bypass 2FA* if publishing from CI) |
| `PYPI_API_TOKEN` | [pypi.org](https://pypi.org) → Account Settings → **API tokens** → **Add API token** → Scope: `Project: memmix` (copy the full `pypi-...` value) |

> **Tip (Zero-Secret Alternative Later):** Both npm and PyPI now support **Trusted Publishing (OIDC)**—you can link `RaghavOG/Memmix` + workflow `release.yml` directly in package settings instead of storing long-lived tokens.

---

## 2. How Releases Work Automatically

### A. Beta / Dev Releases (Every merge to `main` touching `packages/**`)
- Does **not** overwrite `latest` and does **not** create a bump commit.
- Publishes:
  - **npm**: `<version>-beta.<run_number>` under tag `beta`
    ```bash
    npx memmix@beta --version
    ```
  - **PyPI**: `<version>.dev<run_number>` (ignored by normal `pip install memmix`, available with `--pre`)
    ```bash
    python -m pip install --pre --upgrade memmix
    ```
- If `NPM_TOKEN` or `PYPI_API_TOKEN` is not configured yet, that publish step is cleanly skipped.

### B. Stable Releases (Option 1 — From GitHub UI, Easiest)
1. Go to **GitHub → Actions → Release → Run workflow**.
2. Choose `patch`, `minor`, or `major` and click **Run workflow**.
3. The workflow automatically:
   - Bumps all 5 version files in sync.
   - Commits `chore: release vX.Y.Z [skip ci]` and pushes tag `vX.Y.Z`.
   - Builds & runs Node + Python tests.
   - Publishes `memmix@X.Y.Z` to npm (`latest`).
   - Publishes `memmix==X.Y.Z` to PyPI (`latest`).
   - Creates a **GitHub Release** with auto-generated release notes and attaches the Python `.whl` + `.tar.gz`.

### C. Stable Releases (Option 2 — Push a Tag Locally)
If you already bumped versions locally:
```powershell
git tag v0.2.2
git push origin main --tags
```
Any tag matching `v*.*.*` triggers the `stable-release` job directly (npm + PyPI + GitHub Release).

---

## 3. Manual GitHub Release (CLI)

If you want to create or edit a GitHub Release manually from your terminal using `gh`:
```powershell
gh release create v0.2.1 --generate-notes --title "Memmix v0.2.1" packages/python/dist/*
```
*(Or go to **GitHub → Releases → Draft a new release**, pick an existing tag like `v0.2.1`, click **Generate release notes**, and click **Publish release**.)*

---

## 4. All 5 Version Files Kept in Sync

| File | Field |
| --- | --- |
| `packages/cli/package.json` | `"version": "X.Y.Z"` |
| `packages/cli/src/bin.ts` | `.version('X.Y.Z')` |
| `packages/python/pyproject.toml` | `version = "X.Y.Z"` |
| `packages/python/src/memmix/__init__.py` | `__version__ = "X.Y.Z"` |
| `apps/web/src/components/LandingPage.tsx` | `softwareVersion: 'X.Y.Z'` |

---

## 5. Manual Local Fallback Publish (PowerShell)

```powershell
# 1. Node.js CLI -> npm
cd "C:\Users\Raghav Singla\Desktop\linux\Memmix\packages\cli"
npm whoami   # should print: singlaraghav (run `npm login` if not)
pnpm publish --access public --no-git-checks

# 2. Python CLI -> PyPI
cd "C:\Users\Raghav Singla\Desktop\linux\Memmix\packages\python"
Remove-Item -Recurse -Force dist, build, src\memmix.egg-info -ErrorAction SilentlyContinue
python -m build
python -m twine upload dist/*

# 3. Verify
npx memmix@latest --version
python -m pip install --upgrade memmix
python -m memmix --version
```
*(Note: On Windows with Application Control enabled, use `python -m pip` and `python -m memmix` if `pip.exe` or `memmix-py.exe` is blocked.)*

---

## 6. Troubleshooting

- **npm `404 Not Found` during `publish`**: Usually means missing/expired `NPM_TOKEN` or not logged into the `singlaraghav` account (`npm login`).
- **PyPI `400 File already exists`**: The version number was already uploaded. Bump the version before re-running (or delete stale files in `packages/python/dist/`).
- **Infinite CI loop after bump commit**: Always keep `[skip ci]` in automated version-bump commit messages.
