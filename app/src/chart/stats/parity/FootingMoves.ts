export const FOOTING_MOVES = ["swing", "crossed"] as const
export type FootingMove = (typeof FOOTING_MOVES)[number]
export type MoveChoice = "default" | "allow" | "exclude"
export type MovePreferences = Record<FootingMove, MoveChoice>
export type MoveSetting = { move: FootingMove; choice: MoveChoice }
export type MoveConflict = { beat: number; moves: FootingMove[] }

export const DEFAULT_MOVES: Readonly<MovePreferences> = {
  swing: "default",
  crossed: "default",
}

export const MOVE_NAMES: Record<FootingMove, string> = {
  swing: "Side-to-side swing",
  crossed: "Crossed feet on Left and Right",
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
      )
        result[setting.move as FootingMove] = setting.choice
    }
  return result
}
