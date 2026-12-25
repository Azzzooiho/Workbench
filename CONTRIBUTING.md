# Working on Workbench

You need Go, Node 22 and, for the installer, Docker.

```bash
npm --prefix web ci
```

```bash
make dev
```

This serves <http://localhost:7425> with its data in `dev-data`. The setup code is in `dev-data/setup-code`.

| Command | What it does |
| --- | --- |
| `make test` | Unit tests |
| `make lint` | Code style |
| `make browser` | Clicks through the program in a real browser |
| `make deb` | Builds the package |
| `test/install/run.sh 12 dist/*.deb` | Installs it on a clean Debian 12 |
| `make licenses` | Writes `THIRD-PARTY.md` again after changing dependencies |

Everything a person reads is in `web/src/locales/en`. A test refuses words in the code. The tone is described in the [house style](docs/house-style.md).

## Signing key

Releases are signed with [minisign](https://jedisct1.github.io/minisign/). Do this once, on your own computer. Never share or upload `workbench.key`, except into the secret in step 3.

1. Make the key. It is protected by where you keep it, so keep a copy somewhere safe.

   ```bash
   minisign -G -W -p workbench.pub -s workbench.key
   ```

2. Put the last line of `workbench.pub` in `packaging/signing.pub` and `internal/release/signing.pub`, and in `SIGNING_KEYS` in `packaging/install.sh`. This half is public.
3. On GitHub: **Settings**, **Secrets and variables**, **Actions**, **New repository secret**. Name it `MINISIGN_SECRET_KEY` and paste the whole content of `workbench.key`.

To replace the key, add the new public line below the old one in all three places and publish a release that is still signed with the old key. After that, put the new key first and change the secret.

## Release

1. In `CHANGELOG.md`, change `## [Unreleased]` to the version and date, such as `## [0.1.0] - 2026-12-25`.
2. On GitHub: **Actions**, **Release**, **Run workflow**. Type the version.

It runs all tests, builds, signs and publishes.
