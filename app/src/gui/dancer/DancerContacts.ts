import {
  Foot,
  type ParityState,
} from "../../chart/stats/parity/ParityDataTypes"
import type { StageLayout } from "../../chart/stats/parity/StageLayouts"
import { PANEL_SPACING, type Contact } from "./DancerFootwork"

export function neutral(side: number): Contact {
  return {
    second: -Infinity,
    beat: -Infinity,
    start: -Infinity,
    heel: -1,
    toe: -1,
    x: side * 0.1,
    z: 0,
    yaw: -side * 0.09,
    holdEnd: -Infinity,
    height: 0,
    fixed: true,
    pivot: false,
    jump: false,
    overLimit: false,
  }
}

export interface ChartContact {
  hit: Contact
  pinPrevious: boolean
  release: boolean
}

export function chartContact(
  old: Contact,
  side: number,
  row: ParityState,
  heldTo: number[],
  layout: StageLayout,
  nextSecond: number,
  rate: number,
  flexiblePivot: boolean,
  yaw: number
): ChartContact | undefined {
  const heelPart = side === 0 ? Foot.LEFT_HEEL : Foot.RIGHT_HEEL
  const toePart = side === 0 ? Foot.LEFT_TOE : Foot.RIGHT_TOE
  const heel = row.footColumns[heelPart] ?? -1,
    toe = row.footColumns[toePart] ?? -1
  const a = layout.layout[heel]
  if (!a) return
  const b = layout.layout[toe]
  const moved = row.movedFeet.has(heelPart) || row.movedFeet.has(toePart)
  if (!moved && !row.holdFeet.has(heelPart) && !row.holdFeet.has(toePart)) {
    if (old.heel < 0) return
    // A footswitch can leave both heels on the same panel in the parity state.
    // Hand the panel to the incoming foot and move the outgoing shoe off it.
    if (
      [old.heel, old.toe].some(
        c =>
          row.action[c] > Foot.NONE &&
          row.action[c] !== heelPart &&
          row.action[c] !== toePart
      )
    ) {
      const sign = side === 0 ? -1 : 1
      const hit = neutral(sign)
      const padCenter = layout.name.endsWith("double")
        ? (old.x < 0 ? -1.5 : 1.5) * PANEL_SPACING
        : 0
      hit.x += padCenter
      if (Math.hypot(hit.x - old.x, hit.z - old.z) < 0.16)
        hit.x = padCenter + sign * 0.2
      const handoff = old.holdEnd >= row.second
      hit.beat = row.beat
      hit.start = handoff ? row.second : -Infinity
      hit.second = handoff
        ? row.second + Math.min(0.16 * rate, (nextSecond - row.second) / 2)
        : row.second
      return { hit, pinPrevious: true, release: true }
    }
  }
  if (!moved && heel === old.heel && toe === old.toe) return
  const otherHeel = side === 0 ? Foot.RIGHT_HEEL : Foot.LEFT_HEEL
  const sharesPanel = moved && !b && row.footColumns[otherHeel] === heel
  const edge = sharesPanel ? (side === 0 ? -0.114 : 0.114) : 0
  const keepsHold =
    old.holdEnd >= row.second &&
    [heel, toe].some(
      c =>
        (heldTo[c] ?? -Infinity) >= row.second &&
        (c === old.heel || c === old.toe)
    )
  const fixedHold = keepsHold && !flexiblePivot
  let releaseFrom: number | undefined
  if (!keepsHold && row.releasedHolds && old.holdEnd >= row.second) {
    // A shoe can cover two holds. The later required contact limits takeoff.
    const endAt = (col: number) =>
      row.releasedHolds?.get(col) ?? heldTo[col] ?? -Infinity
    const from = Math.max(endAt(old.heel), endAt(old.toe))
    if (from < old.holdEnd) releaseFrom = from
  }
  return {
    pinPrevious: fixedHold,
    release: false,
    hit: {
      second: row.second,
      beat: row.beat,
      start: -Infinity,
      releaseFrom,
      x: (b ? (a.x + b.x) / 2 : a.x) * PANEL_SPACING + edge,
      z: -(b ? (a.y + b.y) / 2 : a.y) * PANEL_SPACING,
      yaw: b
        ? Math.atan2(a.x - b.x, b.y - a.y)
        : yaw * 0.78 + (side === 0 ? 0.09 : -0.09),
      heel,
      toe,
      holdEnd: Math.max(heldTo[heel] ?? -Infinity, heldTo[toe] ?? -Infinity),
      height: 0,
      fixed: !!b || sharesPanel || fixedHold,
      pivot: keepsHold,
      jump: false,
      overLimit: false,
    },
  }
}
