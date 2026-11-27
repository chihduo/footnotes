import { isHoldNote } from "../../sm/NoteTypes"
import { clamp, lerp } from "../../../util/Math"
import {
  DEFAULT_WEIGHTS,
  Foot,
  FootingStyle,
  NATURAL_FAST_STEP,
  NATURAL_SLOW_DOUBLESTEP,
  NATURAL_SLOW_STEP,
  OTHER_PART_OF_FOOT,
  ParityState,
  PlacementData,
  Row,
} from "./ParityDataTypes"
import { getPlayerAngle } from "./ParityUtils"

import { STAGE_LAYOUTS, StageLayout } from "./StageLayouts"

const LEFT_FOOT_PARTS = [Foot.LEFT_HEEL, Foot.LEFT_TOE]
const RIGHT_FOOT_PARTS = [Foot.RIGHT_HEEL, Foot.RIGHT_TOE]

export class ParityCostCalculator {
  private readonly layout: StageLayout
  private readonly footing: FootingStyle
  private readonly swingSupports: StageLayout["lateralSupports"]

  private WEIGHTS: { [key: string]: number }

  constructor(
    type: string,
    weights: { [key: string]: number } | undefined = undefined,
    footing: FootingStyle = "Natural",
    worldToLocal?: number[]
  ) {
    this.layout = STAGE_LAYOUTS[type]
    // A user's swing rule names the physical arrows, even after a quarter-turn.
    this.swingSupports = worldToLocal
      ? this.layout.lateralSupports.map(({ column, sides }) => ({
          column: worldToLocal[column],
          sides: worldToLocal.map(
            (_, local) => sides[worldToLocal.indexOf(local)]
          ),
        }))
      : this.layout.lateralSupports
    this.footing = footing === "Free style" ? "Minimal effort" : footing
    if (weights != undefined) {
      this.WEIGHTS = { ...weights }
    } else {
      this.WEIGHTS = { ...DEFAULT_WEIGHTS }
    }
  }

  setWeights(newWeights: { [key: string]: number }) {
    this.WEIGHTS = { ...this.WEIGHTS, ...newWeights }
  }

  getActionCost(
    initialState: ParityState,
    resultState: ParityState,
    rows: Row[],
    rowIndex: number
  ): { [id: string]: number } {
    const lastRow = rows[rowIndex - 1]
    const row = rows[rowIndex]
    let elapsedTime = resultState.second - initialState.second
    if (rowIndex == 0) {
      elapsedTime = 0.1
    }

    const costs: { [id: string]: number } = {}

    // Calculate some data beforehand
    const placementData = this.layout.getPlacementData(
      initialState,
      resultState,
      lastRow,
      row
    )

    // Mine weighting

    costs["MINE"] = this.calcMineCosts(placementData, row)

    costs["HOLDSWITCH"] = this.calcHoldSwitchCosts(placementData, row)

    costs["BRACKETTAP"] = this.calcBracketTapCost(placementData, elapsedTime)

    costs["OTHER"] = this.calcStartCrossover(placementData, rowIndex)

    costs["BRACKETJACK"] = this.calcBracketJackCost(placementData)

    costs["XO_BR"] = this.calcXOBRCost(placementData)

    costs["DOUBLESTEP"] = this.calcDoublestepCost(
      placementData,
      lastRow,
      row,
      elapsedTime
    )

    costs["JUMP"] = this.calcJumpCost(placementData, elapsedTime)

    costs["SLOW_BRACKET"] = this.calcSlowBracketCost(placementData, elapsedTime)

    costs["TWISTED_FOOT"] = this.calcTwistedFoot(placementData)

    costs["FACING"] = this.calcFacingCost(placementData)

    costs["SPIN"] = this.calcSpinCost(placementData)

    costs["FOOTSWITCH"] = this.calcSlowFootswitchCost(
      placementData,
      row,
      elapsedTime
    )

    costs["SIDESWITCH"] = this.calcSideswitchCost(placementData)

    // add penalty if jacked

    costs["MISSED_FOOTSWITCH"] = this.calcMissedFootswitchCost(
      placementData,
      row
    )

    // To do: small weighting for swapping heel with toe or toe with heel (both add up)

    // To do: huge weighting for having foot direction opposite of eachother (can't twist one leg 180 degrees)

    costs["JACK"] = this.calcJackCost(placementData, elapsedTime)

    costs["DISTANCE"] =
      this.footing == "Minimal effort"
        ? this.calcEffortCost(placementData, elapsedTime)
        : this.calcDistanceCost(placementData, elapsedTime)

    costs["CROWDED_BRACKET"] = this.calcCrowdedBracketCost(
      placementData,
      elapsedTime
    )

    costs["SHARED_ARROW"] = this.calcSharedArrowCost(resultState)

    costs["BRACKET"] = this.calcBracketCost(resultState)

    costs["OPPOSITE_MOVE"] =
      this.footing == "Minimal effort"
        ? this.calcOppositeMoveCost(placementData)
        : 0

    let totalCost = 0
    for (const c in costs) {
      totalCost += costs[c]
    }
    costs["TOTAL"] = totalCost
    // These describe the transition for path selection. TOTAL remains the
    // ordinary cost for the selected footing style.
    if (this.layout.lateralSupports.length) {
      if (this.hasReversedSides(resultState)) costs["REVERSED_SIDES"] = 1
      if (costs["BRACKET"] && row.holdTails.size) {
        const pivot = this.holdPivotCost(initialState, resultState, row)
        if (pivot) costs["HOLD_PIVOT"] = pivot
      }
      if (this.hasAnchoredSwing(initialState, resultState, row))
        costs["ANCHORED_SWING"] = 1
      const contactCost =
        costs["MINE"] +
        costs["BRACKET"] +
        costs["TWISTED_FOOT"] +
        costs["SHARED_ARROW"] +
        this.holdTransfers(initialState, resultState, row) *
          this.WEIGHTS.HOLDSWITCH
      if (contactCost) costs["CONTACT_COST"] = contactCost
    }
    return costs
  }

  // Does the left foot in resultPlacement overlap the right foot in initialPlacement?
  doesLeftFootOverlapRight(data: PlacementData): boolean {
    if (data.resultState.rightHeel == -1) return false
    if (
      data.resultState.rightHeel == data.resultState.leftHeel ||
      data.resultState.rightHeel == data.resultState.leftToe
    ) {
      return true
    }
    if (data.resultState.rightToe == -1) return false
    if (
      data.resultState.rightToe == data.resultState.leftHeel ||
      data.resultState.rightToe == data.resultState.leftToe
    ) {
      return true
    }

    return false
  }

  // Does the right foot in resultPlacement overlap the left foot in initialPlacement?
  doesRightFootOverlapLeft(data: PlacementData): boolean {
    if (data.resultState.leftHeel == -1) return false
    if (
      data.resultState.leftHeel == data.resultState.rightHeel ||
      data.resultState.leftHeel == data.resultState.rightToe
    ) {
      return true
    }
    if (data.resultState.leftToe == -1) return false
    if (
      data.resultState.leftToe == data.resultState.rightHeel ||
      data.resultState.leftToe == data.resultState.rightToe
    ) {
      return true
    }

    return false
  }

  // breakout all of the function costs

  calcMineCosts(data: PlacementData, row: Row) {
    for (let i = 0; i < this.layout.layout.length; i++) {
      if (
        data.resultState.combinedColumns[i] != Foot.NONE &&
        row.mines[i] !== undefined
      ) {
        return this.WEIGHTS.MINE
      }
    }
    return 0
  }

  calcHoldSwitchCosts(data: PlacementData, row: Row) {
    let cost = 0

    for (let c = 0; c < row.holds.length; c++) {
      if (row.holds[c] === undefined) continue
      if (row.holds[c]!.beat < data.initialState.beat) continue // the new hold wasn't there in the previous row
      const initialFoot = data.initialState.combinedColumns[c]
      const resultFoot = data.resultState.combinedColumns[c]
      if (
        initialFoot != resultFoot &&
        initialFoot != OTHER_PART_OF_FOOT[resultFoot]
      ) {
        const tempcost =
          this.WEIGHTS.HOLDSWITCH *
          (data.resultState.footColumns[initialFoot] == -1
            ? 1
            : Math.sqrt(
                this.layout.getDistanceSq(
                  c,
                  data.resultState.footColumns[initialFoot]
                )
              ))
        // const tempcost2 =
        //   this.WEIGHTS.HOLDSWITCH *
        //   (data.initialState.footColumns[resultFoot] == -1
        //     ? 1
        //     : Math.sqrt(
        //         this.layout.getDistanceSq(
        //           c,
        //           data.resultState.footColumns[resultFoot]
        //         )
        //       ))
        cost += tempcost
      }
    }

    return cost
  }

  calcBracketTapCost(data: PlacementData, elapsedTime: number) {
    let cost = 0

    // Small penalty for trying to jack a bracket during a hold
    if (data.resultState.leftHeel != -1 && data.resultState.leftToe != -1) {
      let jackPenalty = 1
      if (
        data.initialState.movedFeet.has(Foot.LEFT_HEEL) ||
        data.initialState.movedFeet.has(Foot.LEFT_TOE)
      )
        jackPenalty = 1 / elapsedTime
      if (
        data.resultState.holdFeet.has(Foot.LEFT_HEEL) !=
        data.resultState.holdFeet.has(Foot.LEFT_TOE)
      ) {
        cost += this.WEIGHTS.BRACKETTAP * jackPenalty
      }
    }

    if (data.resultState.rightHeel != -1 && data.resultState.rightToe != -1) {
      let jackPenalty = 1
      if (
        data.initialState.movedFeet.has(Foot.RIGHT_HEEL) ||
        data.initialState.movedFeet.has(Foot.RIGHT_TOE)
      )
        jackPenalty = 1 / elapsedTime
      if (
        data.resultState.holdFeet.has(Foot.RIGHT_HEEL) !=
        data.resultState.holdFeet.has(Foot.RIGHT_TOE)
      ) {
        cost += this.WEIGHTS.BRACKETTAP * jackPenalty
      }
    }

    return cost
  }

  calcStartCrossover(data: PlacementData, rowIndex: number) {
    // Don't start the chart crossed over
    if (data.rightPos.x < data.leftPos.x && rowIndex == 0) {
      return this.WEIGHTS.START_XO
    }
    return 0
  }

  calcBracketJackCost(data: PlacementData) {
    if (data.jumped) return 0
    if (
      (data.leftJack && data.leftBracket) ||
      (data.rightJack && data.rightBracket)
    ) {
      return this.WEIGHTS.BRACKETJACK
    }
    return 0
  }

  calcXOBRCost(data: PlacementData) {
    let cost = 0
    const crossedOver = data.rightPos.x < data.leftPos.x
    if (data.leftBracket && crossedOver) {
      cost += this.WEIGHTS.XO_BR
    }
    if (data.rightBracket && crossedOver) {
      cost += this.WEIGHTS.XO_BR
    }
    return cost
  }

  calcDoublestepCost(
    data: PlacementData,
    lastRow: Row,
    row: Row,
    elapsedTime: number
  ) {
    if (data.leftDoubleStep || data.rightDoubleStep) {
      // Check if we are allowed to DS

      for (let i = 0; i < this.layout.layout.length; i++) {
        const hold = lastRow.holds[i]
        // If there is a hold that extends past the last row, we can DS
        if ((hold && !lastRow.holdTails.has(i)) || row.holds[i] !== undefined) {
          return 0
        }
      }

      if (data.leftDoubleStep) {
        const willHitMine =
          row.mines[data.initialState.footColumns[Foot.LEFT_HEEL]] ||
          row.fakeMines[data.initialState.footColumns[Foot.LEFT_HEEL]] ||
          row.mines[data.initialState.footColumns[Foot.LEFT_TOE]] ||
          row.fakeMines[data.initialState.footColumns[Foot.LEFT_TOE]]
        if (willHitMine) return 0
      }
      if (data.rightDoubleStep) {
        const willHitMine =
          row.mines[data.initialState.footColumns[Foot.RIGHT_HEEL]] ||
          row.fakeMines[data.initialState.footColumns[Foot.RIGHT_HEEL]] ||
          row.mines[data.initialState.footColumns[Foot.RIGHT_TOE]] ||
          row.fakeMines[data.initialState.footColumns[Foot.RIGHT_TOE]]
        if (willHitMine) return 0
      }

      return this.doublestepCost(elapsedTime)
    }
    return 0
  }

  // Natural and Minimal effort footing let a foot step twice in a row when
  // steps are slow, where that's easier than crossing over or switching feet
  doublestepCost(elapsedTime: number) {
    const cost = this.WEIGHTS.DOUBLESTEP / clamp(elapsedTime * 4, 0.3, 1)
    if (this.footing == "Alternating" || elapsedTime <= NATURAL_FAST_STEP)
      return cost
    if (elapsedTime >= NATURAL_SLOW_STEP) return NATURAL_SLOW_DOUBLESTEP
    return lerp(
      cost,
      NATURAL_SLOW_DOUBLESTEP,
      (elapsedTime - NATURAL_FAST_STEP) /
        (NATURAL_SLOW_STEP - NATURAL_FAST_STEP)
    )
  }

  // Except in Alternating footing, two feet never stand on one arrow: stepping
  // on an arrow the other foot is already on doesn't press it again, so a
  // repeated arrow is stepped by the foot that's already there
  calcSharedArrowCost(state: ParityState) {
    if (this.footing == "Alternating") return 0
    for (const left of LEFT_FOOT_PARTS) {
      const col = state.footColumns[left]
      if (col == -1) continue
      if (RIGHT_FOOT_PARTS.some(right => state.footColumns[right] == col))
        return this.WEIGHTS.SHARED_ARROW
    }
    return 0
  }

  // Charge each heel/toe bracket required on this row. A foot still
  // standing where an earlier bracket left it pays no additional cost.
  calcBracketCost(state: ParityState) {
    let cost = 0
    for (const [heel, toe] of [LEFT_FOOT_PARTS, RIGHT_FOOT_PARTS]) {
      if (state.action.includes(heel) && state.action.includes(toe)) {
        cost += this.WEIGHTS.BRACKET
      }
    }
    return cost
  }

  calcJumpCost(data: PlacementData, elapsedTime: number) {
    if (data.jumped) return this.WEIGHTS.JUMP / elapsedTime
    return 0
  }

  private slowBracketThreshold = 0.15
  private slowBracketCap = 0.5
  calcSlowBracketCost(data: PlacementData, elapsedTime: number) {
    if (
      elapsedTime > this.slowBracketThreshold &&
      (data.leftBracket || data.rightBracket) &&
      !data.jumped
    ) {
      return (
        Math.min(this.slowBracketCap, elapsedTime - this.slowBracketThreshold) *
        this.WEIGHTS.SLOW_BRACKET
      )
    }
    return 0
  }

  // Does this placement result in one of the feet being twisted around?
  // This should probably be getting filtered out as an invalid positioning before we
  // even get here, but :shrug:
  calcTwistedFoot(data: PlacementData) {
    // old check, ideally we never do a xobr with the toes facing backward
    // const crossedOver = data.rightPos.x < data.leftPos.x
    const rightBackwards =
      data.resultState.rightHeel != -1 && data.resultState.rightToe != -1
        ? this.layout.layout[data.resultState.rightToe].y <
          this.layout.layout[data.resultState.rightHeel].y
        : false

    const leftBackwards =
      data.resultState.leftHeel != -1 && data.resultState.leftToe != -1
        ? this.layout.layout[data.resultState.leftToe].y <
          this.layout.layout[data.resultState.leftHeel].y
        : false

    if (rightBackwards || leftBackwards) {
      return this.WEIGHTS.TWISTED_FOOT
    }
    return 0
  }

  calcFacingCost(data: PlacementData) {
    let cost = 0

    let dx = data.rightPos.x - data.leftPos.x
    const dy = data.rightPos.y - data.leftPos.y

    const distance = Math.sqrt(dx * dx + dy * dy)
    dx /= distance

    // facing backwards gives a bit of bad weight (scaled heavily the further back you angle, so crossovers aren't Too bad; less bad than doublesteps)
    const heelFacing = dx

    const heelFacingPenalty = Math.pow(-Math.min(heelFacing, 0), 7.2) * 200
    if (heelFacingPenalty > 0) cost += heelFacingPenalty * this.WEIGHTS.FACING
    return cost
  }

  calcSpinCost(data: PlacementData) {
    let cost = 0

    let prevAngle = getPlayerAngle(data.previousLeftPos, data.previousRightPos)

    let angle = getPlayerAngle(data.leftPos, data.rightPos)

    if (Math.abs(angle) < Math.PI / 2 || Math.abs(prevAngle) < Math.PI / 2) {
      return 0
    }

    if (angle < 0) angle += Math.PI * 2
    if (prevAngle < 0) prevAngle += Math.PI * 2

    // prevent facing backwards but not turning causing a spin
    if (angle == prevAngle) return 0

    // If we cross the 180 deg line, that's a spin
    if (
      ((prevAngle <= Math.PI && angle >= Math.PI) ||
        (prevAngle >= Math.PI && angle <= Math.PI)) &&
      data.initialState.frontFoot != data.resultState.frontFoot
    ) {
      cost += this.WEIGHTS.SPIN
    }

    return cost
  }

  // Footswitches are harder to do when they get too slow.
  // Notes with an elapsed time greater than this will incur a penalty
  // 0.2 = 8th notes at 150 bpm
  private SlowFootswitchThreshold = 0.2

  private SlowFootswitchIgnore = 0.4
  calcSlowFootswitchCost(data: PlacementData, row: Row, elapsedTime: number) {
    // ignore footswitch with elapsed times <= SlowFootswitchThreshold; penalise slower footswitches based on distance
    if (
      elapsedTime < this.SlowFootswitchThreshold ||
      elapsedTime >= this.SlowFootswitchIgnore
    ) {
      return 0
    }
    if (data.jumped) return 0

    // footswitching has no penalty if there's a mine nearby
    if (
      row.mines.some(x => x !== undefined) ||
      row.fakeMines.some(x => x !== undefined)
    ) {
      return 0
    }

    // const timeScaled = elapsedTime - this.SlowFootswitchThreshold

    let cost = 0

    for (const foot of data.resultState.movedFeet) {
      const col = data.resultState.footColumns[foot]
      if (data.initialState.combinedColumns[col] == Foot.NONE) continue
      if (
        data.initialState.combinedColumns[col] == foot ||
        data.initialState.combinedColumns[col] == OTHER_PART_OF_FOOT[foot]
      )
        continue
      cost +=
        ((elapsedTime - this.SlowFootswitchThreshold) / elapsedTime) *
        this.WEIGHTS.FOOTSWITCH
    }

    return cost
  }

  calcSideswitchCost(data: PlacementData) {
    let cost = 0
    if (data.jumped) return 0

    this.layout.sideArrows.forEach(col => {
      if (data.resultState.action[col] == Foot.NONE) return
      if (data.initialState.combinedColumns[col] == Foot.NONE) return
      if (
        data.initialState.combinedColumns[col] ==
          data.resultState.action[col] ||
        data.initialState.combinedColumns[col] ==
          OTHER_PART_OF_FOOT[data.resultState.action[col]]
      )
        return
      cost += this.WEIGHTS.SIDESWITCH
    })

    return cost
  }

  calcMissedFootswitchCost(data: PlacementData, row: Row) {
    if (
      (data.leftJack || data.rightJack) &&
      (row.mines.some(x => x !== undefined) ||
        row.fakeMines.some(x => x !== undefined))
    ) {
      return this.WEIGHTS.MISSED_FOOTSWITCH
    }

    return 0
  }

  // Jacks are hard to do the faster they are.
  // Notes with an elapsed time less than this will incur a penalty
  // 0.125 = 16th note at 120bpm
  private JackMaxElapsedTime = 0.125

  calcJackCost(data: PlacementData, elapsedTime: number) {
    // weighting for jacking two notes too close to eachother
    if (
      elapsedTime < this.JackMaxElapsedTime &&
      (data.leftJack || data.rightJack) &&
      !data.previousJumped
    ) {
      return (1 / elapsedTime - 1 / this.JackMaxElapsedTime) * this.WEIGHTS.JACK
    }
    return 0
  }

  calcDistanceCost(data: PlacementData, elapsedTime: number) {
    let cost = 0

    // To do: weighting for moving a foot a far distance in a fast time
    for (const foot of [Foot.LEFT_HEEL, Foot.RIGHT_HEEL]) {
      if (!data.resultState.movedFeet.has(foot)) continue

      const initialPosition =
        foot == Foot.LEFT_HEEL ? data.previousLeftPos : data.previousRightPos

      const resultPosition =
        foot == Foot.LEFT_HEEL ? data.leftPos : data.rightPos

      if (this.isBracketInPlace(data, foot)) continue

      if (data.previousJumped && !data.jumped && elapsedTime < 0.25) {
        elapsedTime = Math.pow(elapsedTime, 1.5)
      }

      const dist =
        (Math.sqrt(
          this.layout.getDistanceSqPoints(initialPosition, resultPosition)
        ) *
          this.WEIGHTS.DISTANCE) /
        elapsedTime
      // if (isBracketing) {
      //   dist = dist * 0.2
      // }

      cost += dist
    }
    return cost
  }

  // If we're bracketing something, and the previous position + new position had an overlap,
  // then we don't need to worry about it, we're not actually moving
  // the foot very far
  isBracketInPlace(data: PlacementData, foot: Foot) {
    const isBracketing =
      foot == Foot.LEFT_HEEL ? data.leftBracket : data.rightBracket
    if (!isBracketing) return false

    const initialHeel = data.initialState.footColumns[foot]
    const initialToe = data.initialState.footColumns[OTHER_PART_OF_FOOT[foot]]

    const resultHeel = data.resultState.footColumns[foot]
    let resultToe = data.resultState.footColumns[OTHER_PART_OF_FOOT[foot]]
    if (resultToe == -1) resultToe = resultHeel

    if (initialHeel != -1) {
      if (initialHeel == resultHeel || initialHeel == resultToe) {
        return true
      }
    }

    if (initialToe != -1) {
      if (initialToe == resultHeel || initialToe == resultToe) {
        return true
      }
    }
    return false
  }

  // In Minimal effort footing, each move costs effort: TRAVEL for each panel
  // the foot travels, plus SPEED times its speed squared, like the energy of
  // the leg's swing. Feet move as little as they can, and long fast moves are
  // the most expensive. A foot that didn't step in the previous row has had
  // about twice the time since then to make its move.
  calcEffortCost(data: PlacementData, elapsedTime: number) {
    let cost = 0

    for (const [heel, toe] of [LEFT_FOOT_PARTS, RIGHT_FOOT_PARTS]) {
      if (!data.resultState.movedFeet.has(heel)) continue
      if (this.isBracketInPlace(data, heel)) continue

      const isLeft = heel == Foot.LEFT_HEEL
      const distance = Math.sqrt(
        this.layout.getDistanceSqPoints(
          isLeft ? data.previousLeftPos : data.previousRightPos,
          isLeft ? data.leftPos : data.rightPos
        )
      )
      if (distance == 0) continue

      const steppedBefore =
        data.initialState.movedFeet.has(heel) ||
        data.initialState.movedFeet.has(toe)
      const time = steppedBefore ? elapsedTime : elapsedTime * 2
      cost +=
        this.WEIGHTS.TRAVEL * distance +
        this.WEIGHTS.SPEED * (distance / time) ** 2
    }
    return cost
  }

  // In Minimal effort footing, a foot avoids moving straight across the pad,
  // between Up and Down or Left and Right, two panels apart. In slow passages
  // it steps twice with the same foot to a neighbouring arrow instead, but it
  // still crosses the pad rather than move the other foot too and cross over,
  // or step twice quickly with the same foot.
  calcOppositeMoveCost(data: PlacementData) {
    let cost = 0

    for (const heel of [Foot.LEFT_HEEL, Foot.RIGHT_HEEL]) {
      if (!data.resultState.movedFeet.has(heel)) continue
      if (this.isBracketInPlace(data, heel)) continue

      const isLeft = heel == Foot.LEFT_HEEL
      const distanceSq = this.layout.getDistanceSqPoints(
        isLeft ? data.previousLeftPos : data.previousRightPos,
        isLeft ? data.leftPos : data.rightPos
      )
      if (Math.abs(distanceSq - 4) < 1e-6) cost += this.WEIGHTS.OPPOSITE_MOVE
    }
    return cost
  }

  // Count a fully reversed stance on the lateral panels, including the
  // occupied end of a bracket. Ordinary diagonal crossovers stay available.
  private hasReversedSides(state: ParityState) {
    let leftX = -Infinity
    let rightX = Infinity
    for (const col of this.layout.sideArrows) {
      const part = state.combinedColumns[col]
      const x = this.layout.layout[col].x
      if (LEFT_FOOT_PARTS.includes(part)) leftX = Math.max(leftX, x)
      if (RIGHT_FOOT_PARTS.includes(part)) rightX = Math.min(rightX, x)
    }
    return leftX > rightX
  }

  // The same shoe keeps the ending hold pressed while its heel or toe starts
  // an adjacent hold. Only this bracket is eligible for the uncrossed route.
  private holdPivotCost(before: ParityState, after: ParityState, row: Row) {
    let cost = 0
    for (const col of row.holdTails) {
      const part = after.action[col]
      if (!part) continue
      const other = OTHER_PART_OF_FOOT[part]
      const old = before.combinedColumns[col]
      const head = row.notes[after.action.indexOf(other)]
      if ((old === part || old === other) && head && isHoldNote(head))
        cost += this.WEIGHTS.BRACKET
    }
    return cost
  }

  // A support foot can retap the same arrow or keep it through several rows.
  // Use occupied panels so a heel/toe change on a bracket stays on one foot.
  private hasAnchoredSwing(before: ParityState, after: ParityState, row: Row) {
    for (const { column, sides } of this.swingSupports) {
      const support = before.combinedColumns[column]
      const current = after.combinedColumns[column]
      if (!support || !current) continue
      // On a continuing hold, swapping the supporting foot during the swing
      // also needs a replan. A free foot can legitimately leave a tapped panel.
      if (
        !row.holds[column] &&
        current !== support &&
        current !== OTHER_PART_OF_FOOT[support]
      )
        continue
      const moving = LEFT_FOOT_PARTS.includes(support)
        ? RIGHT_FOOT_PARTS
        : LEFT_FOOT_PARTS
      const landing = LEFT_FOOT_PARTS.includes(current)
        ? RIGHT_FOOT_PARTS
        : LEFT_FOOT_PARTS
      const start = this.occupiedSide(before, moving, sides)
      const end = this.occupiedSide(after, landing, sides)
      if (start * end < 0) return true
    }
    return false
  }

  private occupiedSide(state: ParityState, parts: Foot[], sides: number[]) {
    for (const part of parts) {
      const col = state.footColumns[part]
      if (state.combinedColumns[col] === part && sides[col]) return sides[col]
    }
    return 0
  }

  private holdTransfers(before: ParityState, after: ParityState, row: Row) {
    let transfers = 0
    for (let col = 0; col < row.holds.length; col++) {
      if (!row.holds[col]) continue
      const oldFoot = before.combinedColumns[col]
      const newFoot = after.combinedColumns[col]
      if (
        oldFoot &&
        newFoot !== oldFoot &&
        newFoot !== OTHER_PART_OF_FOOT[oldFoot]
      )
        transfers++
    }
    return transfers
  }

  calcCrowdedBracketCost(data: PlacementData, elapsedTime: number) {
    let cost = 0

    // Are we trying to bracket a column that the other foot was just on?

    if (data.leftBracket && this.doesLeftFootOverlapRight(data)) {
      cost += this.WEIGHTS.CROWDED_BRACKET / elapsedTime
    }

    if (data.rightBracket && this.doesRightFootOverlapLeft(data)) {
      cost += this.WEIGHTS.CROWDED_BRACKET / elapsedTime
    }

    return cost
  }
}
