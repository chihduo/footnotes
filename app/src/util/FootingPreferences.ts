import type { Simfile } from "../chart/sm/Simfile"
import {
  DEFAULT_MOVES,
  FOOTING_MOVES,
  readMovePreferences,
  type FootingMove,
  type MovePreferences,
} from "../chart/stats/parity/FootingMoves"
import { EventHandler } from "./EventHandler"
import { Options } from "./Options"

// Difficulties in one loaded song share exceptions. Opening another simfile
// or reloading the song starts with the dancer's saved choices.
const songExceptions = new WeakMap<Simfile, Set<FootingMove>>()

export function savedMovePreferences() {
  return readMovePreferences(Options.chart.parity.movePreferences)
}

export function effectiveMovePreferences(song: Simfile) {
  const preferences = savedMovePreferences()
  for (const move of songExceptions.get(song) ?? [])
    if (preferences[move] === "exclude") preferences[move] = "allow"
  return preferences
}

export function saveMovePreferences(song: Simfile, values: MovePreferences) {
  const saved = savedMovePreferences()
  for (const move of FOOTING_MOVES) {
    if (values[move] !== saved[move]) songExceptions.get(song)?.delete(move)
  }
  Options.chart.parity.movePreferences = FOOTING_MOVES.filter(
    move => values[move] !== DEFAULT_MOVES[move]
  ).map(move => ({ move, choice: values[move] }))
  Options.saveOptions()
}

export function clearSongExceptions(song: Simfile) {
  songExceptions.delete(song)
  EventHandler.emit("songFootingChanged", song)
}

export function allowMovesForSong(song: Simfile, moves: FootingMove[]) {
  const exceptions = songExceptions.get(song) ?? new Set<FootingMove>()
  moves.forEach(move => exceptions.add(move))
  songExceptions.set(song, exceptions)
  EventHandler.emit("songFootingChanged", song)
}
