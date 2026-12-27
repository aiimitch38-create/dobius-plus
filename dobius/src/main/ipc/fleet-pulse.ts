import { watch, readFileSync, existsSync, mkdirSync, type FSWatcher } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { BrowserWindow, ipcMain } from 'electron'
import { parseFleetPulseSnapshot, type FleetPulseSnapshot } from '../../shared/fleet-pulse'

const PULSE_FILE = 'PULSE.json'
const LIVE_DIRECTORY = path.join(
  process.env.DOBIUS_PROJECTS_ROOT?.trim() || path.join(homedir(), 'Projects (Code)'),
  '_ops',
  'live'
)
const PULSE_PATH = path.join(LIVE_DIRECTORY, PULSE_FILE)
const UPDATE_EVENT = 'fleet-pulse:updated'

let watcher: FSWatcher | null = null
let broadcastTimer: NodeJS.Timeout | null = null

export function readFleetPulse(): FleetPulseSnapshot | null {
  startWatchingPulse()
  try {
    const raw = readFileSync(PULSE_PATH, 'utf8')
    return parseFleetPulseSnapshot(JSON.parse(raw))
  } catch {
    return null
  }
}

function broadcastPulse(): void {
  const snapshot = readFleetPulse()
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
      try {
        window.webContents.send(UPDATE_EVENT, snapshot)
      } catch {
        // Window teardown can race a file event; the next PULSE write retries.
      }
    }
  }
}

function startWatchingPulse(): void {
  if (watcher) {
    return
  }
  try {
    // The pulse producer may not have run yet; create its watched directory so
    // the first atomic write is observed without requiring an app restart.
    mkdirSync(LIVE_DIRECTORY, { recursive: true })
    watcher = watch(LIVE_DIRECTORY, (_event, filename) => {
      if (filename && filename.toString() !== PULSE_FILE) {
        return
      }
      if (broadcastTimer) {
        clearTimeout(broadcastTimer)
      }
      broadcastTimer = setTimeout(broadcastPulse, 50)
      broadcastTimer.unref()
    })
    watcher.on('error', () => {
      watcher?.close()
      watcher = null
    })
    watcher.unref()
  } catch {
    watcher = null
  }
}

export function registerFleetPulseHandlers(): void {
  ipcMain.handle('fleet-pulse:get', (): FleetPulseSnapshot | null => readFleetPulse())
}
