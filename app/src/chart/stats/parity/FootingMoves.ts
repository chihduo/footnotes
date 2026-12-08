import type { StageLayout } from "./StageLayouts"

export const FOOTING_MOVES = ["swing", "crossed", "bracket"] as const
export type FootingMove = (typeof FOOTING_MOVES)[number]
export type MoveChoice = "default" | "allow" | "exclude"
export type MovePreferences = Record<FootingMove, MoveChoice>
export type MoveSetting = { move: FootingMove; choice: MoveChoice }
export type MoveConflict = { beat: number; moves: FootingMove[] }

export const DEFAULT_MOVES: Readonly<MovePreferences> = {
  swing: "default",
  crossed: "default",
  bracket: "exclude",
}

export const MOVE_NAMES: Record<FootingMove, string> = {
  swing: "Side-to-side swing",
  crossed: "Crossed feet on Left and Right",
  bracket: "Two panels with one foot",
}

export const MOVE_EDGES = {
  swing: "ANCHORED_SWING",
  crossed: "REVERSED_SIDES",
  bracket: "BRACKET",
}

export function excludedFootingMoves(
  moves: Readonly<MovePreferences>,
  layout: StageLayout
) {
  return FOOTING_MOVES.filter(move =>
    move === "bracket"
      ? moves.bracket !== "allow"
      : layout.lateralSupports.length > 0 && moves[move] === "exclude"
  )
}

// Read saved settings by name so older or unfamiliar entries stay harmless.
export function readMovePreferences(settings: unknown): MovePreferences {
  const result = { ...DEFAULT_MOVES }
  if (Array.isArray(settings))
    for (const setting of settings) {
      if (
        setting &&
        FOOTING_MOVES.includes(setting.move) &&
        (setting.choice === "default" ||
          setting.choice === "allow" ||
          setting.choice === "exclude")
      ) {
        const move = setting.move as FootingMove
        result[move] =
          setting.choice === "default" ? DEFAULT_MOVES[move] : setting.choice
      }
    }
  return result
}
