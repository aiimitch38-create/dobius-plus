# Dobius+ V2

This is Carson's current Dobius+ source in **aiimitch38-create/dobius-plus**.
The maintained branch is **integration/dobius-current**. It preserves the
installed 2.4.8 / build93 history and removes the obsolete root V1 application.

| Location | Purpose |
| --- | --- |
| `dobius/src/` | Current desktop app, CLI, relay and shared code |
| `dobius/mobile/` | Current V2 mobile companion |
| `dobius/resources/` | Current app resources and native helpers |
| `dobius/package.json`, `dobius/pnpm-lock.yaml` | App dependencies and commands |
| `scripts/` | Shared release, provenance and maintenance scripts |
| `current-release.json` | Installed baseline and source ownership |
| `PENDING-WORK.json` | Preserved changes awaiting individual integration |

The root package is a private command launcher. Root `dev`, `build` and `start`
forward to V2; there is no second application to accidentally launch here.

Use Node24 and the app's pinned pnpm version. Follow [RELEASING.md](RELEASING.md)
for builds and the gated installer. A source promotion is not an installation.

## Preserved work

The obsolete fork main is retained under **archive/legacy-v1-1.0.64**, with a
matching recovery tag. Other branches remain intact. Local checkout retirement
and full-directory archive locations are recorded in
[SOURCE-RETIREMENT.json](SOURCE-RETIREMENT.json); dirty, active and shared
dependency worktrees remain at their existing paths. Selected
uninstalled V2 candidates also have **recovery/** refs listed in
[PENDING-WORK.json](PENDING-WORK.json). These are recovery inputs, not approved
release contents. Review, integrate and test wanted changes individually.

Existing application data, terminal sessions and Adam's profile remain outside
the source repository. See [CURRENT-SOURCE.txt](CURRENT-SOURCE.txt) for their
roles. Do not merge or delete data directories as source cleanup.

## Release continuity

Every packaged release must retain the installed commit in its ancestry.
The existing build wrapper records source before compilation and refuses a
changed source snapshot; the gated installer checks history and artifact
identity. Preserve those checks and verify the actual Home, Board and voice
interfaces before declaring a new installation accepted.
