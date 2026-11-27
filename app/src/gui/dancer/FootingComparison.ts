import type { ParityComputeData } from "../../chart/stats/parity/ParityWebWorkerTypes"
import type { DancerStepPlan } from "./DancerMotion"

// Compare the chart's physical assignments and planned shoe contacts. A
// grounded pivot or a turn can change the movement without changing a label.
export function firstChangedFootingBeat(
  before: ParityComputeData,
  oldMotion: DancerStepPlan,
  after: ParityComputeData,
  newMotion: DancerStepPlan
): number | undefined {
  function rows(parity: ParityComputeData, motion: DancerStepPlan) {
    const signatures = new Map<number, string>()
    for (const row of parity.states.slice(1, -1))
      signatures.set(
        row.beat,
        row.action.join(",") + "/" + row.footColumns.join(",")
      )
    motion.tracks.forEach((track, foot) => {
      for (const hit of track) {
        if (!signatures.has(hit.beat)) continue
        const step = [
          foot,
          hit.heel,
          hit.toe,
          hit.start,
          hit.second,
          hit.holdEnd,
          hit.height,
          hit.overLimit,
          hit.x,
          hit.z,
          hit.yaw,
          hit.pivot,
        ]
        signatures.set(
          hit.beat,
          signatures.get(hit.beat) + "|" + step.join(",")
        )
      }
    })
    return signatures
  }
  const oldRows = rows(before, oldMotion),
    newRows = rows(after, newMotion)
  const a = oldMotion.turn,
    b = newMotion.turn
  const turnChange =
    a?.angle === b?.angle && a?.start === b?.start && a?.end === b?.end
      ? Infinity
      : Math.min(a?.start ?? Infinity, b?.start ?? Infinity)
  for (const { beat, second } of after.rowTimestamps) {
    if (oldRows.get(beat) !== newRows.get(beat) || second >= turnChange)
      return beat
  }
  return undefined
}
