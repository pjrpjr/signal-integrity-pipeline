import type { SourcePortId } from "../board"
import type { ChannelNetlist } from "./channel-netlist"
import { fail } from "./diagnostics"
import { spiceSubcircuitHeader, spiceWords } from "./spice-header"
import type { SpiceNodeName, VoltageProbePlan } from "./types"

/** One group of identical decoupling capacitors, lumped at the plane. */
export interface DecouplingCapacitorGroup {
  count: number
  capacitanceF: number
  /** Equivalent series resistance (ESR) of one capacitor. */
  seriesResistanceOhm: number
  /** Equivalent series inductance (ESL) of one capacitor, including its mounting vias. */
  seriesInductanceH: number
}

/**
 * Lumped board power-delivery network (PDN) between each supply and the chips' rail balls:
 * regulator, one power/ground plane pair, decoupling capacitors and the ball vias.
 */
export interface PowerDeliveryNetwork {
  /**
   * On-die capacitance between each buffer's die power and die ground, with its series resistance.
   * IBIS 4.x files omit it, yet without it the package inductance would feed a node that stores no charge.
   */
  die: { capacitanceF: number; resistanceOhm: number }
  regulator: { resistanceOhm: number; inductanceH: number }
  plane: {
    capacitanceF: number
    resistanceOhm: number
    /** Plane inductance between the decoupling capacitors and each chip. */
    spreadingInductanceH: number
  }
  /** Parallel vias from every rail ball into its plane; each via has this resistance and inductance. */
  via: { count: number; resistanceOhm: number; inductanceH: number }
  decouplingCapacitors: readonly DecouplingCapacitorGroup[]
}

/** Compiled buffers as the channel netlist publishes them. */
type NetlistModels = ChannelNetlist["models"]

/** SPICE lines, rail node overrides and die probes that replace ideal die rails with a board PDN. */
export interface PowerDeliveryDeck {
  /** Compiled buffers whose die rails follow their package into the board. */
  models: NetlistModels
  /** Board-side node for each rail port, behind its ball via. */
  railNodes: Record<SourcePortId, SpiceNodeName>
  lines: string[]
  probes: VoltageProbePlan[]
}

/** The converter pins each die rail with an ideal source named VDIE<n>. */
const DIE_SOURCE_PREFIX = "VDIE"
/** XBUF lines list the pad, then the pullup and pulldown references. */
const BUFFER_PREFIX = "XBUF"
const PULLUP_WORD = 2
const PULLDOWN_WORD = 3

/** Fail unless every value is finite and positive and the counts are whole numbers. */
function validatePowerDeliveryNetwork({
  network,
}: {
  network: PowerDeliveryNetwork
}): void {
  const { die, regulator, plane, via, decouplingCapacitors } = network
  const values = [
    die.capacitanceF,
    die.resistanceOhm,
    regulator.resistanceOhm,
    regulator.inductanceH,
    plane.capacitanceF,
    plane.resistanceOhm,
    plane.spreadingInductanceH,
    via.resistanceOhm,
    via.inductanceH,
    ...decouplingCapacitors.flatMap((group) => [
      group.capacitanceF,
      group.seriesResistanceOhm,
      group.seriesInductanceH,
    ]),
  ]
  const counts = [via.count, ...decouplingCapacitors.map((g) => g.count)]
  const positive = values.every((v) => Number.isFinite(v) && v > 0)
  const whole = counts.every((count) => Number.isInteger(count) && count > 0)
  if (positive && whole) return
  fail(
    "electrical_input",
    "Power delivery network values must be finite and positive, with whole-number counts",
  )
}

/** The pullup and pulldown reference terminals of the model's first buffer. */
interface DieRailTerminals {
  power: string
  ground: string
}

/** Read the die rails the converter's first buffer actually uses. */
function dieRailTerminals({
  source,
}: {
  source: string
}): DieRailTerminals | undefined {
  const buffer = source
    .split("\n")
    .find((line) => line.startsWith(BUFFER_PREFIX))
  if (buffer === undefined) return undefined
  const words = buffer.split(" ")
  return { power: words[PULLUP_WORD], ground: words[PULLDOWN_WORD] }
}

/**
 * Remove the converter's ideal die sources so each die rail reaches the board through its package,
 * and place the on-die capacitance between the buffer's die power and die ground.
 */
function withPackagedDie({
  source,
  die,
}: {
  source: string
  die: PowerDeliveryNetwork["die"]
}): string {
  const rails = dieRailTerminals({ source })
  const end = `.ends ${spiceSubcircuitHeader(source)![0]}`
  const lines: string[] = []
  for (const line of source.split("\n")) {
    if (line.startsWith(DIE_SOURCE_PREFIX)) continue
    if (line === end && rails !== undefined) {
      lines.push(
        `RPDNDIE ${rails.power} PDNDIER ${die.resistanceOhm}`,
        `CPDNDIE PDNDIER ${rails.ground} ${die.capacitanceF}`,
      )
    }
    lines.push(line)
  }
  return lines.join("\n")
}

/** Source ports the model uses as IBIS references, split by the board ground node. */
interface RailPorts {
  power: SourcePortId[]
  ground: SourcePortId[]
}

/** Classify each mapped reference port as ground (board node 0) or power. */
function railPorts({
  models,
  nodeMap,
}: {
  models: NetlistModels
  nodeMap: Readonly<Record<SourcePortId, SpiceNodeName>>
}): RailPorts {
  const ports = new Set<SourcePortId>()
  for (const model of models) {
    const mapped = new Set(Object.values(model.spicePinMapping))
    for (const pin of model.metadata.pins) {
      for (const port of Object.values(pin.references)) {
        if (port !== undefined && mapped.has(port)) ports.add(port)
      }
    }
  }
  const sorted = [...ports].sort()
  return {
    power: sorted.filter((port) => nodeMap[port] !== "0"),
    ground: sorted.filter((port) => nodeMap[port] === "0"),
  }
}

/** The regulator, plane and decoupling capacitors that feed one supply node. */
function planeLines({
  network,
  supplyNode,
  planeNode,
  index,
}: {
  network: PowerDeliveryNetwork
  supplyNode: SpiceNodeName
  planeNode: SpiceNodeName
  index: number
}): string[] {
  const { regulator, plane } = network
  const lines = [
    `RPDNREG${index} ${supplyNode} PDNREG${index} ${regulator.resistanceOhm}`,
    `LPDNREG${index} PDNREG${index} ${planeNode} ${regulator.inductanceH}`,
    `RPDNPLANE${index} ${planeNode} PDNPLANE${index}C ${plane.resistanceOhm}`,
    `CPDNPLANE${index} PDNPLANE${index}C 0 ${plane.capacitanceF}`,
  ]
  for (const [i, group] of network.decouplingCapacitors.entries()) {
    const name = `PDNCAP${index}X${i}`
    lines.push(
      `R${name} ${planeNode} ${name}R ${group.seriesResistanceOhm / group.count}`,
      `L${name} ${name}R ${name}L ${group.seriesInductanceH / group.count}`,
      `C${name} ${name}L 0 ${group.capacitanceF * group.count}`,
    )
  }
  return lines
}

/**
 * Ball vias from one rail port to its plane, with a zero-volt source that senses the rail current.
 * The current also appears as a voltage (1 V per ampere) on node PDNI<name>, so it can be probed.
 */
function viaLines({
  network,
  name,
  ballNode,
  planeNode,
  spreadingInductanceH,
}: {
  network: PowerDeliveryNetwork
  name: string
  ballNode: SpiceNodeName
  planeNode: SpiceNodeName
  spreadingInductanceH: number
}): string[] {
  const { via } = network
  const inductanceH = via.inductanceH / via.count + spreadingInductanceH
  return [
    `VPDN${name} ${planeNode} PDN${name}S 0`,
    `RPDN${name} PDN${name}S PDN${name}R ${via.resistanceOhm / via.count}`,
    `LPDN${name} PDN${name}R ${ballNode} ${inductanceH}`,
    `HPDN${name} PDNI${name} 0 VPDN${name} 1`,
  ]
}

/** Die node names, in the instance's own namespace, for the first buffer of each driving model. */
function dieProbes({
  models,
  instanceNodes,
  groundSourcePortId,
  firstColumn,
}: {
  models: NetlistModels
  instanceNodes: readonly SpiceNodeName[][]
  groundSourcePortId: SourcePortId
  firstColumn: number
}): VoltageProbePlan[] {
  const probes: VoltageProbePlan[] = []
  for (const [i, model] of models.entries()) {
    const [pin] = model.metadata.pins
    const driving = model.metadata.pins.some(
      (candidate) => candidate.runState.mode === "output",
    )
    const terminals = dieRailTerminals({ source: model.source })
    if (!driving || pin === undefined || terminals === undefined) continue
    const header = spiceWords(spiceSubcircuitHeader(model.source)![1])
    const rails = [
      { role: "POWER", terminal: terminals.power },
      { role: "GROUND", terminal: terminals.ground },
    ]
    for (const { role, terminal } of rails) {
      const external = header.indexOf(terminal)
      let signalNode = `xibis${i}.${terminal.toLowerCase()}`
      if (external >= 0) signalNode = instanceNodes[i][external]
      let signalSourceId = pin.references.pulldown ?? groundSourcePortId
      if (role === "POWER")
        signalSourceId = pin.references.pullup ?? groundSourcePortId
      probes.push({
        simulationVoltageProbeId: `pdn_die_${role.toLowerCase()}_${i}`,
        name: `PDN_DIE_${role}_${i}`,
        column: firstColumn + probes.length,
        signalSourceId,
        signalNode,
        referenceSourceId: null,
        referenceNode: "0",
      })
    }
  }
  return probes
}

/** Probe the sensed current of every power rail via, as volts per ampere. */
function currentProbes({
  power,
  firstColumn,
}: {
  power: readonly SourcePortId[]
  firstColumn: number
}): VoltageProbePlan[] {
  return power.map((port, j) => ({
    simulationVoltageProbeId: `pdn_power_current_${j}`,
    name: `PDN_POWER_CURRENT_${j}`,
    column: firstColumn + j,
    signalSourceId: port,
    signalNode: `PDNIP${j}`,
    referenceSourceId: null,
    referenceNode: "0",
  }))
}

/**
 * Replace each chip's ideal die rails with its vendor package plus a lumped board PDN.
 * Ground balls reach board ground (node 0) through their vias; power balls reach a plane fed by
 * decoupling capacitors and the regulator, which sits at the declared supply node.
 */
export function powerDeliveryDeck({
  network,
  models,
  nodeMap,
  groundSourcePortId,
  firstColumn,
}: {
  network: PowerDeliveryNetwork
  models: NetlistModels
  nodeMap: Readonly<Record<SourcePortId, SpiceNodeName>>
  groundSourcePortId: SourcePortId
  firstColumn: number
}): PowerDeliveryDeck {
  validatePowerDeliveryNetwork({ network })
  const { power, ground } = railPorts({ models, nodeMap })
  const railNodes: Record<SourcePortId, SpiceNodeName> = {}
  const lines: string[] = []
  const supplyNodes = [...new Set(power.map((port) => nodeMap[port]))]
  const planeNodes = supplyNodes.map((_, index) => `PDNPLANE${index}`)
  for (const [index, supplyNode] of supplyNodes.entries()) {
    lines.push(
      ...planeLines({
        network,
        supplyNode,
        planeNode: planeNodes[index],
        index,
      }),
    )
  }
  for (const [j, port] of power.entries()) {
    railNodes[port] = `PDNBALLP${j}`
    const planeNode = planeNodes[supplyNodes.indexOf(nodeMap[port])]
    lines.push(
      ...viaLines({
        network,
        name: `P${j}`,
        ballNode: railNodes[port],
        planeNode,
        spreadingInductanceH: network.plane.spreadingInductanceH,
      }),
    )
  }
  for (const [j, port] of ground.entries()) {
    railNodes[port] = `PDNBALLG${j}`
    lines.push(
      ...viaLines({
        network,
        name: `G${j}`,
        ballNode: railNodes[port],
        planeNode: "0",
        spreadingInductanceH: 0,
      }),
    )
  }
  const rewired = models.map((model) => ({
    ...model,
    source: withPackagedDie({ source: model.source, die: network.die }),
  }))
  const instanceNodes = rewired.map((model) =>
    spiceWords(spiceSubcircuitHeader(model.source)![1]).map((terminal) => {
      const port = model.spicePinMapping[terminal]
      return railNodes[port] ?? nodeMap[port]
    }),
  )
  const die = dieProbes({
    models: rewired,
    instanceNodes,
    groundSourcePortId,
    firstColumn,
  })
  const currents = currentProbes({
    power,
    firstColumn: firstColumn + die.length,
  })
  return {
    models: rewired,
    railNodes,
    lines,
    probes: [...die, ...currents],
  }
}
