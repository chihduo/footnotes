import {
  chartContact,
  neutral,
  type ChartContact,
} from "../../../gui/dancer/DancerContacts"
import {
  COMFORT_SPEED,
  FOOT_SPEED_LIMIT,
  FOOT_TURN_LIMIT,
  MAX_SWING_SECONDS,
  MAX_DWELL_SECONDS,
  landingIndex,
  landingTravel,
  panelLandings,
  peakSlope,
  swingStart,
  turnBetween,
  type Contact,
  type DancerTiming,
} from "../../../gui/dancer/DancerFootwork"
import {
  MOVE_EDGES,
  excludedFootingMoves,
  type MovePreferences,
} from "./FootingMoves"
import { Foot, type Row } from "./ParityDataTypes"
import type { ParityGraphNode } from "./ParityInternals"
import { switchesHold } from "./RowStatCalculator"
import type { StageLayout } from "./StageLayouts"

type Edge = Record<string, number>
interface Arc {
  to: ParityGraphNode
  edge: Edge
}
interface Future {
  faults: number
  arcs: Arc[]
}

// Work backwards first. An excluded edge, a dropped hold or a mine cannot
// buy a lower warning count. Equally valid routes remain available to search.
function playableGraph(
  initial: ParityGraphNode,
  rows: { nodes: ParityGraphNode[] }[],
  moves: Readonly<MovePreferences>,
  layout: StageLayout
) {
  const excluded = excludedFootingMoves(moves, layout)
  const graph = new Map<ParityGraphNode, Future>()
  let children = new Map(rows.at(-1)?.nodes.map(n => [n.key, n]))
  for (let i = rows.length - 2; i >= -1; i--) {
    const nodes = i < 0 ? [initial] : rows[i].nodes
    for (const node of nodes) {
      let faults = Infinity
      const arcs: Arc[] = []
      for (const [key, edge] of node.children) {
        if (excluded.some(move => edge[MOVE_EDGES[move]])) continue
        const to = children.get(key)
        if (!to) continue
        const suffix = graph.get(to)
        const total =
          (suffix?.faults ?? 0) + (edge.CONTACT_COST ?? 0) - (edge.BRACKET ?? 0)
        if (!Number.isFinite(total) || total > faults) continue
        if (total < faults) {
          faults = total
          arcs.length = 0
        }
        arcs.push({ to, edge })
      }
      graph.set(node, { faults, arcs })
    }
    children = new Map(nodes.map(n => [n.key, n]))
  }
  return graph
}

interface Shoe {
  last: Contact
  support: number
  // Reachable shoe angles after single-panel taps, measured from the last
  // mandatory bracket (or the neutral pose). At π every angle is reachable.
  anchor: number
  reach: number
}

interface Trail {
  from?: Trail
  node: ParityGraphNode
  pair: number
  fast: number
  swings: number
  crossed: number
  cost: number
  excess: number
  comfort: number
}

interface Group {
  shoes: Shoe[]
  placements: (Trail | undefined)[]
}

function shoeKey(shoe: Shoe, nextSecond: number, rate: number) {
  const { last, support, reach, anchor } = shoe
  // A swing lasts at most 1.15 real seconds, plus at most 35 ms of dwell.
  // Earlier events therefore impose the same constraint on every suffix.
  const cutoff = nextSecond - (MAX_SWING_SECONDS + MAX_DWELL_SECONDS) * rate
  return [
    last.heel,
    last.toe,
    last.x,
    last.z,
    Math.max(cutoff, last.second),
    Math.max(cutoff, last.holdEnd),
    Math.max(cutoff, support),
    anchor,
    reach,
  ].join(",")
}

interface Landing {
  index: number
  fast: number
  excess: number
  comfort: number
}
type Landings = Landing[][]
const offsets = panelLandings.length
const stationary: Landings = panelLandings.map((_, index) => [
  { index, fast: 0, excess: 0, comfort: 0 },
])

function transition(
  old: Shoe,
  contact: ChartContact | undefined,
  otherSupport: number,
  second: number,
  rate: number,
  cache: Map<string, Landings>
) {
  if (!contact) return { shoe: old, choices: stationary, turnFast: false }
  const { hit, pinPrevious, release } = contact
  const holdEnd = release
    ? Math.min(old.last.holdEnd, second)
    : old.last.holdEnd
  const window =
    (hit.second - swingStart(hit, old.last, otherSupport, rate, holdEnd)) / rate
  let reach = Math.min(
    Math.PI,
    old.reach + (window * FOOT_TURN_LIMIT) / peakSlope
  )
  let anchor = old.anchor
  const turnFast =
    hit.toe >= 0 && Math.abs(turnBetween(anchor, hit.yaw)) > reach + 1e-8
  if (hit.toe >= 0) {
    anchor = hit.yaw
    reach = 0
  } else if (reach === Math.PI) anchor = 0
  const shoe = {
    last: hit,
    support: hit.pivot ? old.support : hit.second,
    anchor,
    reach,
  }
  const retap =
    old.last.heel === hit.heel &&
    old.last.toe === hit.toe &&
    old.last.x === hit.x &&
    old.last.z === hit.z
  const dx = hit.x - old.last.x,
    dz = hit.z - old.last.z
  const key = [
    dx,
    dz,
    window,
    retap,
    pinPrevious,
    hit.fixed,
    hit.pivot,
    hit.jump,
  ].join(",")
  let choices = cache.get(key)
  if (!choices) {
    choices = panelLandings.map((from, oldIndex) => {
      const possible: Landing[] = []
      if (pinPrevious && oldIndex !== 0) return possible
      for (let index = 0; index < (hit.fixed ? 1 : offsets); index++) {
        if (retap && index !== oldIndex) continue
        const to = panelLandings[index]
        const distance = Math.hypot(dx + to.dx - from.dx, dz + to.dz - from.dz)
        const travel = landingTravel(hit, distance, window)
        possible.push({
          index,
          fast: Number(travel > FOOT_SPEED_LIMIT * window + 1e-8),
          excess: Math.max(0, travel - FOOT_SPEED_LIMIT * window) ** 2,
          comfort:
            Math.max(0, travel - COMFORT_SPEED * window) ** 2 +
            0.02 * (to.dx ** 2 + to.dz ** 2),
        })
      }
      return possible
    })
    cache.set(key, choices)
  }
  return { shoe, choices, turnFast }
}

function rank(a: Trail, b: Trail) {
  return (
    a.fast - b.fast ||
    a.swings - b.swings ||
    a.crossed - b.crossed ||
    a.cost - b.cost ||
    a.excess - b.excess ||
    a.comfort - b.comfort
  )
}

// Keep the cheapest prefix for each pair of landing points. A later step
// depends on those points, so a single best prefix per parity node is insufficient.
function extendLandings(
  group: Group,
  destination: Group,
  node: ParityGraphNode,
  steps: ReturnType<typeof transition>[],
  addedSwings: number,
  addedCrosses: number,
  effort: number
) {
  const [left, right] = steps
  for (const prior of group.placements) {
    if (!prior) continue
    const swings = prior.swings + addedSwings,
      crossed = prior.crossed + addedCrosses,
      cost = prior.cost + effort
    for (const l of left.choices[landingIndex(prior.pair, 0)]) {
      for (const r of right.choices[landingIndex(prior.pair, 1)]) {
        const pair = l.index * offsets + r.index
        const candidate: Trail = {
          from: prior,
          node,
          pair,
          fast:
            prior.fast +
            Number(
              Boolean(l.fast || r.fast || left.turnFast || right.turnFast)
            ),
          swings,
          crossed,
          cost,
          excess: prior.excess + l.excess + r.excess,
          comfort: prior.comfort + l.comfort + r.comfort,
        }
        const incumbent = destination.placements[pair]
        if (!incumbent || rank(candidate, incumbent) < 0)
          destination.placements[pair] = candidate
      }
    }
  }
}

// A layer contains one state for each parity node, still-relevant contact
// history and pair of actual landing points. Merging any earlier would lose
// alternatives: the best inside corner for this step may change the next one.
export function planFastSteps(
  initial: ParityGraphNode,
  nodeRows: { nodes: ParityGraphNode[] }[],
  rows: Row[],
  layout: StageLayout,
  timing: DancerTiming,
  moves: Readonly<MovePreferences>
) {
  if (!rows.length) return
  const { rate } = timing
  const graph = playableGraph(initial, nodeRows, moves, layout)
  const shoes = [-1, 1].map(sign => {
    const last = neutral(sign)
    return { last, support: -Infinity, anchor: last.yaw, reach: 0 }
  })
  const root: Trail = {
    node: initial,
    pair: 0,
    fast: 0,
    swings: 0,
    crossed: 0,
    cost: 0,
    excess: 0,
    comfort: 0,
  }
  let layer = new Map<ParityGraphNode, Map<string, Group>>([
    [initial, new Map([["", { shoes, placements: [root] }]])],
  ])
  const heldTo: number[] = []
  for (let i = 0; i < rows.length; i++) {
    // Timings on charts with many tempo changes can be unique on every row.
    const cache = new Map<string, Landings>()
    const next = new Map<ParityGraphNode, Map<string, Group>>()
    const row = rows[i],
      nextSecond = rows[i + 1]?.second ?? Infinity
    for (const [col, end] of timing.holds.get(row.beat) ?? []) heldTo[col] = end
    for (const [node, groups] of layer)
      for (const { to, edge } of graph.get(node)!.arcs) {
        let destinations = next.get(to)
        if (!destinations) next.set(to, (destinations = new Map()))
        const state = to.state
        const jump =
          (state.movedFeet.has(Foot.LEFT_HEEL) ||
            state.movedFeet.has(Foot.LEFT_TOE)) &&
          (state.movedFeet.has(Foot.RIGHT_HEEL) ||
            state.movedFeet.has(Foot.RIGHT_TOE)) &&
          !(i && switchesHold(node.state, state, row))
        const swing = moves.swing === "default" ? (edge.ANCHORED_SWING ?? 0) : 0
        const crossed =
          moves.crossed === "default" ? (edge.REVERSED_SIDES ?? 0) : 0
        for (const group of groups.values()) {
          if (!group.placements.length) continue
          const contacts = group.shoes.map((s, side) =>
            chartContact(
              s.last,
              side,
              state,
              heldTo,
              layout,
              nextSecond,
              rate,
              true,
              0
            )
          )
          if (jump)
            for (const contact of contacts)
              if (contact && !contact.release) contact.hit.jump = true
          const steps = contacts.map((contact, side) => {
            const other = contacts[1 - side]?.hit
            const support =
              contact &&
              other &&
              !other.pivot &&
              other.second < contact.hit.second
                ? other.second
                : group.shoes[1 - side].support
            return transition(
              group.shoes[side],
              contact,
              support,
              row.second,
              rate,
              cache
            )
          })
          const newShoes = steps.map(step => step.shoe)
          const key = newShoes.map(s => shoeKey(s, nextSecond, rate)).join("|")
          let dest = destinations.get(key)
          if (!dest)
            destinations.set(key, (dest = { shoes: newShoes, placements: [] }))
          extendLandings(group, dest, to, steps, swing, crossed, edge.TOTAL)
        }
      }
    layer = next
  }
  let best: Trail | undefined
  for (const groups of layer.values())
    for (const group of groups.values())
      for (const trail of group.placements)
        if (trail && (!best || rank(trail, best) < 0)) best = trail
  if (!best) return
  const keys: string[] = [],
    landings: number[] = []
  for (let step = best; step.from; step = step.from) {
    keys.push(step.node.key)
    landings.push(step.pair)
  }
  return {
    keys: keys.reverse(),
    landings: landings.reverse(),
    fast: best.fast,
    cost: best.cost,
  }
}
