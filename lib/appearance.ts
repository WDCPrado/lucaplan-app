import {
  USER_SETTINGS_DEFAULTS,
  type UserSettings,
  type UserSettingsPatch,
} from "./schemas/user-settings.ts"


const LEGACY_GLASS = "glass-level"
const THEME = "theme"
const MIGRATED = "appearance-migrated"

export function legacyPatch(
  server: UserSettings,
  stored: boolean
): UserSettingsPatch | null {
  try {
    if (stored || localStorage.getItem(MIGRATED)) return null
    const patch: UserSettingsPatch = {}
    const theme = localStorage.getItem(THEME)
    if (
      (theme === "light" || theme === "dark" || theme === "system") &&
      theme !== server.theme
    )
      patch.theme = theme
    const glass = localStorage.getItem(LEGACY_GLASS)
    if (glass && /^[0-4]$/.test(glass) && Number(glass) !== server.glassLevel)
      patch.glassLevel = Number(glass)
    return Object.keys(patch).length ? patch : null
  } catch {
    return null
  }
}

export function markMigrated() {
  try {
    localStorage.setItem(MIGRATED, "1")
    localStorage.removeItem(LEGACY_GLASS)
  } catch {
    // Sin almacenamiento: no hay clave vieja que borrar.
  }
}

export function appearanceScript(server: UserSettings, stored: boolean) {
  const s = JSON.stringify(server)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029")
  return `(function(s){var t=s.theme,g=s.glassLevel,r=document.documentElement;try{var l=localStorage;if(${!stored}&&!l.getItem("${MIGRATED}")){var lt=l.getItem("${THEME}"),lg=l.getItem("${LEGACY_GLASS}");if(lt==="light"||lt==="dark"||lt==="system")t=lt;if(/^[0-4]$/.test(lg))g=+lg}l.setItem("${THEME}",t)}catch(e){}var m=t==="system"?(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"):t;r.classList.remove("light","dark");r.classList.add(m);r.dataset.theme=m;r.style.colorScheme=m;if(g!==${USER_SETTINGS_DEFAULTS.glassLevel})r.dataset.glass=String(g);else delete r.dataset.glass})(${s})`
}

type Field = keyof UserSettings
export type SaveTracker = {
  saved: UserSettings
  requested: UserSettings
  seq: Record<Field, number>
  confirmedSeq: Record<Field, number>
  failedSeq: Record<Field, number>
}
export type SaveTicket = Partial<Record<Field, number>>

export function createSaveTracker(initial: UserSettings): SaveTracker {
  return {
    saved: { ...initial },
    requested: { ...initial },
    seq: { glassLevel: 0, theme: 0 },
    confirmedSeq: { glassLevel: 0, theme: 0 },
    failedSeq: { glassLevel: 0, theme: 0 },
  }
}

const fieldsOf = (patch: UserSettingsPatch | SaveTicket) =>
  (Object.keys(patch) as Field[]).filter((f) => patch[f] !== undefined)

export function beginSave(
  t: SaveTracker,
  patch: UserSettingsPatch
): { tracker: SaveTracker; ticket: SaveTicket } {
  const tracker = {
    ...t,
    requested: { ...t.requested, ...patch },
    seq: { ...t.seq },
  }
  const ticket: SaveTicket = {}
  for (const f of fieldsOf(patch)) ticket[f] = ++tracker.seq[f]
  return { tracker, ticket }
}

export function endSave(
  t: SaveTracker,
  ticket: SaveTicket,
  confirmed: UserSettings | null
): { tracker: SaveTracker; revert: Partial<UserSettings> } {
  const tracker = {
    ...t,
    saved: { ...t.saved },
    requested: { ...t.requested },
    confirmedSeq: { ...t.confirmedSeq },
    failedSeq: { ...t.failedSeq },
  }
  const revert: Partial<UserSettings> = {}
  for (const f of fieldsOf(ticket)) {
    const n = ticket[f]!
    if (confirmed) {
      if (n > tracker.confirmedSeq[f]) {
        Object.assign(tracker.saved, { [f]: confirmed[f] })
        tracker.confirmedSeq[f] = n
        if (tracker.failedSeq[f] === tracker.seq[f]) {
          Object.assign(revert, { [f]: confirmed[f] })
          Object.assign(tracker.requested, { [f]: confirmed[f] })
        }
      }
    } else if (n === tracker.seq[f]) {
      tracker.failedSeq[f] = n
      Object.assign(revert, { [f]: tracker.saved[f] })
      Object.assign(tracker.requested, { [f]: tracker.saved[f] })
    }
  }
  return { tracker, revert }
}
