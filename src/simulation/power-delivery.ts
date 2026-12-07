import { cju } from "@tscircuit/circuit-json-util"
import { cloneCircuitJson, type SourcePortId } from "../board"
import {
  componentSubcircuit,
  dieRailPairs,
  parseSpiceNetlist,
  sameSpiceName,
  withParallelRailBalls,
} from "../buffers"
import type { ChannelNetlist } from "./channel-netlist"
import { chipProbes, type PowerDeliveryProbe } from "./power-delivery-probes"
import {
  type ChipRails,
  chipRails,
  type NetlistModel,
  type SupplyPlane,
  supplyPlanes,
} from "./power-delivery-rails"
import type {
  ChipPowerDelivery,
  PowerDeliveryNetwork,
} from "./power-delivery-types"
import { validatePowerDeliveryNetwork } from "./power-delivery-validation"
import { spiceSubcircuitHeader, spiceWords } from "./spice-header"
import type { SpiceNodeName } from "./types"

/** SPICE lines, rail node overrides, rewired models and probes for a board PDN. */
export interface PowerDeliveryDeck {
  /** Compiled buffers with parallel ball copies and any on-die decoupling of their chip. */
  models: NetlistModel[]
  /** Board-side ball node of each listed chip's rail ports, behind its vias. */
  railNodes: Record<SourcePortId, SpiceNodeName>
  lines: string[]
  /** Die rail voltages and power ball currents; the assembly gives them their columns. */
  probes: PowerDeliveryProbe[]
}

/** The regulator, plane capacitance and decoupling capacitors of one supply. */
function planeLines(plane: SupplyPlane): string[] {
  const { delivery, supplyNode, returnNode, planeNode } = plane
  const { regulator, decouplingCapacitors } = delivery
  const lines = [
    `R${planeNode}REG ${supplyNode} ${planeNode}REG ${regulator.resistanceOhm}`,
    `L${planeNode}REG ${planeNode}REG ${planeNode} ${regulator.inductanceH}`,
    `R${planeNode}C ${planeNode} ${planeNode}C ${delivery.plane.seriesResistanceOhm}`,
    `C${planeNode}C ${planeNode}C ${returnNode} ${delivery.plane.capacitanceF}`,
  ]
  for (const [i, group] of decouplingCapacitors.entries()) {
    const name = `${planeNode}CAP${i}`
    lines.push(
      `R${name} ${planeNode} ${name}R ${group.seriesResistanceOhm / group.count}`,
      `L${name} ${name}R ${name}L ${group.seriesInductanceH / group.count}`,
      `C${name} ${name}L ${returnNode} ${group.capacitanceF * group.count}`,
    )
  }
  return lines
}

/** Series resistance and inductance of all vias behind one rail pin, plus its plane spreading. */
function viaBranch({
  delivery,
  balls,
  spreadingInductanceH,
}: {
  delivery: ChipPowerDelivery
  balls: number
  spreadingInductanceH: number
}): { resistanceOhm: number; inductanceH: number } {
  const vias = delivery.via.count * balls
  return {
    resistanceOhm: delivery.via.resistanceOhm / vias,
    inductanceH: delivery.via.inductanceH / vias + spreadingInductanceH,
  }
}

/**
 * Vias from one power ball node to its plane. A zero-volt source senses the
 * current, positive from the plane into the chip, and a 1 V/A copy of it sits on
 * node PDNI<name> so a probe can record it.
 */
function powerViaLines({
  name,
  ballNode,
  planeNode,
  branch,
}: {
  name: string
  ballNode: SpiceNodeName
  planeNode: SpiceNodeName
  branch: { resistanceOhm: number; inductanceH: number }
}): string[] {
  return [
    `VPDN${name} ${planeNode} PDN${name}S 0`,
    `RPDN${name} PDN${name}S PDN${name}R ${branch.resistanceOhm}`,
    `LPDN${name} PDN${name}R ${ballNode} ${branch.inductanceH}`,
    `HPDN${name} PDNI${name} 0 VPDN${name} 1`,
  ]
}

/** Vias from one ground ball node to its board return node. */
function groundViaLines({
  name,
  ballNode,
  returnNode,
  branch,
}: {
  name: string
  ballNode: SpiceNodeName
  returnNode: SpiceNodeName
  branch: { resistanceOhm: number; inductanceH: number }
}): string[] {
  return [
    `RPDN${name} ${returnNode} PDN${name}R ${branch.resistanceOhm}`,
    `LPDN${name} PDN${name}R ${ballNode} ${branch.inductanceH}`,
  ]
}

/** Ball nodes and via lines of one chip's power and ground pins. */
function chipViaLines({
  chip,
  planes,
  nodeMap,
}: {
  chip: ChipRails
  planes: readonly SupplyPlane[]
  nodeMap: Readonly<Record<SourcePortId, SpiceNodeName>>
}): { railNodes: Record<SourcePortId, SpiceNodeName>; lines: string[] } {
  const { modelIndex: i, delivery } = chip
  const railNodes: Record<SourcePortId, SpiceNodeName> = {}
  const lines: string[] = []
  for (const [j, port] of chip.power.entries()) {
    railNodes[port] = `PDNBALL${i}P${j}`
    const plane = planes.find((p) => p.supplyNode === nodeMap[port])
    const branch = viaBranch({
      delivery,
      balls: delivery.balls.power,
      spreadingInductanceH: delivery.powerSpreadingInductanceH,
    })
    const planeNode = plane?.planeNode ?? nodeMap[port]
    const name = `${i}P${j}`
    lines.push(
      ...powerViaLines({ name, ballNode: railNodes[port], planeNode, branch }),
    )
  }
  for (const [j, port] of chip.ground.entries()) {
    railNodes[port] = `PDNBALL${i}G${j}`
    const branch = viaBranch({
      delivery,
      balls: delivery.balls.ground,
      spreadingInductanceH: delivery.groundSpreadingInductanceH ?? 0,
    })
    const name = `${i}G${j}`
    lines.push(
      ...groundViaLines({
        name,
        ballNode: railNodes[port],
        returnNode: nodeMap[port],
        branch,
      }),
    )
  }
  return { railNodes, lines }
}

/** Source lines `from` up to `to`, without the removed ones. */
function keptLines({
  lines,
  removed,
  from,
  to,
}: {
  lines: readonly string[]
  removed: ReadonlySet<number>
  from: number
  to: number
}): string[] {
  return lines.slice(from, to).filter((_, i) => !removed.has(from + i))
}

/**
 * Replace every capacitor across a die power and die ground pair (the assumed
 * die rail capacitor) with the chip's own on-die decoupling and its resistance.
 */
function withDieDecoupling({
  source,
  die,
}: {
  source: string
  die: ChipPowerDelivery["die"]
}): string {
  if (die === undefined) return source
  const netlist = parseSpiceNetlist(source)
  const pairs = dieRailPairs(netlist)
  const component = componentSubcircuit(netlist)
  const removed = new Set<number>()
  for (const element of component.elements) {
    if (element.letter !== "C") continue
    const [a, b] = element.nodes
    const across = pairs.some(
      ({ power, ground }) =>
        (sameSpiceName(a, power) && sameSpiceName(b, ground)) ||
        (sameSpiceName(a, ground) && sameSpiceName(b, power)),
    )
    if (!across) continue
    for (let line = element.firstLine; line <= element.lastLine; line++)
      removed.add(line)
  }
  const added = pairs.flatMap(({ power, ground }, k) => [
    `RPDNDIE${k} ${power} PDNDIE${k} ${die.resistanceOhm}`,
    `CPDNDIE${k} PDNDIE${k} ${ground} ${die.capacitanceF}`,
  ])
  const lines = source.split("\n")
  const end = component.endLine
  return [
    ...keptLines({ lines, removed, from: 0, to: end }),
    ...added,
    ...keptLines({ lines, removed, from: end, to: lines.length }),
  ].join("\n")
}

/** The model's terminals for each of its chip's rail ports, with that rail's ball count. */
function railBallCounts({
  model,
  chip,
}: {
  model: NetlistModel
  chip: ChipRails
}): { terminal: string; count: number }[] {
  const counts: { terminal: string; count: number }[] = []
  for (const [terminal, port] of Object.entries(model.spicePinMapping)) {
    if (chip.power.includes(port))
      counts.push({ terminal, count: chip.delivery.balls.power })
    if (chip.ground.includes(port))
      counts.push({ terminal, count: chip.delivery.balls.ground })
  }
  return counts
}

/** A listed chip's model with its parallel balls and on-die decoupling. */
function rewiredModel({
  model,
  chip,
}: {
  model: NetlistModel
  chip: ChipRails
}): NetlistModel {
  const balls = railBallCounts({ model, chip })
  const source = withDieDecoupling({
    source: withParallelRailBalls({ source: model.source, balls }),
    die: chip.delivery.die,
  })
  return { ...model, source }
}

/** The board node each subcircuit terminal of a model connects to. */
function instanceNodes({
  model,
  nodeMap,
}: {
  model: NetlistModel
  nodeMap: Readonly<Record<SourcePortId, SpiceNodeName>>
}): SpiceNodeName[] {
  const header = spiceSubcircuitHeader(model.source)
  if (header === null) return []
  return spiceWords(header[1]).map(
    (terminal) => nodeMap[model.spicePinMapping[terminal]],
  )
}

/**
 * Put a lumped board power-delivery network (PDN) behind the package rail balls
 * of each listed chip. Rail pins are found by IBIS reference role. Each power
 * ball reaches its supply's plane (fed through the regulator and shunted to
 * the supply's return by the plane and decoupling capacitors) through its
 * vias; each ground ball reaches its board return node through its vias.
 */
export function powerDeliveryDeck({
  network,
  netlist,
}: {
  network: PowerDeliveryNetwork
  netlist: ChannelNetlist
}): PowerDeliveryDeck {
  validatePowerDeliveryNetwork(network)
  const db = cju(cloneCircuitJson(netlist.circuitJson))
  const planes = supplyPlanes({ network, netlist, db })
  const chips = chipRails({ network, netlist, db })
  const lines = planes.flatMap((plane) => planeLines(plane))
  let railNodes: Record<SourcePortId, SpiceNodeName> = {}
  for (const chip of chips) {
    const vias = chipViaLines({ chip, planes, nodeMap: netlist.nodeMap })
    railNodes = { ...railNodes, ...vias.railNodes }
    lines.push(...vias.lines)
  }
  const models = netlist.models.map((model, i) => {
    const chip = chips.find((candidate) => candidate.modelIndex === i)
    if (chip === undefined) return model
    return rewiredModel({ model, chip })
  })
  const boardNodes = { ...netlist.nodeMap, ...railNodes }
  const probes = chips.flatMap((chip) =>
    chipProbes({
      chip,
      model: models[chip.modelIndex],
      instanceNodes: instanceNodes({
        model: models[chip.modelIndex],
        nodeMap: boardNodes,
      }),
    }),
  )
  return { models, railNodes, lines, probes }
}
