# Fleet pulse LaunchAgent

`fleet-pulse.mjs` scans local project worktrees and writes the atomic fleet
snapshot to `_ops/live/PULSE.json`. The script can be run by hand:

```sh
node dobius/scripts/fleet-pulse.mjs
```

To install the optional macOS LaunchAgent, copy
`fleet-pulse.launchd.plist` to
`~/Library/LaunchAgents/com.dobius.fleet-pulse.plist` and replace:

- `__NODE_BINARY__` with the absolute path from `command -v node`.
- `__SCRIPT_PATH__` with the absolute path to this worktree's
  `dobius/scripts/fleet-pulse.mjs`.
- `__PROJECTS_ROOT__` with `/Users/bayou/Projects (Code)` or the local
  projects root.

Validate the edited plist, then load it for the current user:

```sh
plutil -lint ~/Library/LaunchAgents/com.dobius.fleet-pulse.plist
launchctl bootstrap "gui/$(id -u)" ~/Library/LaunchAgents/com.dobius.fleet-pulse.plist
```

To stop and remove the LaunchAgent:

```sh
launchctl bootout "gui/$(id -u)" ~/Library/LaunchAgents/com.dobius.fleet-pulse.plist
rm ~/Library/LaunchAgents/com.dobius.fleet-pulse.plist
```

The job runs every 300 seconds and logs to `/tmp/dobius-fleet-pulse.log` and
`/tmp/dobius-fleet-pulse.error.log`. This template is not installed by the
feature change.
