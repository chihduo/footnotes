// Parity generation algorithm
// Original algorithm by Jewel, improved by tillvit, improved further by mjvotaw, improved furtherer by tillvit

// This file, ParityDataTypes, ParityCost, and StageLayouts have been written in a way that can
// be extracted from SMEditor (some chart/note types/functions will need to be recreated)

import type { DancerTiming } from "../../../gui/dancer/DancerFootwork"
import { visitDanceRotations } from "../../../gui/dancer/DancerRotation"
import {
  DancerStepPlan,
  type DancerChoreography,
} from "../../../gui/dancer/DancerMotion"
import {
  HoldNotedataEntry,
  Notedata,
  NotedataEntry,
  isHoldNote,
} from "../../sm/NoteTypes"
import { ParityCostCalculator } from "./ParityCost"
import { planFastSteps } from "./FastStepPlanner"
import { canReleaseHolds, holdReleaseTimes } from "./HoldRelease"
import {
  FEET,
  Foot,
  FootingStyle,
  FootOverride,
  ParityState,
  Row,
} from "./ParityDataTypes"
import {
  ParityComputeData,
  ParityDebugData,
  ParityDebugStats,
  ParityDebugUpdateData,
  ParityInboundMessage,
  ParityOutboundComputeMessage,
  ParityOutboundGetDebugMessage,
  ParityOutboundInitMessage,
} from "./ParityWebWorkerTypes"
import {
  DEFAULT_MOVES,
  MOVE_EDGES,
  excludedFootingMoves,
  type FootingMove,
  type MoveConflict,
  type MovePreferences,
} from "./FootingMoves"
import { calculateRowStats } from "./RowStatCalculator"
import { STAGE_LAYOUTS, StageLayout } from "./StageLayouts"

const SECOND_EPSILON = 0.0005

type PathPriority = "style" | "swings" | "uncrossed"
type RowConflict = MoveConflict & { row: number }
type PhysicalPath = { keys: string[]; cost: number }

interface PlanScore {
  faults: number
  rows: number
  fast: number
  turned: boolean
  swings: number
  crossed: number
  effort: number
}

function comparePlans(a: PlanScore, b: PlanScore) {
  return (
    a.faults - b.faults ||
    b.rows - a.rows ||
    a.fast - b.fast ||
    Number(a.turned) - Number(b.turned) ||
    a.swings - b.swings ||
    a.crossed - b.crossed ||
    a.effort - b.effort
  )
}

interface FootingPath {
  cost: number
  reversed: number
  swings: number
  contactCost: number
  requiredContactCost: number
  firstExcludedRow: number
  path: string
}

export class ParityGraphNode {
  // map from ids to costs
  children: Map<string, { [id: string]: number }> = new Map()

  state: ParityState
  key: string

  constructor(state: ParityState, key?: string) {
    this.state = state
    if (key) {
      this.key = key
    } else {
      this.key = state.toKey()
    }
  }
}

export class ParityInternals {
  private readonly costCalc: ParityCostCalculator
  private readonly layout: StageLayout
  private readonly footing: FootingStyle
  private readonly moves: Readonly<MovePreferences>
  private readonly excludedMoves: FootingMove[]
  private rowTimingRate?: number

  private readonly initialRow = {
    notes: [],
    holds: [],
    holdTails: new Set<number>(),
    mines: [],
    fakeMines: [],
    second: -1,
    beat: -1,
    columns: [],
    overrides: [],
    id: "start",
  }
  private readonly endRow = {
    notes: [],
    holds: [],
    holdTails: new Set<number>(),
    mines: [],
    fakeMines: [],
    second: -1,
    beat: -1,
    columns: [],
    overrides: [],
    id: "end",
  }

  // Start and end nodes of the graph
  private readonly initialNode: ParityGraphNode
  private readonly endNode: ParityGraphNode

  // Rows are identified by keys (includes beat/second/other data)
  // If two rows have the same key, they are considered the same row
  // Because of this, we can use the key to cache rows (because the calculation is the same)

  // Store cost calculations between two nodes by key
  private cachedEdges = new Map<string, Map<string, { [id: string]: number }>>()

  // Store the lowest cost for each node by key
  private cachedLowestCost = new Map<string, FootingPath>()

  // Keep track of the size of the edge cache, prune when too large
  edgeCacheSize = 0

  // Cache for foot permutations
  private permuteCache = new Map<string, Foot[][]>()

  // Map of state keys to ParityGraphNodes
  nodeMap = new Map<string, ParityGraphNode>()

  private nEdges = 0

  // The best path found so far
  private stylePlan?: ParityComputeData
  bestPath?: string[]
  bestPathCost = 0
  bestPathSet?: Set<string>

  debugStats: ParityDebugStats = {
    lastUpdatedRowStart: -1,
    lastUpdatedOldRowEnd: -1,
    lastUpdatedRowEnd: -1,
    rowUpdateTime: 0,
    lastUpdatedNodeStart: -1,
    lastUpdatedNodeEnd: -1,
    nodeUpdateTime: 0,
    createdNodes: 0,
    createdEdges: 0,
    calculatedEdges: 0,
    cachedEdges: 0,
    edgeUpdateTime: 0,
    cachedBestRows: 0,
    pathUpdateTime: 0,
    rowStatsUpdateTime: 0,
  }

  notedataRows: Row[] = []
  nodeRows: { beat: number; nodes: ParityGraphNode[] }[] = []

  constructor(
    gameType: string,
    footing: FootingStyle = "Natural",
    moves: Partial<MovePreferences> = DEFAULT_MOVES,
    worldToLocal?: number[]
  ) {
    this.notedataRows = []
    this.layout = STAGE_LAYOUTS[gameType]
    if (!this.layout) {
      throw new Error(`Unsupported game type: ${gameType}`)
    }

    this.footing = footing
    this.moves = {
      ...DEFAULT_MOVES,
      ...moves,
      bracket: moves.bracket === "allow" ? "allow" : DEFAULT_MOVES.bracket,
    }
    this.excludedMoves = excludedFootingMoves(this.moves, this.layout)
    this.costCalc = new ParityCostCalculator(
      gameType,
      undefined,
      footing,
      worldToLocal
    )
    this.initialNode = new ParityGraphNode(
      new ParityState(this.initialRow, [], new Array(5).fill(-1))
    )
    this.endNode = new ParityGraphNode(
      new ParityState(this.endRow, [], new Array(5).fill(-1))
    )
  }

  compute(
    startBeat: number,
    endBeat: number,
    notedata: Notedata,
    timing?: DancerTiming
  ) {
    const original = this.planFixedFacing(startBeat, endBeat, notedata, timing)
    if (!original) return null
    const fullPath = this.bestPath!
    const fixed = this.validPrefix(
      original,
      this.firstConflict(fullPath),
      timing
    )
    if (
      this.footing !== "Free style" ||
      this.layout.name !== "dance-single" ||
      !timing ||
      !Number.isFinite(timing.rate) ||
      timing.rate <= 0
    )
      return fixed
    return this.rotatedPlan(notedata, timing, original, fixed, fullPath)
  }

  // Generate the same turn candidates when a move is allowed or excluded.
  // A stricter frame can put the shoes in position for a bridge that the
  // cheapest unrestricted frame misses. Check preferences in world coordinates
  // on the completed choreography.
  private rotationFrames(
    notes: Notedata,
    timing: DancerTiming,
    columns?: number[],
    current?: ParityComputeData
  ) {
    const choices = ["allow", "default", "exclude"] as const
    const frames = new Map<string, ParityComputeData>()
    // Allow also considers the bracket-free frames. They may offer a better
    // place to turn even when the full fixed-facing plan benefits from brackets.
    const brackets =
      this.moves.bracket === "allow"
        ? (["allow", "exclude"] as const)
        : (["exclude"] as const)
    for (const bracket of brackets)
      for (const swing of choices)
        for (const crossed of choices) {
          // After a turn, reversed world panels can be an uncrossed stance.
          if (columns && crossed === "exclude") continue
          const setting = { swing, crossed, bracket }
          const reuse =
            current &&
            this.moves.bracket === bracket &&
            this.moves.swing === setting.swing &&
            this.moves.crossed === setting.crossed
          const solver = reuse
            ? this
            : new ParityInternals(
                this.layout.name,
                this.footing,
                setting,
                columns
              )
          const timed = reuse
            ? current
            : solver.planFixedFacing(
                notes[0]?.beat ?? 0,
                notes.at(-1)?.beat ?? 0,
                notes,
                timing
              )
          for (const data of [timed, solver.stylePlan]) {
            if (!data) continue
            const key =
              data.states.map(s => s.action.join("")).join("/") +
              "|" +
              (data.landings?.join(",") ?? data.crossingPlan ?? "original")
            frames.set(key, data)
          }
        }
    return [...frames.values()]
  }

  // A turned bracket faces its local screen. The graph itself uses world
  // arrows for foot overrides, anchored swings and the debug display.
  private scorePlan(
    keys: string[],
    data: ParityComputeData,
    rows: number,
    timing: DancerTiming,
    columns?: number[]
  ): PlanScore {
    let faults = 0,
      swings = 0,
      crossed = 0,
      effort = 0
    let previous = this.initialNode
    // Compare physical validity over the entire chart, including unavoidable
    // contacts after an exclusion. Compare warnings only on the playable prefix.
    for (let i = 0; i < keys.length - 2; i++) {
      const node = this.nodeMap.get(keys[i + 1])!
      const edge = previous.children.get(node.key)!
      const facingScreen =
        !data.choreography ||
        this.notedataRows[i].second <= data.choreography.turn.start
      const correction =
        columns && !facingScreen
          ? this.costCalc.calcTwistedFoot(
              { resultState: node.state },
              columns
            ) - (edge.TWISTED_FOOT ?? 0)
          : 0
      faults += (edge.CONTACT_COST ?? 0) - (edge.BRACKET ?? 0) + correction
      previous = node
      if (i >= rows) continue
      if (this.moves.swing === "default") swings += edge.ANCHORED_SWING ?? 0
      if (this.moves.crossed === "default" && facingScreen)
        crossed += edge.REVERSED_SIDES ?? 0
      effort += edge.TOTAL + correction
    }
    const stop = this.notedataRows[rows]?.beat ?? Infinity
    const fast = new DancerStepPlan(data, this.layout, timing).fastSteps.filter(
      s => s.beat < stop
    ).length
    return {
      faults,
      rows,
      fast,
      turned: !!data.choreography,
      swings,
      crossed,
      effort,
    }
  }

  private rotatedPlan(
    notedata: Notedata,
    timing: DancerTiming,
    original: ParityComputeData,
    fixed: ParityComputeData,
    fixedPath: string[]
  ) {
    const total = this.notedataRows.length
    let best = this.scorePlan(
      fixedPath,
      fixed,
      fixed.rowTimestamps.length,
      timing
    )
    // Keep the fixed-facing plan when a turn cannot reduce its warning count.
    const ceiling = () =>
      best.rows === total && !best.faults ? best.fast : Infinity
    if (!ceiling()) return fixed
    let selected:
      | {
          path: PhysicalPath
          choreography: DancerChoreography
          conflict?: RowConflict
        }
      | undefined
    visitDanceRotations(
      notedata,
      timing,
      () => this.rotationFrames(notedata, timing, undefined, original),
      (notes, frameTiming, columns) =>
        this.rotationFrames(notes, frameTiming, columns),
      ceiling,
      ({ actions, choreography, columns }) => {
        const path = this.physicalPath(actions)
        if (!path) return
        const conflict = this.firstConflict(path.keys, choreography)
        const rows = conflict?.row ?? total
        if (!best.faults && rows < best.rows) return
        const score = this.scorePlan(
          path.keys,
          { ...original, choreography },
          rows,
          timing,
          columns
        )
        if (comparePlans(score, best) >= 0) return
        best = score
        selected = { path, choreography, conflict }
      }
    )
    if (!selected) return fixed
    const { path, choreography, conflict } = selected
    this.bestPath = path.keys
    this.bestPathSet = new Set(path.keys)
    this.bestPathCost = path.cost
    return this.validPrefix(
      this.pathResult(path.keys, undefined, timing.rate, choreography),
      conflict,
      timing
    )
  }

  // Project a turned plan back onto the chart's physical arrows and overrides.
  private physicalPath(actions: Foot[][]): PhysicalPath | undefined {
    let previous = this.initialNode,
      cost = 0
    const path = [previous.key]
    for (const [i, action] of actions.entries()) {
      const key = this.initResultState(
        previous.state,
        this.notedataRows[i],
        action
      ).toKey()
      const edge = previous.children.get(key),
        node = this.nodeMap.get(key)
      if (!edge || !node) return
      cost += edge.TOTAL
      path.push(key)
      previous = node
    }
    path.push(this.endNode.key)
    return { keys: path, cost }
  }

  private firstConflict(path: string[], choreography?: DancerChoreography) {
    if (!this.excludedMoves.length) return
    const nodes = this.pathNodes(path)
    for (let i = 0; i < nodes.length - 2; i++) {
      const row = this.notedataRows[i]
      const edge = nodes[i].children.get(nodes[i + 1].key)!
      const moves = this.excludedMoves.filter(
        move =>
          edge[MOVE_EDGES[move]] &&
          (move !== "crossed" ||
            !choreography ||
            row.second <= choreography.turn.start)
      )
      if (moves.length) return { row: i, beat: row.beat, moves }
    }
  }

  private validPrefix(
    data: ParityComputeData,
    conflict?: RowConflict,
    timing?: DancerTiming
  ) {
    if (!conflict) return data
    // A diagnostic path can contain the forced move. Publish only the valid
    // prefix, so the dancer and the note highlights never suggest it.
    const path = this.bestPath!.slice(0, conflict.row + 1)
    path.push(this.endNode.key)
    this.bestPath = path
    this.bestPathSet = new Set(path)
    const nodes = this.pathNodes(path)
    this.bestPathCost = nodes
      .slice(1, -1)
      .reduce(
        (cost, node, i) => cost + nodes[i].children.get(node.key)!.TOTAL,
        0
      )
    const blockedSecond = this.notedataRows[conflict.row].second
    const beforeConflict = (event: { second: number; beat: number }) =>
      event.second < blockedSecond ||
      (event.second === blockedSecond && event.beat < conflict.beat)
    const choreography = data.choreography && {
      ...data.choreography,
      tracks: data.choreography.tracks.map(track =>
        track.filter(beforeConflict)
      ),
      stances: data.choreography.stances.filter(beforeConflict),
    }
    const prefix = this.pathResult(
      path,
      data.crossingPlan,
      data.plannedRate,
      choreography
    )
    return {
      ...(!choreography && timing ? this.fastestFixed(prefix, timing) : prefix),
      moveConflict: { beat: conflict.beat, moves: conflict.moves },
    }
  }

  computeFixedFacing(
    startBeat: number,
    endBeat: number,
    notedata: Notedata,
    timing?: DancerTiming
  ) {
    const data = this.planFixedFacing(startBeat, endBeat, notedata, timing)
    return (
      data && this.validPrefix(data, this.firstConflict(this.bestPath!), timing)
    )
  }

  private planFixedFacing(
    startBeat: number,
    endBeat: number,
    notedata: Notedata,
    timing?: DancerTiming
  ): ParityComputeData | null {
    if (this.layout == undefined) return null
    if (timing?.rate !== this.rowTimingRate) {
      startBeat = Math.min(
        startBeat,
        notedata[0]?.beat ?? startBeat,
        this.notedataRows[0]?.beat ?? startBeat
      )
      endBeat = Math.max(
        endBeat,
        notedata.at(-1)?.beat ?? endBeat,
        this.notedataRows.at(-1)?.beat ?? endBeat
      )
      this.rowTimingRate = timing?.rate
    }
    const updatedRows = this.recalculateRows(
      startBeat,
      endBeat,
      notedata,
      timing
    )
    const updatedStates = this.recalculateStates(updatedRows)
    const updatedCosts = this.computeCosts(updatedStates)
    const crossingPlan = this.computeBestPath(updatedCosts, timing)

    // Prune edge cache if too big
    const shouldPruneEdgeCache = this.edgeCacheSize > this.nEdges * 2
    if (shouldPruneEdgeCache) {
      this.edgeCacheSize = 0
      const newCache = new Map<string, Map<string, { [id: string]: number }>>()
      for (const nodeRow of this.nodeRows) {
        for (const node of nodeRow.nodes) {
          for (const [childKey, costs] of node.children.entries()) {
            let cache = newCache.get(node.key)
            if (!cache) {
              cache = new Map()
              newCache.set(node.key, cache)
            }
            cache.set(childKey, costs)
            this.edgeCacheSize++
          }
        }
      }
      this.cachedEdges = newCache
    }

    if (this.cachedLowestCost.size > this.nodeMap.size * 2) {
      this.cachedLowestCost.clear()
    }

    if (!this.bestPath) {
      return null
    }

    const original = this.pathResult(this.bestPath, crossingPlan, timing?.rate)
    this.stylePlan = original
    return timing && !this.firstConflict(this.bestPath)
      ? this.fastestFixed(original, timing)
      : original
  }

  private fastestFixed(original: ParityComputeData, timing: DancerTiming) {
    if (!Number.isFinite(timing.rate) || timing.rate <= 0) return original
    const count = original.rowTimestamps.length
    const fastest = planFastSteps(
      this.initialNode,
      this.nodeRows.slice(0, count),
      this.notedataRows.slice(0, count),
      this.layout,
      timing,
      this.moves
    )
    if (!fastest) return original
    const keys = [this.initialNode.key, ...fastest.keys, this.endNode.key]
    this.bestPath = keys
    this.bestPathSet = new Set(keys)
    this.bestPathCost = fastest.cost
    const result = this.pathResult(keys, original.crossingPlan, timing.rate)
    result.landings = fastest.landings
    return result
  }

  private pathResult(
    path: string[],
    crossingPlan?: ParityComputeData["crossingPlan"],
    plannedRate?: number,
    choreography?: DancerChoreography
  ): ParityComputeData {
    const bestNodes = this.pathNodes(path)
    const parityLabels = new Map<string, Foot>()

    const rows = this.notedataRows.slice(0, bestNodes.length - 2)
    rows.forEach((row, idx) => {
      const bestOption = bestNodes[idx + 1]
      bestOption.state.combinedColumns.forEach((foot, col) => {
        if (foot == Foot.NONE) return
        if (!row.notes[col]) return
        parityLabels.set(row.notes[col].beat.toFixed(3) + "-" + col, foot)
      })
    })

    // TODO: Potentially optimize by sending only deltas

    const states = bestNodes.map(node => node.state)

    const rowStatsTimeStart = performance.now()

    const rowStats = calculateRowStats(
      bestNodes,
      rows,
      this.layout,
      this.footing,
      choreography
    )

    this.debugStats.rowStatsUpdateTime = performance.now() - rowStatsTimeStart

    const rowTimestamps = rows.map(row => {
      return {
        beat: row.beat,
        second: row.second,
      }
    })

    return {
      plannedRate,
      landings: undefined,
      choreography,
      crossingPlan,
      parityLabels,
      states,
      rowTimestamps,
      ...rowStats,
    }
  }

  // Regenerates the rows for the given range of beats.
  recalculateRows(
    startBeat: number,
    endBeat: number,
    notedata: Notedata,
    timing?: DancerTiming
  ) {
    const rowTimeStart = performance.now()

    // Remove previous rows in the range
    const range = getRangeInSortedArray(
      this.notedataRows,
      Math.round(startBeat * 48), // prevent rounding errors
      Math.round(endBeat * 48),
      a => Math.round(a.beat * 48)
    )
    const startIdx = range[0]
    let endIdx = range[1]

    const [noteStartIdx, noteEndIdx] = getRangeInSortedArray(
      notedata,
      Math.round(startBeat * 48),
      Math.round(endBeat * 48),
      a => Math.round(a.beat * 48)
    )
    const rangeNotes = notedata.slice(noteStartIdx, noteEndIdx)

    let activeHolds: (HoldNotedataEntry | undefined)[] = []
    let nextMines: (number | undefined)[] = []
    let nextFakeMines: (number | undefined)[] = []
    let mines: (number | undefined)[] = []
    let fakeMines: (number | undefined)[] = []

    // Search backwards to populate holds + mines
    let curIdx = noteStartIdx - 1
    const columnStatus = new Array<number>(this.layout.columnCount).fill(0)
    let fulfilledColumns = 0
    while (curIdx >= 0 && fulfilledColumns < columnStatus.length) {
      const note = notedata[curIdx]
      if (note.warped) {
        curIdx--
        continue
      }
      if (columnStatus[note.col] == 1) {
        curIdx--
        continue
      }
      if (note.type == "Mine" && fulfilledColumns == 0) {
        if (note.fake) {
          if (nextFakeMines[note.col] === undefined)
            fakeMines[note.col] = note.second
        } else {
          if (nextMines[note.col] === undefined) mines[note.col] = note.second
        }
        curIdx--
        continue
      }

      if (note.fake) {
        curIdx--
        continue
      }

      columnStatus[note.col] = 1
      fulfilledColumns++

      if (isHoldNote(note)) {
        activeHolds[note.col] = note
      }

      curIdx--
    }

    let lastColumnSecond: number | null = null
    let lastColumnBeat: number | null = null
    let notes: NotedataEntry[] = []
    let overrides: FootOverride[] = []

    // Create rows in the new section
    const rows: Row[] = []
    for (const note of rangeNotes) {
      if (note.warped) {
        continue
      }
      if (note.type == "Mine") {
        if (
          this.isSameSecond(note.second, lastColumnSecond) &&
          lastColumnSecond != null
        ) {
          if (note.fake) {
            nextFakeMines[note.col] = note.second
          } else {
            nextMines[note.col] = note.second
          }
        } else {
          if (note.fake) {
            fakeMines[note.col] = note.second
          } else {
            mines[note.col] = note.second
          }
        }
        continue
      }
      if (note.fake) continue
      if (!this.isSameSecond(lastColumnSecond, note.second)) {
        if (lastColumnSecond != null && lastColumnBeat != null) {
          rows.push({
            notes,
            holds: activeHolds.map(hold => {
              if (
                hold === undefined ||
                this.isSameSecond(hold.second, lastColumnSecond) ||
                hold.second > lastColumnSecond!
              )
                return undefined
              return hold
            }),
            holdTails: new Set(
              activeHolds
                .filter(hold => {
                  if (hold === undefined) return false
                  if (
                    Math.abs(hold.beat + hold.hold - lastColumnBeat!) > 0.0005
                  ) {
                    return false
                  }
                  return true
                })
                .map(hold => hold!.col)
            ),
            mines: nextMines,
            fakeMines: nextFakeMines,
            second: lastColumnSecond,
            beat: lastColumnBeat,
            columns: [],
            overrides,
            id: "",
          })
        }
        lastColumnSecond = note.second
        lastColumnBeat = note.beat
        notes = []
        overrides = []
        nextMines = mines
        nextFakeMines = fakeMines
        mines = []
        fakeMines = []
        activeHolds = activeHolds.map(hold => {
          if (
            hold === undefined ||
            Math.round(note.beat * 48) >
              Math.round((hold.beat + hold.hold) * 48)
          )
            return undefined
          return hold
        })
      }
      notes[note.col] = note
      if (note.parity?.override) overrides[note.col] = note.parity?.override
      if (isHoldNote(note)) {
        activeHolds[note.col] = note
      }
    }
    if (notes.length != 0) {
      rows.push({
        notes,
        holds: activeHolds.map(hold => {
          if (
            hold === undefined ||
            this.isSameSecond(hold.second, lastColumnSecond) ||
            hold.second > lastColumnSecond!
          )
            return undefined
          return hold
        }),
        holdTails: new Set(
          activeHolds
            .filter(hold => {
              if (hold === undefined) return false
              if (Math.abs(hold.beat + hold.hold - lastColumnBeat!) > 0.0005) {
                return false
              }
              return true
            })
            .map(hold => hold!.col)
        ),
        mines: nextMines,
        fakeMines: nextFakeMines,
        second: lastColumnSecond!,
        beat: lastColumnBeat!,
        columns: [],
        overrides,
        id: "",
      })
    }
    for (const row of rows) {
      row.holdReleaseFrom = holdReleaseTimes(row, timing)
      row.id = this.rowToKey(row)
    }

    // Update the next row if needed
    if (this.notedataRows[endIdx]) {
      this.notedataRows[endIdx].mines = mines
      this.notedataRows[endIdx].fakeMines = fakeMines
      const oldID = this.notedataRows[endIdx].id
      this.notedataRows[endIdx].id = this.rowToKey(this.notedataRows[endIdx])

      if (oldID != this.notedataRows[endIdx].id) {
        rows.push(this.notedataRows[endIdx])
        endIdx++
      }
    }

    this.debugStats.lastUpdatedRowStart = startIdx
    this.debugStats.lastUpdatedOldRowEnd = endIdx
    this.debugStats.lastUpdatedRowEnd = startIdx + rows.length

    // Clear old node rows

    this.notedataRows.splice(startIdx, endIdx - startIdx, ...rows)
    this.debugStats.rowUpdateTime = performance.now() - rowTimeStart

    return {
      startIdx: startIdx,
      newEndIdx: startIdx + rows.length,
      oldEndIdx: endIdx,
    }
  }

  // Regenerates the possible states/nodes given the range of updated rows
  recalculateStates(updatedRows: {
    startIdx: number
    newEndIdx: number
    oldEndIdx: number
  }) {
    this.debugStats.createdNodes = 0
    this.debugStats.createdEdges = 0
    const stateTimeStart = performance.now()

    // Get rid of old node rows
    const removedRows = this.nodeRows.splice(
      updatedRows.startIdx,
      updatedRows.oldEndIdx - updatedRows.startIdx
    )
    removedRows.forEach(row => {
      row.nodes.forEach(node => {
        this.nodeMap.delete(node.key)
        this.nEdges -= node.children.size
      })
    })

    // Previous node must also be affected by new row
    let rowIndex = updatedRows.startIdx ?? 0
    rowIndex -= 1
    this.debugStats.lastUpdatedNodeStart = rowIndex

    while (rowIndex < this.notedataRows.length - 1) {
      let nodes = this.nodeRows[rowIndex]?.nodes ?? [this.initialNode]
      const newNodes = new Set<ParityGraphNode>()
      const row = this.notedataRows[rowIndex + 1]
      let permutations = this.getPossibleActions(row)
      if (row.overrides.some(p => p)) {
        permutations = this.filterActions(row, permutations, row.overrides)
      }

      for (const node of nodes) {
        this.nEdges -= node.children.size
        node.children.clear()
        for (const permutation of permutations) {
          if (!canReleaseHolds(node.state, row, permutation)) continue
          const newState = this.initResultState(node.state, row, permutation)
          const newKey = newState.toKey()
          let newNode = this.nodeMap.get(newKey)
          if (!newNode) {
            newNode = new ParityGraphNode(newState, newKey)
            this.nodeMap.set(newKey, newNode)
          }
          newNodes.add(newNode)
          this.debugStats.createdEdges += 1
          this.nEdges++
          node.children.set(newNode.key, {})
        }
      }
      const newNodesArray = Array.from(newNodes)
      this.debugStats.createdNodes += newNodesArray.length

      // Stop when we end up with the same nodes as before and we are out of the new range
      if (rowIndex + 1 >= updatedRows.newEndIdx) {
        const curRow = this.nodeRows[rowIndex + 1]

        if (curRow?.nodes.length == newNodes.size) {
          curRow.nodes.sort()
          newNodesArray.sort()
          let same = true
          for (let i = 0; i < curRow.nodes.length; i++) {
            if (curRow.nodes[i].key != newNodesArray[i].key) {
              same = false
              break
            }
          }
          if (same) break
        }
        // Replace the new row
        this.nodeRows[rowIndex + 1] = {
          beat: this.notedataRows[rowIndex + 1].beat,
          nodes: newNodesArray,
        }
      } else {
        // Insert the new row
        this.nodeRows.splice(rowIndex + 1, 0, {
          beat: this.notedataRows[rowIndex + 1].beat,
          nodes: newNodesArray,
        })
      }

      nodes = newNodesArray
      rowIndex++
    }

    this.debugStats.lastUpdatedNodeEnd = rowIndex + 1
    this.debugStats.nodeUpdateTime = performance.now() - stateTimeStart

    return {
      firstUpdatedRow: this.debugStats.lastUpdatedNodeStart,
      lastUpdatedRow: this.debugStats.lastUpdatedNodeEnd,
    }
  }

  // Computes the edges for the nodes within the rows that were updated
  computeCosts(updatedStates: {
    firstUpdatedRow: number
    lastUpdatedRow: number
  }) {
    this.debugStats.calculatedEdges = 0
    this.debugStats.cachedEdges = 0

    const edgeTimeStart = performance.now()

    let rowIndex = updatedStates.firstUpdatedRow - 1
    if (rowIndex < -1) {
      rowIndex = -1
    }
    while (
      rowIndex < this.notedataRows.length - 1 &&
      rowIndex < updatedStates.lastUpdatedRow
    ) {
      const nodes = this.nodeRows[rowIndex]?.nodes ?? [this.initialNode]
      for (const node of nodes) {
        for (const childKey of node.children.keys()) {
          const childNode = this.nodeMap.get(childKey)
          if (!childNode) {
            console.warn("Child node not found for key:", childKey)
            continue
          }
          const childState = childNode.state
          const parentState = node.state

          this.debugStats.calculatedEdges++

          // If the edge is already cached, reuse it
          if (
            this.cachedEdges.has(node.key) &&
            this.cachedEdges.get(node.key)!.has(childKey)
          ) {
            this.debugStats.cachedEdges++
            node.children.set(
              childKey,
              this.cachedEdges.get(node.key)!.get(childKey)!
            )
            continue
          }

          this.edgeCacheSize++
          const costs = this.costCalc.getActionCost(
            parentState,
            childState,
            this.notedataRows,
            rowIndex + 1
          )
          let cache = this.cachedEdges.get(node.key)
          if (!cache) {
            cache = new Map()
            this.cachedEdges.set(node.key, cache)
          }
          cache.set(childKey, costs)

          node.children.set(childKey, costs)
        }
      }
      rowIndex++
    }

    this.debugStats.edgeUpdateTime = performance.now() - edgeTimeStart
    return {
      firstUpdatedCost: Math.max(-1, updatedStates.firstUpdatedRow - 1),
      lastUpdatedCost: updatedStates.lastUpdatedRow,
    }
  }

  private pathNodes(keys: string[]) {
    return keys.map((key, i) => {
      if (i === 0) return this.initialNode
      if (i === keys.length - 1) return this.endNode
      return this.nodeMap.get(key)!
    })
  }

  private fastBeatsByFoot(
    nodes: ParityGraphNode[],
    timing: DancerTiming,
    crossingPlan: "original" | "uncrossed"
  ) {
    const { facingRows, techRows } = calculateRowStats(
      nodes,
      this.notedataRows,
      this.layout,
      this.footing
    )
    const plan = new DancerStepPlan(
      {
        states: nodes.map(node => node.state),
        facingRows,
        techRows,
        crossingPlan,
      },
      this.layout,
      timing
    )
    return plan.tracks.map(
      track =>
        new Set(track.filter(step => step.overLimit).map(step => step.beat))
    )
  }

  private tryUncrossedPath(original: FootingPath, timing: DancerTiming) {
    const originalNodes = this.pathNodes(original.path.split("*"))
    const originalFast = this.fastBeatsByFoot(originalNodes, timing, "original")
    const skipPivots = new Set<number>()
    // If a pivot costs a fast step, try a different hold boundary once.
    for (let attempt = 0; attempt < 2; attempt++) {
      const next = this.findBestPath(-1, "uncrossed", skipPivots)
      if (
        !next ||
        next.reversed >= original.reversed ||
        (this.moves.swing !== "allow" && next.swings > original.swings)
      )
        break
      const nodes = this.pathNodes(next.path.split("*"))
      const fast = this.fastBeatsByFoot(nodes, timing, "uncrossed")
      if (
        fast.every((beats, side) =>
          Array.from(beats).every(beat => originalFast[side].has(beat))
        )
      )
        return next
      if (attempt === 0) {
        for (let i = 1; i < nodes.length - 1; i++) {
          if (nodes[i - 1].children.get(nodes[i].key)?.HOLD_PIVOT)
            skipPivots.add(i - 1)
        }
        if (!skipPivots.size) break
      }
    }
    return original
  }

  private computeBestPath(
    updatedCosts: { firstUpdatedCost: number; lastUpdatedCost: number },
    timing?: DancerTiming
  ) {
    const start = performance.now()
    const firstRow =
      this.cachedLowestCost.size > 1 ? updatedCosts.firstUpdatedCost : -1
    this.debugStats.cachedBestRows = firstRow + 1

    let best = this.findBestPath(firstRow, "style")
    // Keep the style's original solution when it already avoids these swings.
    // Otherwise an earlier step, even before an edited row, can free the
    // support foot. Replan the whole chart using the same legal graph edges.
    if (best?.swings && this.moves.swing === "default") {
      best = this.findBestPath(-1, "swings")
      this.debugStats.cachedBestRows = 0
    }
    let crossingPlan: "original" | "uncrossed" | undefined
    if (best?.reversed && timing && this.moves.crossed === "default") {
      const next = this.tryUncrossedPath(best, timing)
      crossingPlan = next === best ? "original" : "uncrossed"
      best = next
      this.debugStats.cachedBestRows = 0
    }
    this.bestPath = best?.path.split("*")
    if (this.bestPath && this.excludedMoves.length) {
      const nodes = this.pathNodes(this.bestPath)
      if (
        nodes.some(
          (node, i) => i > 0 && nodes[i - 1].children.get(node.key)?.HOLD_PIVOT
        )
      )
        crossingPlan = "uncrossed"
    }
    this.bestPathCost = best?.cost ?? 0
    this.bestPathSet = new Set(this.bestPath ?? [])
    if (!best) console.error("No best path found")
    this.debugStats.pathUpdateTime = performance.now() - start
    return crossingPlan
  }

  private findBestPath(
    firstRow: number,
    priority: PathPriority,
    skipPivots?: Set<number>
  ) {
    const cache = priority === "style" ? this.cachedLowestCost : undefined
    let previous = cache ?? new Map<string, FootingPath>()
    previous.set(this.initialNode.key, {
      cost: 0,
      reversed: 0,
      swings: 0,
      contactCost: 0,
      requiredContactCost: 0,
      firstExcludedRow: Number.MAX_VALUE,
      path: this.initialNode.key,
    })
    const finish = new Map<string, Record<string, number>>([
      [this.endNode.key, { TOTAL: 0 }],
    ])
    for (let row = firstRow; row < this.notedataRows.length; row++) {
      const rowBest = new Map<string, FootingPath>()
      const allowPivot =
        (priority === "uncrossed" || this.moves.crossed === "exclude") &&
        !skipPivots?.has(row + 1)
      for (const node of this.nodeRows[row]?.nodes ?? [this.initialNode]) {
        const prefix = previous.get(node.key)
        if (!prefix) continue
        const edges =
          row === this.notedataRows.length - 1 ? finish : node.children
        for (const [child, edge] of edges) {
          const cost = prefix.cost + edge.TOTAL
          const swings = prefix.swings + (edge.ANCHORED_SWING ?? 0)
          const reversed = prefix.reversed + (edge.REVERSED_SIDES ?? 0)
          const contactCost =
            prefix.contactCost +
            (edge.CONTACT_COST ?? 0) -
            (allowPivot ? (edge.HOLD_PIVOT ?? 0) : 0)
          // Holds, mines and impossible contacts come first. A legal heel/toe
          // bracket may be worth using to honor an exclusion.
          const requiredContactCost =
            prefix.requiredContactCost +
            (edge.CONTACT_COST ?? 0) -
            (edge.BRACKET ?? 0)
          const veto = this.excludedMoves.some(move => edge[MOVE_EDGES[move]])
          const firstExcludedRow = veto
            ? Math.min(prefix.firstExcludedRow, row + 1)
            : prefix.firstExcludedRow
          const old = rowBest.get(child)
          if (old) {
            // When every complete path conflicts, keep the longest playable prefix.
            let order = this.excludedMoves.length
              ? requiredContactCost - old.requiredContactCost ||
                old.firstExcludedRow - firstExcludedRow
              : 0
            if (!order && priority !== "style") {
              order = contactCost - old.contactCost
              if (!order && priority === "uncrossed")
                order = reversed - old.reversed
              if (!order && this.moves.swing === "default")
                order = swings - old.swings
            }
            if (order > 0 || (order === 0 && !(cost < old.cost))) continue
          }
          const best = {
            cost,
            reversed,
            swings,
            contactCost,
            requiredContactCost,
            firstExcludedRow,
            path: prefix.path + "*" + child,
          }
          rowBest.set(child, best)
        }
      }
      if (cache) for (const [key, best] of rowBest) cache.set(key, best)
      previous = rowBest
    }
    return previous.get(this.endNode.key)
  }

  calculatePermuteColumnKey(row: Row): string {
    let s = ""
    for (let i = 0; i < this.layout.columnCount; i++) {
      if (row.notes[i] || row.holds[i]) s += i
      if (row.holdReleaseFrom?.has(i)) s += "?"
    }
    return s
  }

  getPossibleActions(row: Row): Foot[][] {
    const cacheKey = this.calculatePermuteColumnKey(row)
    let permuteColumns = this.permuteCache.get(cacheKey)
    if (permuteColumns == undefined) {
      permuteColumns = this.generateActions(
        row,
        new Array(this.layout.columnCount).fill(Foot.NONE),
        0
      )
      this.permuteCache.set(cacheKey, permuteColumns)
    }
    return this.permuteCache.get(cacheKey)!
  }

  // Recursively generates all permutations of Foot positions given a Row
  generateActions(row: Row, columns: Foot[], column: number): Foot[][] {
    if (column >= columns.length) {
      let leftHeelIndex = -1
      let leftToeIndex = -1
      let rightHeelIndex = -1
      let rightToeIndex = -1
      for (let i = 0; i < columns.length; i++) {
        if (columns[i] == Foot.NONE) continue
        if (columns[i] == Foot.LEFT_HEEL) leftHeelIndex = i
        if (columns[i] == Foot.LEFT_TOE) leftToeIndex = i
        if (columns[i] == Foot.RIGHT_HEEL) rightHeelIndex = i
        if (columns[i] == Foot.RIGHT_TOE) rightToeIndex = i
      }
      if (
        (leftHeelIndex == -1 && leftToeIndex != -1) ||
        (rightHeelIndex == -1 && rightToeIndex != -1)
      ) {
        return []
      }
      if (leftHeelIndex != -1 && leftToeIndex != -1) {
        if (!this.layout.bracketCheck(leftHeelIndex, leftToeIndex)) return []
      }
      if (rightHeelIndex != -1 && rightToeIndex != -1) {
        if (!this.layout.bracketCheck(rightHeelIndex, rightToeIndex)) return []
      }
      return [columns]
    }
    const permutations = []
    if (row.notes[column] || row.holds[column]) {
      for (const foot of FEET) {
        if (columns.includes(foot)) continue
        const newColumns = [...columns]
        newColumns[column] = foot
        permutations.push(...this.generateActions(row, newColumns, column + 1))
      }
      if (row.holdReleaseFrom?.has(column))
        permutations.push(...this.generateActions(row, columns, column + 1))
      return permutations
    }
    return this.generateActions(row, columns, column + 1)
  }

  // Apply overrides to the permuted columns (only use permutations that actually match the overrides)
  filterActions(
    row: Row,
    permuteColumns: Foot[][],
    overrides: FootOverride[]
  ): Foot[][] {
    // Check for invalid overrides
    const counts = new Array(FEET.length + 1).fill(0)
    const footCounts = {
      Left: 0,
      Right: 0,
    }
    for (const foot of overrides) {
      if (typeof foot == "number") {
        counts[foot]++
      } else if (typeof foot == "string") {
        footCounts[foot]++
      }
    }
    for (let i = 1; i < FEET.length; i++) {
      if (counts[i] > 1) {
        console.warn(
          `Could not generate any valid permutations with parity overrides for row at beat ${row.beat}, clearing overrides, as there must be something invalid about it.`
        )
        return permuteColumns
      }
    }
    if (
      footCounts.Left + counts[Foot.LEFT_HEEL] + counts[Foot.LEFT_TOE] > 2 ||
      footCounts.Right + counts[Foot.RIGHT_HEEL] + counts[Foot.RIGHT_TOE] > 2
    ) {
      console.warn(
        `Could not generate any valid permutations with parity overrides for row at beat ${row.beat}, clearing overrides, as there must be something invalid about it.`
      )
      return permuteColumns
    }
    const updatedColumns = permuteColumns.filter(pc => {
      for (let c = 0; c < this.layout.columnCount; c++) {
        const noteOverride = overrides[c]
        if (noteOverride == undefined) continue
        // Check for exact heel/toe overrides
        if (typeof noteOverride == "number" && pc[c] != noteOverride) {
          return false
        }
        if (noteOverride == "Left") {
          if (pc[c] != Foot.LEFT_HEEL && pc[c] != Foot.LEFT_TOE) {
            return false
          }
        } else if (noteOverride == "Right") {
          if (pc[c] != Foot.RIGHT_HEEL && pc[c] != Foot.RIGHT_TOE) {
            return false
          }
        }
      }
      return true
    })

    if (updatedColumns.length == 0) {
      console.warn(
        `Could not generate any valid permutations with parity overrides for row at beat ${row.beat}, clearing overrides, as there must be something invalid about it.`
      )
      return permuteColumns
    }

    return updatedColumns
  }

  // Creates the resulting state after applying the action to the initial state
  initResultState(
    initialState: ParityState,
    row: Row,
    action: Foot[]
  ): ParityState {
    const resultState: ParityState = new ParityState(
      row,
      action,
      new Array(5).fill(-1)
    )

    // Merge initial + result position
    for (let i = 0; i < this.layout.columnCount; i++) {
      resultState.combinedColumns.push(Foot.NONE)
      if (action[i] == undefined || action[i] == Foot.NONE) {
        continue
      }
      resultState.footColumns[action[i]] = i
      resultState.combinedColumns[i] = action[i]
      if (row.holds[i] == undefined) {
        resultState.movedFeet.add(action[i])
      } else if (initialState.combinedColumns[i] != action[i]) {
        resultState.movedFeet.add(action[i])
      }
      if (row.holds[i] != undefined) {
        resultState.holdFeet.add(action[i])
      }
    }
    // Fill in previous position
    if (resultState.footColumns[Foot.LEFT_HEEL] == -1) {
      resultState.footColumns[Foot.LEFT_HEEL] =
        initialState.footColumns[Foot.LEFT_HEEL]
      resultState.footColumns[Foot.LEFT_TOE] =
        initialState.footColumns[Foot.LEFT_TOE]
      if (
        resultState.combinedColumns[resultState.footColumns[Foot.LEFT_HEEL]] ==
        Foot.NONE
      ) {
        resultState.combinedColumns[resultState.footColumns[Foot.LEFT_HEEL]] =
          Foot.LEFT_HEEL
      }
      if (
        resultState.combinedColumns[resultState.footColumns[Foot.LEFT_TOE]] ==
        Foot.NONE
      ) {
        resultState.combinedColumns[resultState.footColumns[Foot.LEFT_TOE]] =
          Foot.LEFT_TOE
      }
    }
    if (resultState.footColumns[Foot.RIGHT_HEEL] == -1) {
      resultState.footColumns[Foot.RIGHT_HEEL] =
        initialState.footColumns[Foot.RIGHT_HEEL]
      resultState.footColumns[Foot.RIGHT_TOE] =
        initialState.footColumns[Foot.RIGHT_TOE]
      if (
        resultState.combinedColumns[resultState.footColumns[Foot.RIGHT_HEEL]] ==
        Foot.NONE
      ) {
        resultState.combinedColumns[resultState.footColumns[Foot.RIGHT_HEEL]] =
          Foot.RIGHT_HEEL
      }
      if (
        resultState.combinedColumns[resultState.footColumns[Foot.RIGHT_TOE]] ==
        Foot.NONE
      ) {
        resultState.combinedColumns[resultState.footColumns[Foot.RIGHT_TOE]] =
          Foot.RIGHT_TOE
      }
    }
    const leftPos = this.layout.averagePoint(
      resultState.leftHeel,
      resultState.leftToe
    )
    const rightPos = this.layout.averagePoint(
      resultState.rightHeel,
      resultState.rightToe
    )

    if (leftPos.y > rightPos.y) {
      resultState.frontFoot = Foot.LEFT_HEEL
    } else if (rightPos.y > leftPos.y) {
      resultState.frontFoot = Foot.RIGHT_HEEL
    } else {
      resultState.frontFoot = initialState.frontFoot
    }

    return resultState
  }

  rowToKey(row: Row): string {
    let noteString = ""
    for (let i = 0; i < this.layout.columnCount; i++) {
      const note = row.notes[i]
      if (note) {
        noteString += i + (isHoldNote(note) ? "H|" : "|")
      }
    }
    const fakeString = row.fakeMines
      .map((note, col) => {
        if (note === undefined) return "0"
        return col + "|" + note.toFixed(3)
      })
      .join("^")
    const mineString = row.mines
      .map((note, col) => {
        if (note === undefined) return "0"
        return col + "|" + note.toFixed(3)
      })
      .join("^")
    let holdString = ""
    for (let i = 0; i < this.layout.columnCount; i++) {
      if (row.holdTails.has(i)) {
        holdString += i + "T"
      } else if (row.holds[i] !== undefined) {
        holdString += i + "H"
      }
    }
    holdString = holdString.replace(/0+$/, "")
    if (row.holdReleaseFrom)
      holdString += "@" + [...row.holdReleaseFrom].join("|")
    let overrideString = ""
    for (let i = 0; i < this.layout.columnCount; i++) {
      if (row.overrides[i] !== undefined) {
        overrideString += i + "" + row.overrides[i]
      }
    }
    return `${row.beat.toFixed(3)}@${row.second}-${noteString}-${fakeString}-${mineString}-${holdString}-${overrideString}`
  }

  private isSameSecond(
    second1: number | null,
    second2: number | null
  ): boolean {
    if (second1 === null || second2 === null) {
      return false
    }
    return Math.abs(second1 - second2) < SECOND_EPSILON
  }

  deleteCache() {
    this.cachedEdges.clear()
    this.cachedLowestCost.clear()
    this.edgeCacheSize = 0
    this.permuteCache.clear()
  }

  reset() {
    this.stylePlan = undefined
    this.bestPath = undefined
    this.bestPathCost = 0
    this.bestPathSet = undefined
    this.nodeMap.clear()
    this.nEdges = 0
    this.nodeRows = []
    this.notedataRows = []
    this.rowTimingRate = undefined
    this.deleteCache()
  }
}

// Web worker stuff

let instance: ParityInternals | undefined

// Initially, we send the entire debug data if requested (off by default unless debug/graph is turned on)
// This includes the large nodeMap set (which can take a lot to serialize)
function getDebugData(): ParityDebugData | null {
  if (!instance) {
    return null
  }
  return {
    edgeCacheSize: instance.edgeCacheSize,
    nodeMap: instance.nodeMap,
    bestPath: instance.bestPath!,
    bestPathCost: instance.bestPathCost,
    bestPathSet: instance.bestPathSet!,
    notedataRows: instance.notedataRows,
    nodeRows: instance.nodeRows,
    stats: instance.debugStats,
  }
}

// Instead of sending the entire debug data, we send only the updated data
// On first load, the page might freeze on large files, but later edits will be faster
function getDebugUpdateData(): ParityDebugUpdateData | null {
  if (!instance) {
    return null
  }
  return {
    removedRowsStart: instance.debugStats.lastUpdatedRowStart,
    removedRowsEnd: instance.debugStats.lastUpdatedOldRowEnd,
    newRows: instance.notedataRows.slice(
      instance.debugStats.lastUpdatedRowStart,
      instance.debugStats.lastUpdatedRowEnd
    ),
    newStates: instance.nodeRows.slice(
      Math.max(0, instance.debugStats.lastUpdatedNodeStart),
      instance.debugStats.lastUpdatedNodeEnd
    ),
    bestPath: instance.bestPath!,
    bestPathCost: instance.bestPathCost,
    bestPathSet: instance.bestPathSet!,
    edgeCacheSize: instance.edgeCacheSize,
    stats: instance.debugStats,
  }
}

// util function so we don't touch anything outside this folder

function getRangeInSortedArray<T>(
  array: T[],
  start: number,
  end: number,
  index: (obj: T) => number
) {
  if (array.length == 0) return [0, 0]
  let startIdx = bsearch(array, start, index)
  if (index(array[startIdx]) < start) startIdx++
  while (array[startIdx - 1] && index(array[startIdx - 1]) == start) {
    startIdx--
  }

  let endIdx = bsearch(array, end, index)
  if (index(array[endIdx]) > end) endIdx--
  while (array[endIdx + 1] && index(array[endIdx + 1]) == end) {
    endIdx++
  }

  return [startIdx, endIdx + 1]
}

function bsearch<T>(
  arr: T[],
  value: number,
  property?: (a: T) => number
): number {
  property = property ?? (a => a as number)
  if (arr.length == 0) return -1
  if (value >= property(arr[arr.length - 1])) {
    let mid = arr.length - 1
    while (mid > 0 && property(arr[mid - 1]) == value) mid--
    return mid
  }
  let low = 0,
    high = arr.length
  while (low <= high && low < arr.length) {
    let mid = (low + high) >>> 1
    if (property(arr[mid]) == value) {
      while (mid > 0 && property(arr[mid - 1]) == value) mid--
      return mid
    }
    if (property(arr[mid]) < value) low = mid + 1
    if (property(arr[mid]) > value) high = mid - 1
  }
  return Math.max(0, high)
}

self.onmessage = (e: MessageEvent<ParityInboundMessage>) => {
  switch (e.data.type) {
    case "init":
      if (instance) {
        postMessage({
          type: "error",
          id: e.data.id,
          error: "Instance already initialized",
        })
        return
      }
      try {
        instance = new ParityInternals(
          e.data.gameType,
          e.data.footing,
          e.data.moves
        )
        postMessage({
          type: "init",
          id: e.data.id,
        } satisfies ParityOutboundInitMessage)
      } catch (error) {
        postMessage({
          type: "error",
          id: e.data.id,
          error: (error as Error).message,
        })
      }
      break
    case "compute": {
      if (!instance) {
        postMessage({
          type: "error",
          id: e.data.id,
          error: "Instance not initialized",
        })
        return
      }
      const result = instance.compute(
        e.data.startBeat,
        e.data.endBeat,
        e.data.notedata,
        e.data.timing
      )
      if (!result) {
        postMessage({
          type: "error",
          id: e.data.id,
          error: "No path found",
        })
        return
      }
      postMessage({
        type: "compute",
        id: e.data.id,
        data: result,
        debug: e.data.debug ? getDebugUpdateData()! : undefined,
      } satisfies ParityOutboundComputeMessage)
      break
    }
    case "getDebug": {
      if (!instance) {
        postMessage({
          type: "error",
          id: e.data.id,
          error: "Instance not initialized",
        })
        return
      }
      postMessage({
        type: "getDebug",
        id: e.data.id,
        data: getDebugData(),
      } satisfies ParityOutboundGetDebugMessage)
      break
    }
  }
}
