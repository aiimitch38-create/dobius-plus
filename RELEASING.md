# Releasing Dobius+

How to build Dobius+ and put it on a Mac: the everyday local install, and the signed release
build. Every command here is checked against the repo by
`dobius/config/scripts/check-docs-references.test.mjs`; if you change a script, flag or exit
code, update this file in the same commit.

## What is being built

- The app is **Dobius+ V2**, the code under `dobius/`. Its version is the `version` field in
  `dobius/package.json`.
- The repo root (`electron/`, `src/`, `package.json` at version 1.0.x, `electron-builder.yml`) is
  the **legacy V1 app**. Never package or ship it. The root `package.json` scripts without a
  `legacy:` prefix just forward to `pnpm --dir dobius …`.
- All commands below run from the repo root, `~/Projects (Code)/Dobius/dobius-plus`, with pnpm.
  Do not use npm.
- The repo pins Node 24 (`dobius/package.json` `engines.node`, `dobius/.nvmrc`).
  `pnpm --dir dobius run check:node-toolchain` prints the active and required versions.

## Local build and install (the everyday path)

There is exactly one way to put a build into `/Applications/Dobius+.app`:

```bash
pnpm --dir dobius run build:unpack
scripts/install-dobius-gated.sh dobius/dist/mac-arm64/Dobius+.app
```

`build:unpack` does, in order:

1. `config/scripts/check-node-toolchain.mjs --warn-only` — warns (does not stop) when the active
   Node is not 24.
2. `config/scripts/electron-builder-with-build-number.mjs --snapshot-source` — records the source
   state (branch, commit, dirty flag, diff digest, tag) BEFORE compiling.
3. `pnpm run build` — the full graph: typecheck, relay, electron-vite, web, CLI, native helper.
4. `pnpm run ensure:electron-runtime`.
5. electron-builder `--dir` through the same wrapper, which hands out the next machine-wide build
   number (counter file `~/.dobius-build-number`, becomes `CFBundleVersion`) and seals the
   pre-compile source record into the app as `Contents/Resources/BUILD-PROVENANCE.json`. If the
   tree changed during the compile, packaging stops.

Packaging also checks bare runtime imports in the compiled main, CLI, and shared JavaScript
against the dependencies copied to the bundle's Resources/node_modules directory. After installing, verify the
packaged CLI with `dobius status --json`; a successful GUI launch alone does not validate the CLI.

The output path above is for an Apple-silicon Mac (it is the path the retired scripts print).

`scripts/install-dobius-gated.sh` then:

1. checks that `python3` and its helpers (`scripts/semver-compare.py`, `scripts/source-state.py`,
   `scripts/bundle-manifest.py`, its sibling `scripts/bundle-resource-contract.py`, and
   `scripts/install-record.py`, plus `scripts/install-source-history.py`) are present;
2. takes the lock `~/.dobius-install.lock` (waits up to 300 s for another install; a stale lock
   is reported, never broken);
3. refuses a build from another branch than the installed one unless `--take-over`;
4. refuses a build whose version is not valid SemVer, and one that is OLDER than the installed
   app (SemVer precedence: `2.0.0-rc.1` is older than `2.0.0`) unless `--allow-downgrade`;
5. checks that the candidate commit includes the installed release's commit. A higher version
   and `--take-over` do not bypass this check. Integrate the installed release branch before
   rebuilding. An identity-verified rollback from the retained rollback path remains supported;
6. copies the build to a stage beside the app, prepares the install record, and validates the
   stage (Info.plist, executable, arch, `app.asar`, and every artifact in
   `scripts/bundle-manifest.py`). The manifest inspects the bounded `out/main` JavaScript graph
   for the catalog RPC methods `data.catalog.roots` and `data.catalog.page`, including packed
   chunks and files in `app.asar.unpacked`. When either method is present, or either catalog
   helper resource is present, both
   `Contents/Resources/data-catalog/descriptor-directory-bridge.py` and
   `Contents/Resources/data-catalog/native-root-identity.py` must be readable, non-empty regular
   files below `Contents/Resources`; symlinked helpers or parent directories are refused. A
   legacy bundle with neither catalog RPC code nor either helper remains eligible, so the
   documented rollback command can restore builds from before the catalog feature. Malformed or
   oversized capability graphs fail closed. The same bounded main-code inspection requires all
   nine `Contents/Resources/adam-telegram/` runtime assets when the compiled Adam bridge or any
   part of its resource tree is present: seven Python modules, the reviewed Hermes policy
   manifest, and its maintained patch. Legacy bundles without that feature remain eligible.
   Nothing is written into the bundle, so its code
   signature stays intact;
7. only then requests app quit (the terminal daemon and its shells keep running), applies the
   existing scoped main/Chromium quit signals, and verifies the main process has exited before
   swapping. If the main app survives, it refuses before the swap and keeps the installed bundle
   and rollback state; otherwise it swaps the stage in with one atomic rename, writes the install
   record, keeps ONE rollback copy (with its record), removes the `dobius/dist` build copy,
   re-registers the app with LaunchServices and relaunches it;
8. logs the install to `~/.dobius-install-history.log`.

Any failure before the swap leaves the installed app untouched and running.

### Capacity helper foundation (installer integration pending)

`scripts/install-space.py` is a read-only calculation helper. It is **not yet called by
the installer** and does not protect a build or installation by itself. It uses the
existing private monitor configuration's critical reserve and safety margin without
changing that configuration, root enrollment, thresholds or live monitor state.

Given a complete conservative staging estimate C, capacity A and total volume size T,
the calculation requires:

- Before staging: A >= C + max(criticalBytes, ceil(T * criticalFraction)) + safetyMarginBytes.
- After staging: A >= max(criticalBytes, ceil(T * criticalFraction)) + safetyMarginBytes.

The helper interprets the validated fraction's decimal string representation exactly
and takes the ceiling with integer arithmetic. Out-of-range integer fractions refuse
before float conversion; policy values and the existing monitor logic are unchanged.

The second sample already includes the stage's allocated space; it must not charge
the copy twice. An unknown estimate before staging, unavailable/private-policy failure,
invalid arithmetic or unavailable capacity explicitly refuses. No default candidate
size, threshold override, purgeable-space credit or deletion is used. Capacity is
sampled through an explicit local destination directory descriptor and is an observation,
not an OS reservation or a claim that enrolled monitor roots are trusted/available.

Tests use only the Python standard library and temporary fixtures under this worktree:

```sh
python3 -B -m unittest discover -s dobius/config/scripts -p test_install_space.py -v
python3 -B -m unittest discover -s dobius/config/scripts -p test_install_candidate.py -v
```

The advisory helper now accepts `--candidate` instead of `--staging-bytes` to use
`scripts/install-candidate-measurement.py`. It walks only the explicit candidate using
directory descriptors, without reading file contents or following directory symlinks.
Candidate and destination directory inputs must be absolute canonical paths.
Regular hardlink entries are charged independently, sparse/clone savings are not credited,
and each entry receives a metadata allowance. Extended attribute names and value lengths
are queried through bounded native metadata calls; values are not read. Defaults bound
the traversal to 50,000 entries, depth 64, 2 MiB of names and two seconds of cooperative
elapsed time. Attribute names/counts/value sizes are bounded separately. Stalled filesystem
calls cannot be preempted by this cooperative budget. Partial/error/foreign-mount scans
refuse instead of returning a partial estimate.

Only lexically internal relative symlinks are supported. Their text and own metadata are
measured; targets are not traversed or certified to exist. Absolute/escaping links and
special files refuse. Darwin link metadata requires the interpreter's `os.O_SYMLINK`
capability; if absent, the API raises `unsupported_metadata_platform` and the CLI refuses
with exit 12 / `candidate_unmeasurable`, without a partial receipt. This is a capability
requirement, not a promise of Apple Python success or a binding for future consumers.
Source identity, modes, sizes, timestamps and attribute shapes feed
a receipt; `verify_candidate` repeats the bounded scan and rejects changed receipts. The
separate manifest digest omits filesystem identity/timestamps so a tiny copy fixture can
compare its structure. It is **not a file-content or signature verification**. `complete`
means the metadata scan finished, and `contentVerified` remains false. Same-user mutation
after revalidation is still possible. No producer enrollment or live policy is changed.

Before connecting this helper to the installer, finish copy-platform metadata/ACL validation,
source/stage transaction binding, same-volume backup verification, capacity revalidation
before quit and full isolated transaction regressions (including signals and records).
The current fixtures include a tiny copy/preflight sequence and a real installer invocation
against an intentionally invalid temporary bundle that refuses before quit; they do not
prove a successful installer transaction or native bundle-copy upper bound. Preserve existing installer
locking, ancestry, manifest, atomic swap and paired rollback records. There is no new
installer option or bypass. POSIX descriptor sampling is supported by this source slice;
Windows capacity support, packaged tests and installed acceptance remain pending.

`scripts/install-transaction-layout.py` adds a separate read-only layout observation API.
It is not called by the installer or capacity CLI and grants neither admission nor stage
ownership. Its caller must provide a verified descriptor-based directory opener.

- `capture_layout` observes a canonical absolute destination, its derived sibling stage,
  an existing backup directory, rollback directory and paired record metadata. A preexisting
  stage of any type refuses without deletion, including a dangling symlink. Missing backup
  directories refuse without creation. Backup and destination parents must share a device;
  overlapping paths/observed identities and redirected components refuse. Darwin spelling
  aliases are conservatively checked without assuming case-sensitive volume semantics.
- `bind_stage` compares the stage pathname to a caller-held directory descriptor and
  rechecks the earlier destination/backup/record observations. It borrows and never closes
  the caller's descriptor. The caller still has to prove how that stage was created.
- `verify_layout` repeats the observation and refuses changed path identities or recorded
  metadata. All three operations include descriptor teardown in their cooperative deadline.
  This does not fence a mutation after verification, reserve space, authenticate records,
  recursively certify bundle contents or replace manifest/provenance checks. JSON receipts
  explicitly retain `ownershipVerified:false` and `enforcedByInstaller:false`.

The current layout scope requires existing disjoint backup and destination-parent
directories. Provisioning a missing backup parent under a future transaction lock,
stage-creation ownership, cleanup ownership, source/copy receipt binding, pre-quit capacity
resampling and signal/record/swap regressions remain required. Production interpreter
selection is unresolved; no executable is selected or pinned by this API. In particular,
Apple's framework-link measurement remains unsupported as documented by capability tests.

Its small POSIX fixtures can run under an explicitly selected test interpreter:

```sh
python3 -B -m unittest discover -s dobius/config/scripts -p test_install_layout.py -v
```

`scripts/install-stage-ownership.py` is a separate, unused lifecycle API for an empty
pre-copy stage. `create_stage` verifies a before-stage layout observation, then uses
exclusive descriptor-relative `mkdir` (mode 0700), compares creation/open identities and
retains its own parent/stage descriptors. Existing entries, including dangling symlinks,
refuse without adoption or deletion. A plain observation cannot construct a `StageOwner`;
live handles cannot be copied or serialized. This is a process-local resource contract,
not a security sandbox against arbitrary code in that process.

`cleanup_empty` revalidates layout/path/descriptor identity and uses only `rmdir` on the
owned stage name. Kernel nonempty refusal preserves copied files, nested directories and
symlinks; there is no recursive removal or force option. Identity uncertainty disarms
cleanup and preserves the path. Successful empty removal is idempotent. Explicit
`disarm_cleanup`, `close` and context exit irreversibly retire cleanup authority before
closing owned descriptors; context exit never implicitly removes a stage. Disarm is
required before a potential quit/swap window so an old bundle cannot become cleanup data.

Deadlines are cooperative and include validation and cleanup descriptor teardown. A
deadline failure before removal preserves the stage. A failure after a completed empty
`rmdir` cannot undo it: state remains `removed` and subsequent calls cannot remove again.
Creation/validation failure after `mkdir` leaves the uncertain stage for explicit recovery.

The caller must hold a cooperating exclusive transaction lock and retain exclusive handle
lifetime; this API acquires neither. POSIX mkdir/stat/open and check/rmdir are not atomic
identity operations. Hostile same-user rename races (including before the first creation
identity sample), mutation after validation and crashes remain outside this unused slice's
guarantees. Empty-only removal prevents recursive data loss but does not prove a production
transaction safe. A future consumer needs stronger ownership/recovery integration.

Neither the installer nor capacity CLI calls this API. Snapshots retain
`enforcedByInstaller:false` and `contentVerified:false`; no interpreter is bound. Populated
or interrupted-copy cleanup is not implemented. Existing `cp -R source stage` semantics
assume an absent stage and must not be blindly reused with this precreated directory.
Copy-root/ACL/signature preservation, capacity gates, record/signal/swap/rollback behavior
and native acceptance still need isolated transaction coverage before production wiring.

On a caller-reported copy interruption, `preserve_interrupted_copy` is a refusal-only
operation: it transitions an active handle to irreversible `recovery_required` before
closing descriptors and returns `removed:false` / `interrupted_copy_requires_recovery`.
It never scans, moves or deletes data and makes no claim that the path exists, remains
owned or contains a valid copy. Refusal does not require working metadata or clocks.
Empty stages are preserved too; draining their contents later cannot reactivate cleanup.
Close/disarm/context operations retain the recovery state. Already retired (including
before-swap) and removed handles stay terminal and cannot reacquire an unowned stage.
If descriptor release raises, recovery is already recorded in the live handle and retry
still cannot delete. Snapshots remain diagnostic and cannot reconstruct cleanup authority.

There is no safe populated-stage deletion contract here. That would require a trustworthy
immutable inventory of copy-produced entries, binding it to current source/stage/provenance
identities, an enforced exclusive lock/descriptor lifetime and a fenced native removal
operation that cannot cross into replaced or unowned data. These prerequisites, crash
recovery and consumer/runtime binding remain unresolved. Until then, explicit preservation
is the supported interrupted-copy outcome; it retains disk usage rather than reclaiming it.

Small candidate-local ownership fixtures, without installer execution:

```sh
python3 -B -m unittest discover -s dobius/config/scripts -p test_install_stage_owner.py -v
python3 -B -m unittest discover -s dobius/config/scripts -p test_install_stage_recovery.py -v
```

### Flags

| Flag | Use it when |
|---|---|
| `--take-over` | The installed app was built from another branch and you mean to replace it. Tell that lane. |
| `--allow-downgrade` | You really mean to install an older version, or the installed app has no valid version. |
| `--allow-history-divergence` | You explicitly reviewed and accept replacing the installed release with source that omits its history. Never add this automatically to overcome a failed gate. |

`--take-over` never bypasses the version guard, and `--allow-downgrade` never bypasses the branch
check. Neither bypasses source ancestry. Any other option is refused.

### Installer exit codes

| Exit | Meaning | Installed app |
|---|---|---|
| 1 | Bad arguments: unknown option, no bundle at the path, missing install folder, or the path is the installed app itself | untouched |
| 3 | The installed app belongs to another branch; re-run with `--take-over` if you mean it | untouched |
| 4 | Another install held the lock for longer than the wait | untouched |
| 5 | Version guard: the build has no valid version, or it would downgrade (or the installed version is invalid) | untouched |
| 6 | Copying the build to the stage failed | untouched |
| 7 | The staged copy is not a runnable, complete build (lists the missing artifacts) | untouched, never quit |
| 8 | The atomic swap failed | untouched, relaunched |
| 9 | `python3` or an installer helper is missing, or the installed app's record cannot be looked up, so the guards cannot run | untouched |
| 11 | Candidate source omits the installed commit, or the ancestry cannot be verified | untouched; never quit |
| 10 | The main app is still running or its exit could not be verified after the scoped quit attempt | untouched; staged copy removed and unchanged app reopened |
| 130 | Interrupted (Ctrl-C or TERM); a partial stage is removed. A signal that lands between the quit and the rollback move waits until the swap, the install record and the rollback copy are done | relaunched if it was quit |

### Rollback

Every install that replaced an app keeps the previous one at
`~/Library/Application Support/dobius-plus-install-backups/Dobius+.previous` (no `.app` suffix,
so macOS never registers it as a second app). The installer prints the exact command; it is:

```bash
scripts/install-dobius-gated.sh "$HOME/Library/Application Support/dobius-plus-install-backups/Dobius+.previous" --take-over --allow-downgrade
```

### Install record

The installer records whose build is installed (branch, commit, repo, dirty, tag, version,
buildNumber, artifactSha256, install time) OUTSIDE the app, so the app's code signature stays
valid (`codesign --verify --deep --strict "/Applications/Dobius+.app"` passes):

- the installed app: `~/Library/Application Support/dobius-plus-install-backups/INSTALL-PROVENANCE.json`
- the rollback copy:
  `~/Library/Application Support/dobius-plus-install-backups/Dobius+.previous.INSTALL-PROVENANCE.json`. A rollback reinstall
  takes its source state from this record when the bundle has no build record.

```bash
cat "$HOME/Library/Application Support/dobius-plus-install-backups/INSTALL-PROVENANCE.json"
```

Each record carries `bundleIdentity` (a hash of the bundle's Info.plist and code seal, see
`scripts/install-record.py`); readers use it only for the bundle it names. An app installed
before this change has its record inside the bundle at `Contents/Resources/INSTALL-PROVENANCE.json`,
and readers fall back to that.

### Retired entry points

`build-and-install.sh` and `scripts/install-dobius-v2.sh` are retired. They only print the two
commands above and exit 1. Never write to `/Applications/Dobius+.app` by hand (copy, move or
delete); the global install-gate hook blocks it and the gated script is the only path it allows.

### Stopping the app by hand

Never kill by bundle path (a pattern like `Dobius+.app`): the terminal daemon runs from inside
the bundle as a `Dobius+ Helper` process, and killing it ends every live terminal session.
The installer's own quit uses `pkill -a -x "Dobius\+"` (main app only) and
`pkill -f "Dobius\+ Helper.*--type="` (Chromium helpers only), then checks that the main app
process is gone before replacing its bundle. A surviving main process or an inconclusive process
check makes the installer refuse with exit 10; it does not broaden the kill scope.
The wait and final check match the exact `Dobius+` process name, so valid command-line arguments
such as `--remote-debugging-port` do not hide the running app.

## Versions and tags

- `dobius/package.json` `version` is set by a person, on purpose, as SemVer. Builds never rewrite
  it. It is the only thing the downgrade guard compares.
- Each local build gets the next build number automatically. macOS shows it as
  "Version 2.0.0 (57)". It orders builds on this machine only and never makes an older version
  look newer.
- Moving forward (rc.1 → rc.2 → 2.0.0 → 2.0.1) installs with no flag. Reinstalling the same
  version is allowed. Anything older needs `--allow-downgrade`.
- A release is an annotated tag `v<version>` on a clean commit. The install record
  (`tag`, `commit`, `dirty`, `version`, `artifactSha256`) lets you check an install against
  the tag.

## Signed release build (other Macs)

Auto-update is **off** in this build. `dobius/src/main/dobius-disconnect.ts` sets
`DOBIUS_SERVICES_DISCONNECTED = true`, and `dobius/src/main/updater-policy.ts` also requires
`DOBIUS_ENABLE_DOBIUS_UPDATES=1` in a packaged app. Publishing a GitHub release therefore updates
nobody: every Mac, including this one, installs through the gated installer. Turning updates back
on is a code change and a separate decision.

To produce signed, notarized artifacts:

```bash
pnpm --dir dobius run build:mac:release
```

It stops before building unless:

- the active Node is 24 (strict `config/scripts/check-node-toolchain.mjs`, no `--warn-only`);
- these environment variables are set (checked by `config/scripts/verify-macos-release-env.mjs`):
  `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`, `CSC_LINK` (the Developer ID
  certificate file), `CSC_KEY_PASSWORD`. Keep them in your shell or keychain, never in the repo.

With `DOBIUS_MAC_RELEASE=1` (set by the script), `dobius/config/electron-builder.config.cjs` turns
on the hardened runtime, notarization and forced code signing, using the entitlements in
`dobius/resources/build/entitlements.mac.plist`. Output goes to `dobius/dist/`:

- `dobius-plus-macos-arm64.dmg` and `dobius-plus-macos-x64.dmg` (`dmg.artifactName`);
- a `.zip` per arch with electron-builder's default name (no `artifactName` is set for it);
- the unpacked apps (for example `dobius/dist/mac-arm64/Dobius+.app`), plus any update metadata
  electron-builder writes, which only matters if auto-update is ever re-enabled.

The DMG file itself is not signed: the config sets no `dmg.sign`, and electron-builder's default
is `false`. The app inside it is signed and notarized.

`build:mac:release` does not use the build-number wrapper: `CFBundleVersion` is the plain version
and no `Contents/Resources/BUILD-PROVENANCE.json` is sealed, so a gated install of it records the source state at
install time (`"sourceStateFrom": "install"`).

Check the app before handing it to anyone:

```bash
spctl -a -vvv dobius/dist/mac-arm64/Dobius+.app
```

Expected: `accepted` with `source=Notarized Developer ID`.

The release target in the config is GitHub `statusdigitalmarketing/dobius-plus`. The workflows
under `dobius/.github/workflows/` are inherited from the upstream engine; GitHub only runs
workflows from the repository root's `.github/`, so they do not run for this repo. Upload
artifacts by hand with `gh release upload` if you publish one.

## Local signing (optional)

Local builds (`build:unpack`, `build:mac`) sign with `CSC_NAME` if set, otherwise the first
keychain identity found in this order: Developer ID Application, Apple Distribution, Apple
Development, `Dobius Local Signing`. With none of these they are signed ad-hoc, and macOS then
treats each build as a new app (permission grants for microphone, accessibility and screen
recording are dropped). A self-signed `Dobius Local Signing` certificate keeps one identity
across builds.

## Preventing UI regressions during local installs

A version bump orders packages; it does not bring newer UI commits into an older checkout.
Before building, read the installed provenance and integrate its source branch into an isolated
worktree. Keep the existing checkouts intact. Use a committed source checkpoint for the release,
and verify the actual Board/Home interface and changed voice placements in a running app before
reporting completion. CLI reachability alone is not visual acceptance.

The source-history gate rejects an older/divergent source line even when its package version is
higher and `--take-over` is present. `--allow-history-divergence` is a separate explicit exception;
it is not part of the everyday build/install command or the documented rollback command.
