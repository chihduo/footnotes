import type { Chart } from "../../chart/sm/Chart"
import { isHoldNote } from "../../chart/sm/NoteTypes"
import { clamp } from "../../util/Math"

export const PANEL_SPACING = 0.32 // metres between panel centres
export const FOOT_SPEED_LIMIT = 2.5 // metres per real second, including lift
export const FOOT_TURN_LIMIT = 2 * Math.PI // radians per real second
export const COMFORT_SPEED = 1.85
export const MAX_SWING_SECONDS = 1.15
export const MAX_DWELL_SECONDS = 0.035
const inset = 0.095 // metres from the panel centre toward an edge or corner
const offsets = [0, -inset, inset]
export const panelLandings = offsets.flatMap(dx =>
  offsets.map(dz => ({ dx, dz }))
)
const centreOnly = [{ dx: 0, dz: 0 }]

export interface DancerTiming {
  rate: number
  holds: Map<number, Map<number, number>>
}

// A hold can end between note rows, or after a tempo change or stop.
export function getDancerTiming(chart: Chart, rate: number): DancerTiming {
  const holds: DancerTiming["holds"] = new Map()
  for (const note of chart.getNotedata()) {
    if (!isHoldNote(note) || note.fake || note.warped) continue
    let row = holds.get(note.beat)
    if (!row) {
      row = new Map()
      holds.set(note.beat, row)
    }
    row.set(note.col, chart.getSecondsFromBeat(note.beat + note.hold))
  }
  return { rate, holds }
}

export interface Contact {
  second: number
  beat: number
  start: number
  // Earliest takeoff from the preceding hold when this step uses its release window.
  releaseFrom?: number
  x: number
  z: number
  yaw: number
  heel: number
  toe: number
  holdEnd: number
  height: number
  fixed: boolean
  pivot: boolean
  jump: boolean
  overLimit: boolean
}

// Accelerate for one sixth of a swing, coast, then brake. The peak slope is
// 1.2. The lift sin²(πt) reaches its peak slope during the coast, so the
// combined peak speed is exactly hypot(1.2 * distance, π * height) / duration.
const ramp = 1 / 6
export const peakSlope = 1 / (1 - ramp)
export function swingProgress(t: number) {
  if (t < ramp) return (peakSlope * t * t) / (2 * ramp)
  if (t > 1 - ramp) return 1 - (peakSlope * (1 - t) ** 2) / (2 * ramp)
  return peakSlope * (t - ramp / 2)
}

export function turnBetween(from: number, to: number) {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from))
}

// Physical columns in each body frame, in Left, Down, Up, Right order.
export const SINGLE_FACINGS = [
  { angle: Math.PI / 2, columns: [2, 0, 3, 1] },
  { angle: -Math.PI / 2, columns: [1, 3, 0, 2] },
  { angle: Math.PI, columns: [3, 2, 1, 0] },
]

export function rotatePoint(point: { x: number; z: number }, angle: number) {
  const cos = Math.cos(angle),
    sin = Math.sin(angle)
  return { x: cos * point.x + sin * point.z, z: -sin * point.x + cos * point.z }
}

export function worldContact(
  contact: Contact,
  angle: number,
  columns: number[]
): Contact {
  return {
    ...contact,
    ...rotatePoint(contact, angle),
    yaw: contact.yaw + angle,
    heel: columns.indexOf(contact.heel),
    toe: columns.indexOf(contact.toe),
  }
}

function stepHeight(contact: Contact, distance: number, seconds: number) {
  if (contact.pivot) return 0
  const budget = FOOT_SPEED_LIMIT * seconds
  const verticalBudget =
    Math.sqrt(Math.max(0, budget ** 2 - (peakSlope * distance) ** 2)) / Math.PI
  // Flatten a hurried swing before flagging it. Even a retap has to lift off.
  return Math.max(
    contact.jump ? 0.025 : 0.012,
    Math.min(
      0.1,
      (contact.jump ? 0.085 : 0.023) + 0.065 * distance,
      0.17 * seconds,
      verticalBudget
    )
  )
}

function speedTimesDuration(distance: number, height: number) {
  return Math.hypot(peakSlope * distance, Math.PI * height)
}

// Both the search and the renderer use the same lift and peak swing speed.
export function landingTravel(hit: Contact, distance: number, seconds: number) {
  return speedTimesDuration(distance, stepHeight(hit, distance, seconds))
}

export function swingStart(
  hit: Contact,
  old: Contact,
  support: number,
  rate: number,
  holdEnd = hit.releaseFrom ?? old.holdEnd
) {
  const dwell = Math.min(
    MAX_DWELL_SECONDS * rate,
    (hit.second - old.second) * 0.2
  )
  return Math.min(
    hit.second,
    Math.max(
      hit.start,
      old.second + dwell,
      hit.pivot ? -Infinity : Math.max(support, holdEnd),
      hit.second - MAX_SWING_SECONDS * rate
    )
  )
}

export function landingIndex(pair: number, side: number) {
  return side === 0
    ? Math.floor(pair / panelLandings.length)
    : pair % panelLandings.length
}

export function comfortableSwingSeconds(
  distance: number,
  height: number,
  turn: number,
  jump = false
) {
  return Math.max(
    (jump ? 0.25 : 0.16) + 0.26 * distance,
    speedTimesDuration(distance, height) / COMFORT_SPEED,
    (peakSlope * Math.abs(turn)) / FOOT_TURN_LIMIT
  )
}

interface Landing {
  x: number
  z: number
  excess: number
  effort: number
  from?: Landing
}

function better(a: Landing, b: Landing) {
  return a.excess < b.excess || (a.excess === b.excess && a.effort < b.effort)
}

// Search the whole foot track. A landing near a corner can shorten both the
// incoming and outgoing swing. A retap must reuse the previous landing.
function chooseLandings(track: Contact[], rate: number) {
  let previous: Landing[] = [
    { x: track[0].x, z: track[0].z, excess: 0, effort: 0 },
  ]
  for (let i = 1; i < track.length; i++) {
    const old = track[i - 1],
      hit = track[i]
    const seconds = (hit.second - hit.start) / rate
    const retap =
      old.heel === hit.heel &&
      old.toe === hit.toe &&
      old.x === hit.x &&
      old.z === hit.z
    const next: Landing[] = []
    for (const { dx, dz } of hit.fixed ? centreOnly : panelLandings) {
      const x = hit.x + dx,
        z = hit.z + dz
      let best: Landing | undefined
      for (const from of previous) {
        if (retap && (from.x !== x || from.z !== z)) continue
        const distance = Math.hypot(x - from.x, z - from.z)
        const travel = speedTimesDuration(
          distance,
          stepHeight(hit, distance, seconds)
        )
        // Compare distances over the available time. This also ranks moves
        // when a hold tail and the next strike have the same timestamp.
        const candidate = {
          x,
          z,
          from,
          excess:
            from.excess + Math.max(0, travel - FOOT_SPEED_LIMIT * seconds) ** 2,
          effort:
            from.effort +
            Math.max(0, travel - COMFORT_SPEED * seconds) ** 2 +
            0.02 * (dx * dx + dz * dz),
        }
        if (!best || better(candidate, best)) best = candidate
      }
      if (best) next.push(best)
    }
    previous = next
  }
  let landing = previous.reduce((a, b) => (better(a, b) ? a : b))
  for (let i = track.length - 1; i > 0; i--) {
    track[i].x = landing.x
    track[i].z = landing.z
    landing = landing.from!
  }
}

export function planFootwork(
  tracks: Contact[][],
  rate: number,
  landings?: ReadonlyMap<number, number>
) {
  for (const [side, track] of tracks.entries()) {
    const other = tracks[1 - side]
    let otherIndex = 1,
      support = -Infinity
    for (let i = 1; i < track.length; i++) {
      const hit = track[i],
        old = track[i - 1]
      // A grounded bracket pivot can support the moving foot. Simultaneous
      // landings are jumps or switches and can share a swing window.
      while (
        otherIndex < other.length &&
        other[otherIndex].second < hit.second
      ) {
        const landing = other[otherIndex++]
        if (!landing.pivot) support = landing.second
      }
      hit.start = swingStart(hit, old, support, rate)
    }
    if (landings) {
      for (const hit of track.slice(1)) {
        const offset =
          panelLandings[landingIndex(landings.get(hit.beat)!, side)]
        hit.x += offset.dx
        hit.z += offset.dz
      }
    } else chooseLandings(track, rate)
    // Work back from each mandatory heel/toe orientation. A preceding tap
    // can already point toward the bracket while it lands on its own panel.
    let bracketYaw = 0
    let remainingTurn = Infinity
    // For a selected landing plan, keep an angular route to the next mandatory
    // bracket. Single-panel taps can point toward it before the bracket lands.
    const nextBracket: { yaw: number; reach: number }[] = []
    for (let i = track.length - 1; i > 0; i--) {
      const hit = track[i]
      if (hit.toe >= 0) {
        bracketYaw = hit.yaw
        remainingTurn = 0
      } else if (remainingTurn < Math.PI && landings) {
        nextBracket[i] = { yaw: bracketYaw, reach: remainingTurn }
      } else if (remainingTurn < Math.PI) {
        hit.yaw =
          bracketYaw +
          clamp(turnBetween(bracketYaw, hit.yaw), -remainingTurn, remainingTurn)
      }
      remainingTurn +=
        ((hit.second - hit.start) * FOOT_TURN_LIMIT) / (rate * peakSlope)
    }
    for (let i = 1; i < track.length; i++) {
      const hit = track[i],
        old = track[i - 1]
      const window = (hit.second - hit.start) / rate
      const distance = Math.hypot(hit.x - old.x, hit.z - old.z)
      hit.height = stepHeight(hit, distance, window)
      const travel = speedTimesDuration(distance, hit.height)
      const target = nextBracket[i]
      if (target) {
        const toBracket = turnBetween(old.yaw, target.yaw)
        const room = (window * FOOT_TURN_LIMIT) / peakSlope
        const preferred = clamp(
          turnBetween(old.yaw, hit.yaw),
          toBracket - target.reach,
          toBracket + target.reach
        )
        hit.yaw = old.yaw + clamp(preferred, -room, room)
      }
      const turn = turnBetween(old.yaw, hit.yaw)
      const duration = Math.min(
        window,
        comfortableSwingSeconds(distance, hit.height, turn, hit.jump)
      )
      hit.start = hit.second - duration * rate
      if (hit.releaseFrom !== undefined)
        old.holdEnd = Math.min(old.holdEnd, hit.start)
      // A single panel accepts any shoe angle. A bracket must reach both.
      const maxTurn = (duration * FOOT_TURN_LIMIT) / peakSlope
      if (hit.toe < 0) hit.yaw = old.yaw + clamp(turn, -maxTurn, maxTurn)
      hit.overLimit =
        travel > FOOT_SPEED_LIMIT * duration + 1e-8 ||
        (hit.toe >= 0 && Math.abs(turn) > maxTurn + 1e-8)
    }
  }
}
