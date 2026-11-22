// Side-effect module: imported first by main.tsx so the bug-pick gate's
// window listeners are registered before any other module adds its own.
import { installBugPickInputGate } from './bug-pick-input-gate'

installBugPickInputGate()
