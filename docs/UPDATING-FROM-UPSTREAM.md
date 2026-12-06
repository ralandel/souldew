# Updating souldew Renaissance from upstream souldew – and releasing it

This is the runbook for bringing a new souldew release into souldew Renaissance and shipping it as
`X.Y.Z-r.N`. Every step below has been done for real (3.0.0-r.1 … 3.3.0-r.1). Read it top to bottom the first time;
afterwards the [checklist](#12-checklist) at the end is enough.

Contents

1. [How the fork is organised](#1-how-the-fork-is-organised)
2. [Prerequisites (machine and repository)](#2-prerequisites)
3. [Where the new souldew version comes from](#3-where-the-new-souldew-version-comes-from)
4. [Merge, don't rebase](#4-merge-dont-rebase)
5. [Step by step: bringing upstream in](#5-step-by-step-bringing-upstream-in)
6. [Resolving conflicts, file by file](#6-resolving-conflicts-file-by-file)
7. [Beyond the conflicts: the audit](#7-beyond-the-conflicts-the-audit)
8. [Version number and changelog](#8-version-number-and-changelog)
9. [Verifying before anything is pushed](#9-verifying)
10. [Commit, push, CI, tag: the release](#10-commit-push-ci-tag-the-release)
11. [When something goes wrong](#11-when-something-goes-wrong)
12. [Checklist](#12-checklist)
13. [History](#13-history)

---

## 1. How the fork is organised

| | |
|---|---|
| Fork repository | `github.com/ralandel/souldew` (remote `origin`) |
| Upstream repository | `github.com/souldewapp/souldew` (remote `upstream`) |
| The fork's branch | `renaissance` – everything souldew Renaissance ships is built from it |
| `main` on the fork | a mirror of upstream's `main`; its CI and "Website" runs fail on the fork – ignore them |
| Versions | `X.Y.Z-r.N`: `X.Y.Z` = the upstream version it is based on, `N` = the fork's release number on it (numeric, so `r.10` > `r.9`) |
| Release | pushing the tag `vX.Y.Z-r.N` runs `.github/workflows/release.yml` |
| Platforms | Windows only (Linux behind the repository variable `LINUX_RELEASE`, macOS behind `MACOS_RELEASE`) |

What makes souldew Renaissance different from souldew (keep all of it on every update):

- **Its own identity, so both apps install side by side**: name `souldew Renaissance`, app id
  `com.pkmnrenaissance.souldew`, data folder `%APPDATA%\souldew Renaissance`, local port `47391` (official: 47390),
  its own network id and MQTT topic root. The single source is **`shared/edition.mjs`** (`EDITION`); `package.json →
  build` repeats name and app id for electron-builder (checked by `test/edition.test.mjs`).
- **Its own servers**: MQTT broker, Nostr relay and STUN/TURN on the VPS `souldew.pkmnrenaissance.com`
  (`EDITION.brokers`, `signalRelays`, `iceServers`; configs in `deploy/`). `server/lib/csp.mjs` builds the page's CSP
  from them.
- **Up to 8 players** instead of 4: `EDITION.maxPlayers`, `ALL_SLOTS` / `MAX_PLAYERS` in `shared/slots.mjs`,
  `p[1-8]` instead of `p[1-4]` in the slot checks, colours `--p5`…`--p8` in the four themes and in `web/overlay.html`,
  layouts for 5–8 players in the CSS, at most 3 video watchers per player (`SCREEN.maxVideoWatchers` in
  `web/lib/sync.mjs`).
- **The official project's online services are off**, each behind an `EDITION` switch that also hides its settings:
  `liveRunsUrl: null` (Discord bot / Hall of Fame), `presence: false` ("playing now" heartbeat and the daily usage
  ping), `accounts: false` (souldew account, friends, souldew+, find a partner; server stub `accountsOff()`),
  `discordActivity: false` (3.1's Discord Rich Presence, which shows the official souldew Discord app). 3.2's Community
  hub is behind `accounts` too (only its rule templates stay, kept on this computer by the `accountsOff()` stub); 3.3's
  daily usage statistics and their one-time question behind `presence`; 3.2.2's GitHub star question behind
  `starAsk: false`.
- **Its own updates**: feed on the fork's GitHub releases, signed with the fork's own Ed25519 key
  (`package.json → updates.publicKey`), and **no `updates.countFeed`** (3.3: upstream asks api.souldew.app first); releases may have no macOS DMG (`scripts/release.mjs --no-mac`,
  `shared/update.mjs` accepts a feed without the top-level DMG).
- **Its own ROM hacks**: `shared/data/catalog-edition.json`, merged over upstream's `catalog.json` (Rising Ruby,
  Sinking Sapphire – 3DS games recognised by their contents fingerprint).
- **Installer**: `build/installer.nsh` → `SD_DATA_DIR` is the fork's data folder. Upstream hard-codes
  `SoulLink Studio`, which would delete the **official** app's data on uninstall.
- **Releases and CI on Windows only**, the tests through `scripts/test-ci.mjs` (retries a failed file once).
- **Changelog sections `## X.Y.Z-r.N` in French** (they become the release notes the app shows).

The guard tests for all of this live in **`test/edition.test.mjs`** (plus `test/slots8.test.mjs`,
`test/csp.test.mjs`, `test/installer-privacy.test.mjs`, `test/update.test.mjs`). When you gate something new, add
its guard there.

---

## 2. Prerequisites

On the machine (Windows):

- **Git** with push access to `origin` (SSH: `git@github.com:ralandel/souldew.git`).
- **Node 22.17 or later.** The default Node 22.13 lacks `module.registerHooks`: about 30 test files don't even load.
  Volta has 22.17 at `%LOCALAPPDATA%\Volta\tools\image\node\22.17.0\node.exe`. In Git Bash:
  ```bash
  export PATH="$LOCALAPPDATA/Volta/tools/image/node/22.17.0:$PATH"
  unset ELECTRON_RUN_AS_NODE   # set by the VS Code terminal: the Electron-runner tests fail with it
  node --version               # v22.17.0
  ```
  While `package.json` has conflict markers, Volta refuses to start `node` at all ("Could not parse project
  manifest") – call the `node.exe` above by its full path until `package.json` is resolved.
- No `gh` CLI and no Python are needed (the GitHub public API is enough to follow the CI, see §10).
- The release key `~/.config/souldew-renaissance/release-key.pem` is **only** needed to sign a feed by hand; the
  release workflow uses the repository secret `SLS_RELEASE_KEY` (same key).

On GitHub (`Settings › Secrets and variables › Actions`), already set up – check only if a release behaves oddly:

- secret `SLS_RELEASE_KEY` = the full contents of the PEM above. Without it the workflow creates a **draft** that no
  installed app sees.
- variables `MACOS_RELEASE` / `LINUX_RELEASE`: unset or not `true` = Windows only.

The remotes (once per clone):

```bash
git remote -v
# origin    git@github.com:ralandel/souldew.git
# upstream  https://github.com/souldewapp/souldew.git
git remote add upstream https://github.com/souldewapp/souldew.git   # only if it's missing
```

---

## 3. Where the new souldew version comes from

- **Upstream's `main` branch** is what you merge: each release lands there as a merge commit
  ("Merge souldew 3.1.0 into main"). `upstream/release/X.Y.Z` branches exist too, but `main` also carries the website
  and the follow-up fixes – always merge `upstream/main`.
- The upstream version is `"version"` in `upstream/main:package.json`; what changed is its `## X.Y.Z` section of
  `CHANGELOG.md` (plus *Known issues*).

```bash
git fetch upstream --tags
git log --oneline -1 upstream/main
git show upstream/main:package.json | grep '"version"'
git show upstream/main:CHANGELOG.md | sed -n '/^## 3.1.0/,/^## 3.0.3/p'     # adjust the two versions
MB=$(git merge-base renaissance upstream/main)
git log --oneline $MB..upstream/main | wc -l                                # commits to bring in
git diff --stat $MB upstream/main -- . ':!site' | tail -1                   # size, without the website
```

Read the upstream changelog section **before** merging: it tells you which new features may reach the official
infrastructure or assume 4 players (see §7).

---

## 4. Merge, don't rebase

"Rebasing renaissance on upstream" is done as a **merge of `upstream/main` into `renaissance`**, never as a
`git rebase`:

- A rebase rewrites every fork commit. The published tags (`v3.0.1-r.2`, …) would point at commits no longer on the
  branch, and `renaissance` would need a force-push.
- A merge keeps the history, needs no force-push, and the result is the same: all of upstream plus the fork's changes.
  Each merge commit documents what was decided for that version.
- Conflicts come up once per merge, not once per fork commit as in a rebase.

---

## 5. Step by step: bringing upstream in

Start from a clean, up-to-date `renaissance`:

```bash
cd /e/souldew
git status --short                      # must be empty
git checkout renaissance
git pull --ff-only origin renaissance
git fetch upstream --tags
```

Keep a way back, and work on a branch of your own:

```bash
git branch -f backup/renaissance-pre-310 renaissance     # name it after the version you're merging
git checkout -b merge-310 renaissance
git merge --no-ff --no-commit upstream/main
git diff --name-only --diff-filter=U                       # the conflicted files
for f in $(git diff --name-only --diff-filter=U); do echo "$f: $(grep -c '^<<<<<<<' "$f")"; done
```

`--no-commit` leaves the merge open: you resolve, audit and test before the merge commit exists.

To see a conflict with both sides:

```bash
awk '/^<<<<<<<|^=======|^>>>>>>>/{print NR": "$0; i=($0 ~ /^>>>>>>>/)?0:1; next} i{print NR"  "$0}' FILE | cut -c1-220
```

The part between `<<<<<<< HEAD` and `=======` is the fork's; between `=======` and `>>>>>>> upstream/main` is the
new upstream code.

To see what the fork changed in a file (and so what must survive):

```bash
MB=$(git merge-base renaissance upstream/main)
git diff $MB renaissance -- FILE      # the fork's side since the last merge
git diff $MB upstream/main -- FILE    # upstream's side
git log --oneline $MB..renaissance -- FILE
```

**The rule: take upstream's code and put the fork's change back on top**, rather than keeping the fork's old code
and losing upstream's new work. Typically: upstream's new lines + the fork's `EDITION` condition, `p[1-8]`, its own
name/folder.

If upstream implemented something the fork had done on its own (3.0.3: Boundless Black 2), prefer upstream's
version and drop the fork's duplicate entirely (code, data entries, tests). The fork's own copy would conflict on
every later merge. Say so in the changelog if behaviour changes.

Abort at any moment with `git merge --abort` (or go back with `git checkout renaissance` and delete the branch).

---

## 6. Resolving conflicts, file by file

These files conflict on almost every merge. The right resolution has always been the same:

| File | Resolution |
|---|---|
| `package.json` | `"name": "souldew-renaissance"`, `"version": "X.Y.Z-r.1"`. Never take upstream's `updates.countFeed` (3.3) nor its `publicKey`. Keep the fork's `build` (productName `souldew Renaissance`, appId, nsis names, `updates.repo` / `publicKey`). `build.dmg.artifactName` must stay `souldew-${version}-${arch}.${ext}` (the product name has a space; `release.yml` looks for `dist/souldew-<v>-arm64.dmg`). Take upstream's new scripts/dependencies. |
| `package-lock.json` | Two hunks (top and `packages[""]`): same name and version as `package.json`. Don't regenerate it. If dependencies changed, run `npm install --package-lock-only` afterwards and check the diff. |
| `CHANGELOG.md` | Order: **new `## X.Y.Z-r.1` (French)**, then upstream's new `## X.Y.Z` section(s), then the fork's previous `-r.*` sections, then the rest. See §8. |
| `electron/main.mjs` | Every `'souldew'`, `'studio.soullink.app'`, `'SoulLink Studio'`, `47390` becomes `EDITION.name` / `EDITION.appId` / `EDITION.dataFolder` / `EDITION.port`. New windows (3.0.3's run overview) get `title: EDITION.name`. 3.0.2's data folder move: `DEFAULT_DATA = join(APP_DATA, EDITION.dataFolder)`, maintenance profile `EDITION.maintenanceFolder`. |
| `server/app.mjs` | Keep every `EDITION.presence &&`, `EDITION.accounts`, `EDITION.discordActivity &&` condition on the services; widen new routes from `(p[1-4])` to `(p[1-8])`. |
| `scripts/release.mjs`, `shared/update.mjs`, `test/update.test.mjs` | Keep the fork's "no DMG" path: `--no-mac`, `dmg = null` allowed, a feed without the top-level `url` but with `assets`. Combine with upstream's additions (3.0.1: Intel DMG `--dmg-x64`, also optional). Keep both sides' tests. |
| `web/lib/sync.mjs` | Keep the fork's imports (`EDITION`, `ALL_SLOTS` from `shared/slots.mjs` – drop a local `const ALL_SLOTS = ['p1'…'p4']`), and `maxVideoWatchers` applied to upstream's video logic (3.1: `.slice(0, SCREEN.maxVideoWatchers)` on the stream slots). |
| `web/lib/linksession.mjs` | `SLOT_RE = /^p[1-8]$/`; any new inline `/^p[1-4]$/` becomes `SLOT_RE`. |
| `web/views/settings/online.mjs` | Each Discord / online item stays behind its `EDITION` switch; the Discord group shows when at least one of them is on. |
| `web/views/findpartner.mjs` | `if (!EDITION.accounts \|\| <upstream's own condition>) return null;` |
| `server/lib/accounts/index.mjs` | Upstream's new imports + `EDITION`; `createAccounts({ …upstream's params, enabled = … })` starts with `if (!enabled) return accountsOff({ hubDir });`. Any new method `server/app.mjs` calls on `accounts` (3.2: `pinUpload`, `pinMedia`) needs a stub in `accountsOff()`. |
| `docs/PRIVACY.md` | The fork's note on top (updated for what the new version would send), then upstream's text. |
| `web/app.mjs` | Union of both import lists (fork: `openExternal`, `LINKS`, `EDITION`). |
| `web/views/soullink.mjs` | Keep the fork's 3DS-hack join messages (`ctrHackRun`, `otherHackBuild`, `join.missingHack`) inside upstream's new code. |
| `server/lib/library.mjs` | Keep `ctrHackOf()` and the `info.fingerprint` lookup (3DS hacks) inside upstream's `describeRom`. |
| `shared/overlay.mjs`, `shared/trophies.mjs` | Imports: keep both (`MAX_PLAYERS`, `ALL_SLOTS` + upstream's new ones). |
| `web/i18n/en.json` | Keep both sides, then run `node scripts/extract-i18n.mjs` (it rebuilds `en.json` from the sources). |
| `web/i18n/{de,fr,es,it}.json` | Upstream's wording, with the fork's numbers: `2–8` instead of `2–4`, `p1 … p8`. After resolving: `grep -c '2–4' web/i18n/*.json` should give the same counts as before the merge (0). |
| Tests that check official behaviour (e.g. `test/apppolish302.test.mjs`, `test/buildhygiene.test.mjs`) | Don't delete them: make them edition-aware (expect the `EDITION` condition, the fork's artifact name) with a comment `(souldew Renaissance: …)`. |

Scripted edits help with long lines: write a small Node script into the scratchpad that replaces each
`<<<<<<< HEAD … ======= … >>>>>>> upstream/main` block with a function of `(fork, upstream)`, and run it with the
Volta `node.exe`. Check the result with `git diff upstream/main -- FILE`: the only differences left should be the
fork's.

Before going on:

```bash
git grep -n -E '^(<<<<<<<|>>>>>>>) ' -- . ':!*.png'    # must print nothing
git add -A
for f in $(git diff --cached --name-only --diff-filter=A HEAD); do git cat-file -e upstream/main:"$f" 2>/dev/null || echo "NOT FROM UPSTREAM: $f"; done
# only files you added on purpose may be listed (never ROMs, .3ds files, keys or temp files)
```

---

## 7. Beyond the conflicts: the audit

Git only reports lines both sides changed. A **new** upstream feature merges silently and can break the fork's
promises. Go through every point below on every merge (the commands use `MB=$(git merge-base renaissance
upstream/main)` from **before** the merge commit, i.e. while the merge is still open):

1. **Official infrastructure.** New URLs, sockets, IPC, client ids:
   ```bash
   git diff $MB upstream/main -- server shared web electron | grep '^+' \
     | grep -o -E "wss?://[a-z0-9.:-]+|https://[a-z0-9.-]+|souldew\.app|api\.souldew|accounts\.souldew|client_?[iI]d" | sort | uniq -c
   ```
   Cover/title-screen images from `raw.githubusercontent.com/libretro-thumbnails` are fine (already used). Anything
   pointing to `souldew.app`, the official Discord, the accounts service or the official bot gets an `EDITION`
   switch (default off), its settings hidden (`online.mjs`, `settingsindex.mjs → hidden: !EDITION.x`), and a guard
   test in `test/edition.test.mjs`. Examples: 3.0.1 usage ping → `EDITION.presence`, find a partner →
   `EDITION.accounts`; 3.1 Discord Rich Presence → `EDITION.discordActivity`.
2. **Account assumptions.** New code calling `useAccount`, `acct.`, `findPartner`, souldew+ / `plus` → gate it on
   `EDITION.accounts`.
3. **Four players.**
   ```bash
   git diff $MB upstream/main -- shared server web electron | grep '^+' \
     | grep -n -E "p\[1-4\]|'p4'|\"p4\"|<= ?4\b|=== ?4\b|length: 4|slice\(0, ?4\)|'p1', 'p2', 'p3', 'p4'"
   grep -rn "p\[1-4\]" shared server web electron --include=*.mjs
   ```
   Widen to `p[1-8]` / `ALL_SLOTS` / `MAX_PLAYERS`. New UI showing one colour per player must use `var(--pN)` (all 8
   exist) or `slotVar`.
4. **The official app's files and port.**
   ```bash
   git grep -n "SoulLink Studio\|souldew-maintenance\|souldew-data-folder\|47390\|studio.soullink.app" -- electron server shared web build
   ```
   Comments are fine; code must use `EDITION`. Anything the app writes **next to** its data folder (in `%APPDATA%`
   itself) needs a name of its own (3.0.2: the data-folder pointer → `EDITION.dataPointer`).
5. **Names shown to the player.** New windows, page titles (`<title>`, `document.title`), installer texts:
   `souldew Renaissance` / `EDITION.name`. (UI texts that say "souldew" in a sentence are kept.)
6. **The installer.** `git diff $MB upstream/main -- build/installer.nsh`: `SD_DATA_DIR` must stay the fork's folder.
7. **Workflows.** Upstream changes to `.github/workflows/ctr.yml` / `native.yml` merge in (the fork's `release.yml`
   calls them). Changes to `ci.yml` / `release.yml` must keep: Windows only, `npm run test:ci`, the `--no-mac` path.
8. **Run pack / network format.** If upstream adds a run-pack format (`soullink-studio/run-pack@N`) or a link
   protocol change, the changelog must tell everyone to update.

---

## 8. Version number and changelog

- First release on a new upstream version: **`X.Y.Z-r.1`** (3.1.0 → `3.1.0-r.1`). A fix on top of it:
  `3.1.0-r.2`, …
- Set it in `package.json` **and** `package-lock.json` (two places).
- `CHANGELOG.md` must have a `## X.Y.Z-r.N` section (the release workflow and `npm run release` take the notes from
  it; without it the release fails). Write it **in French**, in the fork's usual style:

```markdown
## 3.1.0-r.1

**souldew Renaissance passe en 3.1.0** (tous les détails, en anglais, dans la section 3.1.0 juste en dessous).
**Tout le monde doit mettre à jour …** (only if a run format / link protocol changed – say why)

- **Headline feature** : what the player sees, in one or two lines.
- … the upstream changes that matter to the group, in French …
- **Absent de souldew Renaissance** : what was switched off and why (official servers / identity).
- **Ce qui ne change pas** : jusqu'à 8 joueurs, le serveur de souldew Renaissance, les ROM hacks 3DS, Windows uniquement.
```

Don't promise anything not checked (e.g. "works with 8 players" for a mode only tested with 4 – say so instead).

---

## 9. Verifying

All with the Volta Node 22.17 on `PATH` and `ELECTRON_RUN_AS_NODE` unset (§2):

```bash
node scripts/extract-i18n.mjs          # every language "0 missing, 0 stale" (CI checks the same)
npx eslint .                           # no output = fine
node --test test/edition.test.mjs      # the fork's guards first – fast
node scripts/test-ci.mjs > test.log 2>&1; echo "exit $?"    # the whole suite, ~10 minutes
grep -E "^✖|ℹ (pass|fail)" test.log
```

Known **local-only** failures: `test/linkhost.test.mjs` and `test/engine.test.mjs` use the native binaries in
`tools/native/` if they exist. These are built locally and go stale when upstream changes the native code, so the
tests fail on new options. CI has no binaries and skips these tests; the release rebuilds them from source. To confirm:

```bash
mv tools/native ../native-stale && node --test test/linkhost.test.mjs test/engine.test.mjs; mv ../native-stale tools/native
```

A test that times something (`test/invitecode.test.mjs` "code expires", in-memory broker tests) can fail once in a full
parallel run and pass alone: `test-ci.mjs` retries failed files once, and so does CI.

Any other failure is real: usually an upstream test that checks official behaviour (make it edition-aware, §6) or a
merge mistake.

Optional, stricter: a clean clone (`git clone . ../souldew-check && cd ../souldew-check && npm ci && npm run lint &&
npm run test:ci`) with the latest Node 22.x and 24.x – exactly what CI runs.

---

## 10. Commit, push, CI, tag: the release

### 10.1 The merge commit

```bash
git add -A
git commit -F msg.txt     # see the template below
git log -1 --format=%P    # two parents: the previous renaissance tip and upstream/main
```

Commit message template:

```
souldew Renaissance 3.1.0-r.1: souldew 3.1.0 merged in

Upstream main (souldew 3.1.0) merged into renaissance, the fork's changes kept.

- <each decision: what was gated on EDITION, what was widened to 8 players,
  what of the fork was dropped in favour of upstream, renamed files/folders>
- Tests: <new guards in test/edition.test.mjs, upstream tests made edition-aware>
- CHANGELOG: 3.1.0-r.1 section (French).
```

### 10.2 Push the branch and wait for CI

```bash
git checkout renaissance
git merge --ff-only merge-310        # fast-forward only: renaissance had no new commit meanwhile
git push origin renaissance          # never --force
git branch -d merge-310
```

Follow the CI (public API, no login needed):

```bash
SHA=$(git rev-parse HEAD)
curl -s "https://api.github.com/repos/ralandel/souldew/actions/runs?head_sha=$SHA" | grep -E '"(name|status|conclusion)"'
# then, with the run id:
curl -s "https://api.github.com/repos/ralandel/souldew/actions/runs/<RUN_ID>/jobs" | grep -E '^      "(name|conclusion)"'
```

Both jobs (`windows-latest`, Node 22 and Node 24) must be `success`. **Don't tag before CI is green**: a tag can't
be deleted later (see §11), so a failed release costs a version number.

### 10.3 Tag = release

```bash
git tag -a v3.1.0-r.1 -m "souldew Renaissance 3.1.0-r.1"
git push origin v3.1.0-r.1           # push ONLY the tag, not --tags
```

The tag must equal `"v" + package.json version`. This starts `.github/workflows/release.yml`:

1. builds the 3DS part (`ctr.yml`) and the fast player / link host (`native.yml`) for Windows from source,
2. builds the Windows installer `souldew-<v>-win-x64-setup.exe` (runs the tests again),
3. publishes the GitHub release with the installer and **`latest.json`**, the update feed signed with
   `SLS_RELEASE_KEY`. The macOS and Linux jobs show as *skipped*.

Follow it the same way (`.../actions/runs?branch=v3.1.0-r.1`); it takes from tens of minutes to an hour.

### 10.4 Check what was published

```bash
curl -s https://api.github.com/repos/ralandel/souldew/releases/tags/v3.1.0-r.1 | grep -E '"(draft|prerelease|name|browser_download_url)"'
# "draft": false, "prerelease": false, the installer and latest.json listed
```

Then prove that **installed apps will take it**, using the update code of the previous release (that's what the
players run):

```bash
PREV=v3.0.3-r.1                       # the release the players have now
D=$(mktemp -d); mkdir -p $D/shared $D/electron
for f in shared/update.mjs shared/edition.mjs electron/update-core.mjs; do git show $PREV:$f > $D/$f; done
git show $PREV:package.json > $D/pkg.json
curl -sL https://github.com/ralandel/souldew/releases/download/v3.1.0-r.1/latest.json -o $D/latest.json
cat > $D/check.mjs <<'EOF'
import { readFileSync } from 'node:fs';
const feed = JSON.parse(readFileSync(new URL('./latest.json', import.meta.url)));
const pub = JSON.parse(readFileSync(new URL('./pkg.json', import.meta.url))).updates.publicKey;
const u = await import('./shared/update.mjs');
const core = await import('./electron/update-core.mjs');
core.verifyFeedSignature(feed, pub);                       // throws if the signature is wrong
const v = u.validateFeed(feed);
console.log('signature OK; action:', u.actionFor(v, process.argv[2], { platform: 'win32', arch: 'x64' }),
  '| asset:', u.assetFor(v, 'win32', 'x64').name, '| sha256:', u.assetFor(v, 'win32', 'x64').sha256);
EOF
node $D/check.mjs 3.0.3-r.1          # expect: signature OK; action: install
curl -sL https://github.com/ralandel/souldew/releases/download/v3.1.0-r.1/souldew-3.1.0-r.1-win-x64-setup.exe -o $D/setup.exe
sha256sum $D/setup.exe               # must equal the sha256 printed above
```

Installed apps check the feed every few hours and offer the update themselves.

---

## 11. When something goes wrong

| Problem | What to do |
|---|---|
| Release workflow failed (flaky test, runner problem) | Fix if needed, bump to the next `-r.N` in `package.json`, `package-lock.json` and the CHANGELOG (rename the section), commit, push, wait for CI, tag the new version. **Deleting or moving a pushed tag is not possible** (blocked, and installed apps may already have seen it). |
| Release ended as a **draft** | `SLS_RELEASE_KEY` is missing or wrong. Fix the secret and release the next `-r.N` (or finish by hand with `npm run release` and the local key – see `docs/DEVELOPMENT.md › Releasing`). |
| `latest.json` signature refused by the check in §10.4 | The secret isn't the key matching `updates.publicKey`. **Never change `updates.publicKey`**: installed apps would refuse every future update. Fix the secret instead. |
| CI red on "Translations complete" | Run `node scripts/extract-i18n.mjs`, commit the changed `web/i18n/*.json`. (Upstream sometimes commits an unsorted `en.json`.) |
| A job log is needed | GitHub job logs need a login: open the run page in a browser and look for the `not ok` / `✖` line. |
| Merge went badly | Before pushing: `git merge --abort`, or `git checkout renaissance && git branch -D merge-310`. After pushing (but before tagging): fix forward with a new commit; `backup/renaissance-pre-310` holds the old tip. Never force-push `renaissance`. |
| A friend's app doesn't see the update | It only sees non-draft, non-prerelease releases with a valid feed for its platform (Windows). Settings › About › check for updates; the release page has the installer as a manual fallback. |
| VPS / sync problems | See `deploy/README.md`. Only the souldew services (`/etc/nginx/sites-available/souldew`, Mosquitto, coturn, the `souldew-nostr` container) belong to the fork. Nothing else on that server (other sites, databases, APIs) may be touched. |

Never:

- change `updates.publicKey` or lose the release key;
- `git push --force` on `renaissance`, or delete/move published tags;
- let the app use the official data folder, port, app id, network id or MQTT topics;
- commit ROMs, `.3ds` files, keys or `.env` files (the user's hack files at the repository root are gitignored).

---

## 12. Checklist

```
[ ] git status clean, on renaissance, pulled; git fetch upstream --tags
[ ] read upstream's CHANGELOG section for the new version
[ ] backup/renaissance-pre-XYZ branch; merge-XYZ branch; git merge --no-ff --no-commit upstream/main
[ ] conflicts resolved per §6 (upstream's code + the fork's change on top); no markers left
[ ] audit §7: official infra, accounts, 4 players, official files/port, titles, installer, workflows, formats
[ ] new EDITION switches + hidden settings + guard tests in test/edition.test.mjs
[ ] version X.Y.Z-r.1 in package.json + package-lock.json (2 places)
[ ] CHANGELOG: ## X.Y.Z-r.1 in French on top, then upstream's sections, then the old -r sections
[ ] extract-i18n: 0 missing / 0 stale; eslint clean; edition tests; full test-ci (only stale-native failures)
[ ] merge commit with the decisions listed; renaissance fast-forwarded; pushed (no force)
[ ] CI green on Node 22 and 24
[ ] tag vX.Y.Z-r.1 pushed (only the tag); release workflow green
[ ] release not draft; latest.json verified with the previous release's code; installer sha256 matches
```

---

## 13. History

| Fork release | Upstream | Notable decisions |
|---|---|---|
| 2.8.3-r.1 … r.3 | 2.8.3 | Own identity, own sync servers, 8 players, own updates and key; 3DS hacks in `catalog-edition.json`. |
| 3.0.0-r.1 / r.2 | 3.0.0 | First merge (not rebase). souldew account / souldew+ off (`EDITION.accounts`, `accountsOff()`); Play together 2–8; installer `SD_DATA_DIR` fixed; releases and CI Windows only, `test-ci.mjs`. |
| 3.0.1-r.1 | 3.0.1 | Usage ping → `EDITION.presence`; find a partner → `EDITION.accounts`. |
| 3.0.1-r.2 | – | The fork's own Boundless Black 2 support. |
| 3.0.3-r.1 | 3.0.2 + 3.0.3 | Upstream's Boundless Black 2 replaces the fork's (cheats/link/raids off for it). Data-folder move: own pointer file and maintenance profile (`EDITION.dataPointer`, `maintenanceFolder`). Run overview window titled with `EDITION.name`. Optional Intel DMG alongside the optional arm64 DMG. |
| 3.1.0-r.1 | 3.1.0 | Challenge modes in (slot-generic; `/wild/` route widened to p1–p8). Discord Rich Presence off (`EDITION.discordActivity`): it uses the official souldew Discord app. Per-partner video/stills kept with the fork's cap of 3 video watchers. |
| 3.3.0-r.1 | 3.2.0 … 3.3.0 | Community hub off with the account (rail entry, route, legal links, Popular templates); its local rule templates kept through `accountsOff({ hubDir })` (a template's `app_version` must be X.Y.Z → the fork's `-r.N` is cut). Daily usage stats + their question behind `EDITION.presence`; star question and Help button behind the new `EDITION.starAsk`. No `countFeed`: updates only from the fork's GitHub. Partner pictures to the area windows (`web/lib/relaymsg.mjs`) widened to `ALL_SLOTS`. |
