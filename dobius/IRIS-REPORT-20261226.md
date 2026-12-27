# Iris Bug and Security Audit — 2026-12-26

## Summary

Static source audit of the Dobius+ application (`dobius/`), including network
listeners, relay authorization, renderer/preload boundaries, shell execution,
mobile RPC grants, and credential files. I did not connect to or restart the
installed app or live daemon. The audit identified two medium-priority security
findings and two low-priority hardening findings. The clearest authorization
gap is that a mobile worktree-create request can inherit the default setup-hook
policy and execute a repository script without the separate `terminal.send`
grant.

## Key Findings

### F-01 — Medium: inherited setup policy bypasses the mobile `terminal.send` grant

`mobileRpcRequirement()` adds the `terminal.send` grant for `worktree.create`
when startup fields are present, `runHooks` is true, or `setupDecision` is
explicitly `run`; an omitted or `inherit` decision does not add it
(`src/main/runtime/mobile-rpc-grants.ts:203-209`). However, the default repo
settings set `setupRunPolicy` to `run-by-default`
(`src/shared/constants.ts:442-446`), and `shouldRunSetupForCreate()` returns
true for that policy when the decision is `inherit`
(`src/main/hooks.ts:265-278`). The worktree RPC forwards the optional decision
and `runHooks` fields into runtime creation (`src/main/runtime/rpc/methods/worktree.ts:103-107`);
the runtime then loads effective hooks and runs the setup path for an inherited
decision (`src/main/runtime/dobius-runtime.ts:13905-13922`). Hook scripts are
executed through a shell (`src/main/hooks.ts:656-667`).

Impact: a paired mobile device with `worktree.create` but without
`terminal.send` can cause repository setup code to execute on the host by
omitting `setupDecision`. Current grant tests cover explicit `run` and `skip`,
but not omitted/inherited policy (`src/main/runtime/runtime-rpc-mobile-grants.test.ts:269-302`).

Recommendation: make mobile worktree creation skip inherited setup unless the
device has `terminal.send`, or require `terminal.send` for every decision except
explicit `skip`. Add a regression case using omitted and explicit `inherit`
decisions.

### F-02 — Medium: opaque file origins are trusted for local relay history reads

The relay binds to loopback by default (`src/main/communications/relay/relay-types.ts:69-70`;
`src/main/communications/relay/relay-server.ts:405-407`). It allows wildcard
CORS on responses (`src/main/communications/relay/relay-server.ts:117-132`)
and permits `/query` for absent Origin, `null`, literal `file://`, and every
`file:` URL (`src/main/communications/relay/relay-server.ts:65-75`,
`src/main/communications/relay/relay-server.ts:274-277`). The tests explicitly
lock in acceptance of `Origin: null` and `Origin: file://`
(`src/main/communications/relay/relay-server.test.ts:201-212`,
`src/main/communications/relay/relay-server.test.ts:322-332`).

Impact: any local file-origin document that can reach the loopback relay may
read stored relay events. The route’s origin check is a browser boundary, not
authentication; no bearer secret is required. Ordinary remote web origins are
rejected, and the relay is not exposed on LAN by default. Browser local-network
policy may affect exploitability, so this is a source-confirmed trust gap whose
reachability should be tested in supported Chromium versions.

Recommendation: bind relay reads to a per-install capability unavailable to
arbitrary file pages, or use an app-specific authenticated IPC path. Do not
consider `null`/`file:` Origin proof of Dobius renderer identity.

### F-03 — Low: unused generic Electron IPC bridge is exposed to the main renderer

The preload imports and exposes `electronAPI` as `window.electron`
(`src/preload/index.ts:22-23`, `src/preload/index.ts:4815-4829`). The bridge
provides generic IPC operations, including `send`, `invoke`, and listener APIs;
it forwards caller-provided channel names to Electron IPC
(`node_modules/@electron-toolkit/preload/dist/index.mjs:3-48`). No
`window.electron` call sites were found under `src/renderer/` in this audit.
The main window blocks in-window navigation
and external popup inheritance (`src/main/window/createMainWindow.ts:492-524`),
and embedded browser guests have Node, preload, and insecure-content settings
removed or disabled (`src/main/window/webview-hardening.ts:7-45`).

Impact: a renderer XSS would receive an unnecessary arbitrary-IPC capability in
addition to the intended `window.api` surface. No direct remote entry point was
established in this audit.

Recommendation: remove `window.electron` if the renderer has no consumer, or
replace it with the smallest explicit bridge needed.

### F-04 — Low: Dobius CLI token reuse does not validate file permissions

The CLI server binds to `127.0.0.1:8421` and has a random 32-byte bearer token
(`src/main/dobius-cli/dispatch-server.ts:9-18`,
`src/main/dobius-cli/dispatch-server.ts:345-361`). New token files are written
and chmodded to `0600`, but an existing syntactically valid token is accepted
without checking regular-file status, owner, or permissions
(`src/main/dobius-cli/dispatch-server.ts:50-68`). The separate voice-conductor
CLI applies those checks before reusing its token
(`src/main/voice-conductor/cli-server.ts:88-110`).

Impact: if the Dobius CLI token file becomes group/world-readable or is replaced
with a link to another valid token file, another local OS account could obtain
the credential for the localhost command endpoint. This depends on local file
permission drift or tampering; the listener itself remains loopback-only.

Recommendation: reuse the voice-conductor regular-file, owner, and `0600` checks
before adopting an existing token.

## Architecture Map

- **Main renderer:** preload enables `sandbox: true` and the webview tag
  (`src/main/window/createMainWindow.ts:162-167`). It relies on Electron defaults
  for `nodeIntegration`, `contextIsolation`, and `webSecurity`; setting those
  explicitly would make the security contract more resistant to default or
  version drift. Main-window navigations are blocked, and browser guests are
  separately hardened (`src/main/window/createMainWindow.ts:492-524`,
  `src/main/window/webview-hardening.ts:7-45`).
- **Runtime transport:** desktop launches only enable the mobile WebSocket when
  the user setting is true; serve mode enables it explicitly
  (`src/main/runtime/mobile-listener-setting.ts:3-14`,
  `src/main/index.ts:2234-2237`). When enabled it binds `0.0.0.0`
  (`src/main/runtime/runtime-rpc.ts:802-815`). E2EE channel authentication and
  device-token validation occur before RPC handling
  (`src/main/runtime/runtime-rpc.ts:819-822`,
  `src/main/runtime/runtime-rpc.ts:1107-1145`); mobile methods are allowlisted
  and high-impact classes use per-device grants
  (`src/main/runtime/runtime-rpc.ts:1131-1145`,
  `src/main/runtime/mobile-rpc-grants.ts:13-35`).
- **Other listeners:** the Communications relay is loopback by default
  (`src/main/communications/relay/relay-types.ts:69-70`); Dobius CLI is
  `127.0.0.1:8421` (`src/main/dobius-cli/dispatch-server.ts:13-15`); the
  voice-conductor listener binds `127.0.0.1:8422`
  (`src/main/voice-conductor/cli-install.ts:21-30`,
  `src/main/voice-conductor/cli-server.ts:249-251`). Agent-hook, CDP proxy,
  worktree-label proxy, and media listeners found by the `listen()` inventory
  bind `127.0.0.1` on ephemeral ports. The runtime’s desktop RPC also has a
  Unix-domain socket transport and chmods its socket to `0600`
  (`src/main/runtime/rpc/unix-socket-transport.ts:64-74`).
- **Command execution:** PTY and agent execution are product capabilities.
  Git RPC validates arguments before running git through `execFile` or
  `spawn` (`src/relay/git-handler.ts:1071-1105`). Hook scripts intentionally run
  through a shell and are sourced from repo config or local settings
  (`src/main/hooks.ts:570-578`, `src/main/hooks.ts:656-667`); the setup policy
  defaults to run-by-default (`src/shared/constants.ts:442-446`). F-01 is the
  mobile grant mismatch at this boundary. I found no additional untrusted
  string-to-shell interpolation in the inspected command paths.
- **Secrets:** paired-device tokens are random and the E2EE keypair is persisted
  via secure-file helpers (`src/main/runtime/device-registry.ts:145-157`,
  `src/main/runtime/device-registry.ts:319-327`,
  `src/main/runtime/device-registry.ts:361-362`,
  `src/main/runtime/e2ee-keypair.ts:69-77`,
  `src/main/runtime/e2ee-keypair.ts:93-109`). The secure key-entry exception
  uses a fixed app-authored `data:` page, escapes displayed secret text, denies
  navigation/popups, and sender-checks its IPC handlers
  (`src/main/communications/identity/secure-key-entry-window.ts:17-45`,
  `src/main/communications/identity/secure-key-entry-window.ts:180-220`).

## Risk Areas

- **Network exposure:** the opt-in `0.0.0.0` mobile listener is broad at the
  socket layer but protected by pairing, E2EE, per-device tokens, and RPC grant
  checks. Keep the opt-in behavior and make the user-visible scope clear.
- **Local web access:** loopback does not prevent browser-origin access. Relay
  CORS and opaque file origins are the primary remaining concern (F-02).
- **IPC exposure:** `window.api` is the intended privileged bridge; generic
  `window.electron` unnecessarily increases the impact of a main-renderer XSS
  (F-03).
- **Shell execution:** setup/archive scripts and interactive terminal commands
  are intentionally executable. Treat repo-controlled hooks as code execution,
  and keep remote/mobile authorization aligned with effective setup policy
  (F-01).
- **Local credentials:** CLI token files should remain owner-only, including
  when an existing file is loaded (F-04).

## Recommendations

1. Fix F-01 and add tests for omitted and `inherit` setup decisions under the
   default run policy.
2. Replace the relay’s `Origin` trust heuristic with an app-only capability and
   verify behavior against supported Chromium file-origin and private-network
   policies.
3. Remove or narrow `window.electron`; explicitly set the main renderer’s
   `nodeIntegration: false`, `contextIsolation: true`, and `webSecurity: true`.
4. Apply the voice-conductor token file validation to the Dobius CLI token.

## Open Questions

- Does every supported packaged Chromium version allow a `file:` document to
  read the loopback relay under current private-network-access behavior? The
  source and unit tests show the request is trusted by application code; a
  browser-level regression test is still needed.
- Should “Create worktree” on a paired mobile device imply permission to execute
  the repo’s default setup hook? Existing code treats explicit `run` as needing
  `terminal.send`, while the default inherited policy can run the same script.
- Is `window.electron` retained for an external or dynamically-loaded renderer
  consumer? No source renderer call site was found.
