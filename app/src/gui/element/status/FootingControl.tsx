import { useEffect, useRef, useState } from "react"
import type { App } from "../../../App"
import {
  readMovePreferences,
  type MoveSetting,
} from "../../../chart/stats/parity/FootingMoves"
import { FOOTING_STYLES } from "../../../chart/stats/parity/ParityDataTypes"
import { STAGE_LAYOUTS } from "../../../chart/stats/parity/StageLayouts"
import { EventHandler } from "../../../util/EventHandler"
import { useOption } from "../../../util/Hooks"
import { Options } from "../../../util/Options"
import { ReactIcon } from "../../Icons"
import { MovePreferencesDialog } from "./MovePreferencesDialog"
import "./footing.css"

export function FootingControl({ app }: { app: App }) {
  const style = useOption<string>("chart.parity.footingStyle")
  const moves = useOption<MoveSetting[]>("chart.parity.movePreferences")
  const custom = Object.values(readMovePreferences(moves)).filter(
    choice => choice !== "default"
  ).length
  const [menu, setMenu] = useState(false)
  const [dialog, setDialog] = useState(false)
  const [, refresh] = useState(0)
  const wrap = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const chart = app.chartManager.loadedChart
  const conflict = chart?.stats.parity?.moveConflict

  useEffect(() => {
    const update = () => refresh(n => n + 1)
    const newChart = () => {
      setMenu(false)
      setDialog(false)
      update()
    }
    EventHandler.on("chartLoaded", newChart)
    EventHandler.on("parityModified", update)
    EventHandler.on("footingCalculationFailed", update)
    return () => {
      EventHandler.off("chartLoaded", newChart)
      EventHandler.off("parityModified", update)
      EventHandler.off("footingCalculationFailed", update)
    }
  }, [])
  useEffect(() => {
    if (!menu) return
    wrap.current
      ?.querySelector<HTMLButtonElement>('[aria-checked="true"]')
      ?.focus()
    const outside = (e: PointerEvent) => {
      if (e.target instanceof Node && !wrap.current?.contains(e.target))
        setMenu(false)
    }
    document.addEventListener("pointerdown", outside)
    return () => document.removeEventListener("pointerdown", outside)
  }, [menu])
  function close() {
    setMenu(false)
    setDialog(false)
    if (dialog)
      requestAnimationFrame(() =>
        trigger.current?.focus({ preventScroll: true })
      )
    else trigger.current?.focus({ preventScroll: true })
  }
  function openDialog() {
    setMenu(false)
    setDialog(true)
  }

  return (
    <div
      className="playback-counter practice-footing"
      ref={wrap}
      onBlur={e => {
        if (!e.currentTarget.contains(e.relatedTarget)) setMenu(false)
      }}
    >
      <div className="dropdown">
        <button
          type="button"
          ref={trigger}
          className="dropdown-selected"
          aria-label={`Footing: ${style}`}
          aria-haspopup="menu"
          aria-expanded={menu}
          onClick={() => setMenu(!menu)}
          onKeyDown={e => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault()
              setMenu(true)
            }
          }}
        >
          {style}
          <ReactIcon id="CHEVRON" width={12} />
        </button>
        {menu && (
          <div
            className="dropdown-items footing-menu"
            role="menu"
            aria-label="Footing"
            onKeyDown={e => {
              if (e.key === "Escape") {
                e.preventDefault()
                close()
                return
              }
              const items = [
                ...e.currentTarget.querySelectorAll<HTMLButtonElement>(
                  "button:enabled"
                ),
              ]
              const ix = items.indexOf(
                document.activeElement as HTMLButtonElement
              )
              const step =
                e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0
              if (step) {
                e.preventDefault()
                items[(ix + step + items.length) % items.length]?.focus()
              }
            }}
          >
            {FOOTING_STYLES.map(item => (
              <button
                type="button"
                key={item}
                className="dropdown-item"
                role="menuitemradio"
                aria-checked={style === item}
                onClick={() => {
                  if (style !== item) Options.chart.parity.footingStyle = item
                  close()
                }}
              >
                {item}
              </button>
            ))}
            <button
              type="button"
              className="dropdown-item move-preferences-entry"
              role="menuitem"
              disabled={!chart}
              onClick={openDialog}
            >
              Move preferences…
            </button>
          </div>
        )}
      </div>
      {conflict ? (
        <button
          className="footing-conflict-link"
          type="button"
          onClick={openDialog}
        >
          Footing conflict · beat {+conflict.beat.toFixed(3)}
        </button>
      ) : (
        <div
          className="playback-counter-label"
          title={
            custom
              ? `${custom} ${custom === 1 ? "move" : "moves"} customized`
              : undefined
          }
        >
          Footing{custom ? ` · ${custom} custom` : ""}
        </div>
      )}
      {dialog && chart && (
        <MovePreferencesDialog
          key={chart._id}
          app={app}
          chart={chart}
          style={style}
          applicable={
            !!STAGE_LAYOUTS[chart.gameType.id]?.lateralSupports.length
          }
          onClose={close}
        />
      )}
    </div>
  )
}
