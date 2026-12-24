import type { DancerTiming } from "../../../gui/dancer/DancerFootwork"
import {
  OTHER_PART_OF_FOOT,
  type Foot,
  type ParityState,
  type Row,
} from "./ParityDataTypes"

const MAX_EARLY_RELEASE_SECONDS = 0.1

// Chart seconds at which each shoe may start leaving an ending hold.
// The limit is in real time. Even a short hold must last at least half its duration.
export function holdReleaseTimes(row: Row, timing?: DancerTiming) {
  let times: Map<number, number> | undefined
  const window = MAX_EARLY_RELEASE_SECONDS * (timing?.rate ?? 1)
  row.holds.forEach((hold, col) => {
    if (!hold || row.notes[col]) return
    const end =
      timing?.holds.get(hold.beat)?.get(col) ??
      (row.holdTails.has(col) ? row.second : undefined)
    if (end === undefined || end < row.second - 1e-8) return
    const from = Math.max(end - window, (hold.second + end) / 2)
    if (row.second - from > 1e-8) (times ??= new Map()).set(col, from)
  })
  return times
}

export function canReleaseHolds(before: ParityState, row: Row, action: Foot[]) {
  if (!row.holdReleaseFrom) return true
  for (const col of row.holdReleaseFrom.keys()) {
    const foot = before.action[col]
    if (!foot) {
      // The shoe already left this hold. Later rows cannot pick its tail back up.
      if (action[col]) return false
      continue
    }
    if (action[col]) continue
    const panels =
      row.notes.filter(Boolean).length +
      row.holds.filter((hold, c) => hold && !row.notes[c] && before.action[c])
        .length
    if (
      panels <= 2 ||
      !row.notes.some(
        (note, c) =>
          note && (action[c] === foot || action[c] === OTHER_PART_OF_FOOT[foot])
      )
    )
      return false
  }
  return true
}
