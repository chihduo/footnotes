import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import type { App } from "../../../App"
import type { Chart } from "../../../chart/sm/Chart"
import {
  DEFAULT_MOVES,
  FOOTING_MOVES,
  MOVE_NAMES,
  type FootingMove,
  type MoveChoice,
} from "../../../chart/stats/parity/FootingMoves"
import { STAGE_LAYOUTS } from "../../../chart/stats/parity/StageLayouts"
import {
  allowMovesForSong,
  clearSongExceptions,
  effectiveMovePreferences,
  savedMovePreferences,
  saveMovePreferences,
} from "../../../util/FootingPreferences"
import { useOption } from "../../../util/Hooks"
import { EventHandler } from "../../../util/EventHandler"
import { firstChangedFootingBeat } from "../../dancer/FootingComparison"
import { getWindowBounds, WINDOW_MARGIN } from "../../window/Window"

const moveDescriptions = {
  swing:
    "Keep one foot on Up or Down while the other moves between Left and Right.",
  crossed:
    "Face the screen with your left foot on Right and your right foot on Left.",
  bracket:
    "Press two neighboring panels at the same time with the heel and toe of one foot. This is called a bracket.",
}
const defaultHints = {
  swing:
    "When plans have the same number of fast steps, the bot prefers fewer side-to-side swings.",
  crossed:
    "When plans have the same number of fast steps, the bot prefers fewer crossed stances.",
  bracket:
    "Use one foot per panel. If a chart requires a bracket, the bot flags that beat.",
}

const panels = [
  ["Up", "↑"],
  ["Left", "←"],
  ["Right", "→"],
  ["Down", "↓"],
] as const
type PadFeet = Partial<Record<(typeof panels)[number][0], "L" | "R">>

function Pad({
  feet,
  caption,
  description,
}: {
  feet: PadFeet
  caption: string
  description: string
}) {
  return (
    <figure>
      <div className="move-pad" role="img" aria-label={description}>
        {panels.map(([panel, arrow]) => (
          <span aria-hidden="true" key={panel} data-foot={feet[panel]}>
            {feet[panel] ?? arrow}
          </span>
        ))}
      </div>
      <figcaption>{caption}</figcaption>
    </figure>
  )
}

function PadExample({ move }: { move: FootingMove }) {
  return (
    <details className="move-example" open={move === "swing"}>
      <summary>Pad example</summary>
      <div className="move-pads">
        {move === "swing" ? (
          <>
            <Pad
              feet={{ Down: "L", Right: "R" }}
              caption="Start"
              description="Left foot on Down, right foot on Right."
            />
            <span aria-hidden="true">→</span>
            <Pad
              feet={{ Down: "L", Left: "R" }}
              caption="Next step"
              description="Left foot stays on Down, right foot steps on Left."
            />
          </>
        ) : move === "crossed" ? (
          <Pad
            feet={{ Left: "R", Right: "L" }}
            caption="Facing the screen"
            description="Right foot on Left, left foot on Right, facing the screen."
          />
        ) : (
          <Pad
            feet={{ Down: "R", Right: "R" }}
            caption="One foot on Down and Right"
            description="The right foot presses Down and Right together."
          />
        )}
        <div className="move-pad-key">
          <span>
            <b data-foot="L">L</b> Left foot
          </span>
          <span>
            <b data-foot="R">R</b> Right foot
          </span>
        </div>
      </div>
    </details>
  )
}

function snapshot(app: App, chart: Chart, rate: number) {
  const data = chart.stats.parity
  if (!data || data.plannedRate !== rate) return
  const motion = app.chartManager.getDancerMotion(chart)
  return motion ? { data, motion } : undefined
}

export function MovePreferencesDialog({
  app,
  chart,
  style,
  onClose,
}: {
  app: App
  chart: Chart
  style: string
  onClose: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const rate = useOption<number>("audio.rate")
  const layout = STAGE_LAYOUTS[chart.gameType.id]
  const saved = savedMovePreferences()
  const effective = effectiveMovePreferences(chart.sm)
  const [draft, setDraft] = useState(saved)
  const [comparison, setComparison] = useState<{
    before: ReturnType<typeof snapshot>
    rate: number
    style: string
  }>()
  const [failed, setFailed] = useState(false)
  const data = chart.stats.parity
  const conflict = data?.moveConflict
  const dirty = FOOTING_MOVES.some(move => saved[move] !== draft[move])
  const exceptions = FOOTING_MOVES.filter(
    move => saved[move] !== effective[move]
  )
  useLayoutEffect(() => {
    const dialog = ref.current!
    const statusBar = document.getElementById("status-widget")
    function position() {
      const { left, top, width, height } = getWindowBounds(app.view)
      const right = document.documentElement.clientWidth - left - width
      const bottom = document.documentElement.clientHeight - top - height
      dialog.style.inset = `${top}px ${right}px ${bottom}px ${left}px`
      dialog.style.maxWidth = Math.max(0, width - 2 * WINDOW_MARGIN) + "px"
      dialog.style.maxHeight = Math.max(0, height - 2 * WINDOW_MARGIN) + "px"
    }
    position()
    dialog.showModal()
    const observer = new ResizeObserver(position)
    observer.observe(app.view)
    if (statusBar) observer.observe(statusBar)
    return () => {
      observer.disconnect()
      dialog.close()
    }
  }, [app])
  useEffect(() => {
    const error = (which: Chart) => {
      if (which === chart) setFailed(true)
    }
    const reset = () => {
      setComparison(undefined)
      setFailed(false)
    }
    EventHandler.on("footingCalculationFailed", error)
    EventHandler.on("chartModified", reset)
    return () => {
      EventHandler.off("footingCalculationFailed", error)
      EventHandler.off("chartModified", reset)
    }
  }, [chart])
  const after = useMemo(
    () => snapshot(app, chart, rate),
    [app, chart, data?.states, rate]
  )
  const compared =
    comparison?.rate === rate && comparison.style === style
      ? comparison
      : undefined
  const before = compared?.before
  const changedBeat = useMemo(
    () =>
      before && after
        ? firstChangedFootingBeat(
            before.data,
            before.motion,
            after.data,
            after.motion
          )
        : undefined,
    [before, after]
  )
  function begin() {
    setComparison({ before: after, rate, style })
    setFailed(false)
  }
  function seek(beat: number) {
    app.chartManager.beat = beat
    onClose()
  }
  return createPortal(
    <dialog
      className="move-dialog"
      ref={ref}
      aria-labelledby="move-prefs-title"
      onCancel={e => {
        e.preventDefault()
        onClose()
      }}
      onClick={e => {
        if (e.target === ref.current) {
          const b = ref.current.getBoundingClientRect()
          if (
            e.clientX < b.left ||
            e.clientX > b.right ||
            e.clientY < b.top ||
            e.clientY > b.bottom
          )
            onClose()
        }
      }}
      onKeyDown={e => e.stopPropagation()}
    >
      <header>
        <div>
          <h2 id="move-prefs-title">Move preferences</h2>
          <p>{style} · Across songs on this device</p>
        </div>
        <button
          type="button"
          className="move-close"
          onClick={onClose}
          aria-label="Close move preferences"
        >
          ×
        </button>
      </header>
      {!layout?.lateralSupports.length && (
        <p>
          {layout
            ? "On Pump charts, the two-panel preference applies. Swing and crossed-feet choices apply to Dance charts."
            : "You can save these choices for Dance and Pump singles and doubles."}
        </p>
      )}
      {FOOTING_MOVES.map(move => (
        <section className="move-row" key={move}>
          <div className="move-choice">
            <div>
              <label htmlFor={"move-" + move}>{MOVE_NAMES[move]}</label>
              <p>{moveDescriptions[move]}</p>
            </div>
            <select
              id={"move-" + move}
              value={draft[move]}
              aria-describedby={"move-hint-" + move}
              onChange={e =>
                setDraft({ ...draft, [move]: e.target.value as MoveChoice })
              }
            >
              {DEFAULT_MOVES[move] === "default" && (
                <option value="default">Style default</option>
              )}
              <option value="allow">Allow</option>
              <option value="exclude">
                {DEFAULT_MOVES[move] === "exclude"
                  ? "Exclude (default)"
                  : "Exclude"}
              </option>
            </select>
          </div>
          <p className="move-hint" id={"move-hint-" + move}>
            {draft[move] === DEFAULT_MOVES[move]
              ? defaultHints[move]
              : draft[move] === "allow"
                ? "The bot may use this move to reduce fast steps or when the selected style prefers it."
                : "Flag the affected beat if the chart requires this move."}
          </p>
          {exceptions.includes(move) && (
            <p className="move-hint">Allowed for this song.</p>
          )}
          <PadExample move={move} />
        </section>
      ))}
      <div className="move-outcome" aria-live="polite">
        {layout && conflict && (
          <div className="move-conflict">
            <strong>
              Footing conflict at beat {+conflict.beat.toFixed(3)}
            </strong>
            <p>
              Your preferences exclude{" "}
              {conflict.moves.map(m => MOVE_NAMES[m]).join(" and ")} here. Foot
              assignments stop before this beat.
            </p>
            <div className="move-actions">
              <button type="button" onClick={() => seek(conflict.beat)}>
                Show affected beat
              </button>
              <button
                type="button"
                onClick={() => {
                  begin()
                  allowMovesForSong(chart.sm, conflict.moves)
                }}
              >
                Allow for this song
              </button>
            </div>
          </div>
        )}
        {compared &&
          layout &&
          (after ? (
            !conflict && (
              <div className="move-result">
                <strong>
                  Fast steps at {Math.round(rate * 100)}% playback
                </strong>
                <span>
                  {before && !before.data.moveConflict
                    ? `${before.motion.fastSteps.length} → `
                    : ""}
                  {after.motion.fastSteps.length}
                </span>
                {changedBeat !== undefined ? (
                  <button type="button" onClick={() => seek(changedBeat)}>
                    Show first changed beat ({+changedBeat.toFixed(3)})
                  </button>
                ) : (
                  before && <p>Same footing throughout this chart.</p>
                )}
              </div>
            )
          ) : (
            <p>
              {failed
                ? "Footing could not be calculated for this chart."
                : "Recalculating footing…"}
            </p>
          ))}
      </div>
      <footer>
        <button
          type="button"
          disabled={FOOTING_MOVES.every(m => draft[m] === DEFAULT_MOVES[m])}
          onClick={() => setDraft({ ...DEFAULT_MOVES })}
        >
          Restore defaults
        </button>
        <button
          type="button"
          className="move-apply confirm"
          disabled={!dirty && !exceptions.length}
          onClick={() => {
            begin()
            if (dirty) saveMovePreferences(chart.sm, draft)
            else clearSongExceptions(chart.sm)
          }}
        >
          {!dirty && exceptions.length ? "Use saved preferences" : "Apply"}
        </button>
      </footer>
    </dialog>,
    document.body
  )
}
