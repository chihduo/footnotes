import { getDancerTiming } from "../../../gui/dancer/DancerFootwork"
import { WaterfallManager } from "../../../gui/element/WaterfallManager"
import { effectiveMovePreferences } from "../../../util/FootingPreferences"
import type { Simfile } from "../../sm/Simfile"
import { EventHandler } from "../../../util/EventHandler"
import { Options } from "../../../util/Options"
import { Chart } from "../../sm/Chart"
import { ChartAnalyzer } from "../ChartAnalyzer"
import ParityInternals from "./ParityInternals?worker"
import {
  DEFAULT_FOOTING_STYLE,
  FOOTING_STYLES,
  FootingStyle,
} from "./ParityDataTypes"
import {
  ParityInboundMessage,
  ParityOutboundMessage,
} from "./ParityWebWorkerTypes"

export class ParityAnalyzer extends ChartAnalyzer {
  worker?: Worker
  active = false
  disabled = false

  private pendingJobs = new Map<
    number,
    {
      resolve: (value: any) => void
      reject: (reason?: any) => void
    }
  >()
  private messageId = 0

  private eventHandler = ((item: string) => {
    if (item === "chart.parity.enabled") {
      if (Options.chart.parity.enabled) {
        // If the analyzer is still loading, onLoad calculates parity itself
        if (this.active) this.initializeWorker().then(() => this.calculateAll())
        return
      } else {
        this.terminateWorker()
        if (this.active) this.clearFooting()
      }
    }
    if (item === "audio.rate") {
      if (
        this.chart.stats.parity?.plannedRate !== undefined ||
        this.chart.stats.parity?.crossingPlan ||
        this.pendingJobs.size
      )
        this.calculateAll()
      return
    }
    // The footing style is set when the worker starts, so restart it.
    // A new worker also starts with empty caches of costs.
    if (
      item === "chart.parity.footingStyle" ||
      item === "chart.parity.movePreferences"
    ) {
      if (this.active && Options.chart.parity.enabled) {
        this.restart()
      }
      return
    }
    if (
      (item == "debug.parity.showGraph" || item == "debug.parity.showDebug") &&
      this.worker &&
      (Options.debug.parity.showGraph || Options.debug.parity.showDebug)
    ) {
      if (this.disabled) return
      this.postMessage({
        type: "getDebug",
      })
        .then(data => {
          if (this.chart.stats.parity && data.data)
            this.chart.stats.parity.debug = data.data
        })
        .catch(error => {
          console.error("Failed to get parity debug data:", error)
        })
    }
  }).bind(this)

  private clearFooting() {
    this.chart.stats.parity = undefined
    for (const note of this.chart.getNotedata())
      if (note.parity) delete note.parity.foot
    EventHandler.emit("parityModified", this.chart)
  }

  private restart() {
    this.terminateWorker()
    this.clearFooting()
    this.initializeWorker().then(() => this.calculateAll())
  }

  private songMovesChanged = (song: Simfile) => {
    if (this.active && Options.chart.parity.enabled && song === this.chart.sm)
      this.restart()
  }

  constructor(chart: Chart) {
    super(chart)

    EventHandler.on("userOptionUpdated", this.eventHandler)
    EventHandler.on("songFootingChanged", this.songMovesChanged)
  }

  recalculate(startBeat: number, endBeat: number) {
    this.workerCalculate(startBeat, endBeat)
  }

  calculateAll() {
    this.workerCalculate(0, this.chart.getLastBeat())
  }

  // We can use a web worker to make sure the page doesn't freeze while calculating parity
  // This is good for long/complex charts
  workerCalculate(startBeat: number, endBeat: number) {
    if (!this.active || !Options.chart.parity.enabled || this.disabled) return
    const worker = this.worker
    const start = performance.now()
    const notedata = this.chart.getNotedata()
    this.postMessage({
      type: "compute",
      startBeat,
      endBeat,
      notedata,
      timing: getDancerTiming(this.chart, Options.audio.rate),
      debug: Options.debug.parity.showDebug || Options.debug.parity.showGraph,
    })
      .then(event => {
        if (this.worker !== worker) return
        // Debug deltas must still be applied in worker order when the user
        // changes rate again while a calculation is running.
        const staleRate =
          event.data.plannedRate !== undefined &&
          event.data.plannedRate !== Options.audio.rate
        if (staleRate && !event.debug) return
        if (!staleRate)
          notedata.forEach(note => {
            const key = note.beat.toFixed(3) + "-" + note.col
            const foot = event.data.parityLabels.get(key)
            if (foot) {
              if (!note.parity) note.parity = {}
              note.parity.foot = foot
            } else if (note.parity) delete note.parity.foot
          })
        if (!this.chart.stats.parity) {
          this.chart.stats.parity = {
            ...event.data,
            debug: {
              notedataRows: [],
              nodeRows: [],
              edgeCacheSize: 0,
              nodeMap: new Map(),
              bestPath: [],
              bestPathCost: 0,
              bestPathSet: new Set(),
              stats: {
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
              },
            },
            debugTime: 0,
          }
        } else if (!staleRate) {
          Object.assign(this.chart.stats.parity, event.data)
          this.chart.stats.parity.moveConflict = event.data.moveConflict
        }
        if (event.debug) {
          // Incrementally recreate the debug data instead of sending it over
          const debugData = this.chart.stats.parity.debug

          const newRows = this.chart.stats.parity.debug.notedataRows
            .slice(0, event.debug.removedRowsStart)
            .concat(event.debug.newRows)
            .concat(debugData.notedataRows.slice(event.debug.removedRowsEnd))
          debugData.notedataRows = newRows

          const statesToRemove =
            event.debug?.newStates.length -
            (event.debug.newRows.length -
              event.debug.removedRowsEnd +
              event.debug.removedRowsStart)
          const removedStates = debugData.nodeRows.slice(
            Math.max(event.debug.removedRowsStart - 1, 0),
            statesToRemove
          )
          const newStates = this.chart.stats.parity.debug.nodeRows
            .slice(0, Math.max(0, event.debug.removedRowsStart - 1))
            .concat(event.debug.newStates)
            .concat(
              debugData.nodeRows.slice(
                Math.max(0, event.debug.removedRowsStart - 1 + statesToRemove)
              )
            )

          removedStates.forEach(row => {
            row.nodes.forEach(node => {
              debugData.nodeMap.delete(node.key)
            })
          })

          event.debug.newStates.forEach(row => {
            row.nodes.forEach(node => {
              debugData.nodeMap.set(node.key, node)
            })
          })

          debugData.nodeRows = newStates
          debugData.stats = event.debug.stats
          debugData.edgeCacheSize = event.debug.edgeCacheSize
          debugData.bestPath = event.debug.bestPath
          debugData.bestPathCost = event.debug.bestPathCost
          debugData.bestPathSet = event.debug.bestPathSet
        }

        this.chart.stats.parity.debugTime = performance.now() - start
        if (!staleRate) EventHandler.emit("parityModified", this.chart)
      })
      .catch(error => {
        if (this.worker !== worker) return
        console.error("Failed to calculate parity:", error)
        EventHandler.emit("footingCalculationFailed", this.chart)
        // Parity data is cleared when parity is disabled mid-calculation
        if (this.chart.stats.parity)
          this.chart.stats.parity.debugTime = performance.now() - start
      })
  }

  async onLoad() {
    this.active = true
    if (!Options.chart.parity.enabled) return
    await this.initializeWorker()
    if (this.active) this.calculateAll()
  }

  onUnload(): void {
    this.terminateWorker()
    this.active = false
    this.clearFooting()
  }

  reset() {}

  destroy() {
    this.active = false
    this.terminateWorker()
    EventHandler.off("userOptionUpdated", this.eventHandler)
    EventHandler.off("songFootingChanged", this.songMovesChanged)
  }

  async initializeWorker() {
    const worker = new ParityInternals()
    this.worker = worker
    this.worker.onmessage = (event: MessageEvent<ParityOutboundMessage>) => {
      if (this.worker !== worker) return
      const { id } = event.data
      if (this.pendingJobs.has(id)) {
        const job = this.pendingJobs.get(id)!
        this.pendingJobs.delete(id)
        if (event.data.type == "error") {
          job.reject(event.data.error)
        } else {
          job.resolve(event.data)
        }
      } else {
        console.warn(`Parity: Received message with unknown id: ${id}`)
      }
    }

    this.postMessage({
      type: "init",
      gameType: this.chart.gameType.id,
      moves: effectiveMovePreferences(this.chart.sm),
      footing: FOOTING_STYLES.includes(
        Options.chart.parity.footingStyle as FootingStyle
      )
        ? (Options.chart.parity.footingStyle as FootingStyle)
        : DEFAULT_FOOTING_STYLE,
    }).catch(error => {
      // Ignore workers terminated before they finished initializing,
      // e.g. when switching charts
      if (this.worker !== worker) return
      WaterfallManager.createFormatted(
        "Failed to initialize parity worker: " + error,
        "error"
      )
      this.disabled = true
      EventHandler.emit("footingCalculationFailed", this.chart)
    })
  }

  terminateWorker() {
    this.disabled = false
    this.worker?.terminate()
    this.worker = undefined
    this.pendingJobs.forEach((job, id) => {
      job.reject(new Error("Parity worker terminated"))
      this.pendingJobs.delete(id)
    })
    this.messageId = 0
  }

  async postMessage<Message extends Omit<ParityInboundMessage, "id">>(
    message: Message
  ): Promise<Extract<ParityOutboundMessage, { type: Message["type"] }>> {
    if (!this.worker) {
      throw new Error("Parity worker is not initialized")
    }

    return new Promise((resolve, reject) => {
      const messageId = this.messageId
      this.worker!.postMessage({
        ...message,
        id: messageId,
      } as ParityInboundMessage)
      this.pendingJobs.set(messageId, { resolve, reject })
      this.messageId++
      if (this.messageId >= 10000) {
        this.messageId = 0
      }
    })
  }
}
