import type { cju } from "@tscircuit/circuit-json-util"
import type { SourcePortId } from "../board"
import {
  componentSubcircuit,
  packageRailBranch,
  type SpiceNetlist,
} from "../buffers"
import type { ChannelNetlist } from "./channel-netlist"
import { fail } from "./diagnostics"
import type {
  ChipPowerDelivery,
  PowerDeliveryNetwork,
  SupplyPowerDelivery,
} from "./power-delivery-types"
import type { SpiceNodeName } from "./types"

/** Circuit JSON lookups over the channel's board. */
export type BoardRecords = ReturnType<typeof cju>

/** Compiled buffers as the channel netlist publishes them. */
export type NetlistModel = ChannelNetlist["models"][number]

/** IBIS reference roles whose ports are power rails; the others in `GROUND_ROLES` are returns. */
const POWER_ROLES = ["pullup", "powerClamp"] as const
const GROUND_ROLES = ["pulldown", "groundClamp"] as const

/** Caller settings for one listed model and its chip. */
export interface RailSettings {
  modelIndex: number
  name: string
  delivery: ChipPowerDelivery
}

/** One connected rail terminal and the resolved board, package and via nodes. */
export interface RailBinding {
  modelIndex: number
  index: number
  port: SourcePortId
  terminal: string
  dieNode: string
  boardNode: SpiceNodeName
  feedNode: SpiceNodeName
  returnNode?: SpiceNodeName
  ballNode: SpiceNodeName
  currentNode?: SpiceNodeName
  role: "power" | "ground"
  ballCount: number
}

/** The board network of one listed supply and the nodes it sits between. */
export interface SupplyPlane {
  name: string
  delivery: SupplyPowerDelivery
  /** Node the ideal supply drives: the regulator's setpoint. */
  supplyNode: SpiceNodeName
  /** The supply's negative node, where every plane and decoupling capacitor returns. */
  returnNode: SpiceNodeName
  /** The plane node behind the regulator. */
  planeNode: SpiceNodeName
}

/** The board component that owns a model's mapped pins. */
function modelChipName({
  db,
  model,
}: {
  db: BoardRecords
  model: NetlistModel
}): string | undefined {
  for (const port of Object.values(model.spicePinMapping)) {
    const record = db.source_port.get(port)
    if (record?.source_component_id === undefined) continue
    const component = db.source_component.get(record.source_component_id)
    if (component?.name !== undefined) return component.name
  }
  return undefined
}

/** Find each listed chip and its IBIS models. */
export function chipSettings({
  network,
  netlist,
  db,
}: {
  network: PowerDeliveryNetwork
  netlist: ChannelNetlist
  db: BoardRecords
}): RailSettings[] {
  const settings: RailSettings[] = []
  for (const [modelIndex, model] of netlist.models.entries()) {
    const name = modelChipName({ db, model })
    if (name === undefined || !Object.hasOwn(network.chips, name)) continue
    const delivery = network.chips[name]
    settings.push({
      modelIndex,
      name,
      delivery: {
        ...delivery,
        groundSpreadingInductanceH: delivery.groundSpreadingInductanceH ?? 0,
      },
    })
  }
  for (const name of Object.keys(network.chips)) {
    if (settings.some((chip) => chip.name === name)) continue
    fail(
      "electrical_input",
      `powerDelivery.chips.${name}: no IBIS model belongs to this chip`,
    )
  }
  return settings
}

/** Bind each connected physical rail port once, using its board node to resolve overlapping IBIS roles. */
export function railBindings({
  settings,
  model,
  parsed,
  netlist,
  planes,
}: {
  settings: RailSettings
  model: NetlistModel
  parsed: SpiceNetlist
  netlist: ChannelNetlist
  planes: readonly SupplyPlane[]
}): RailBinding[] {
  const power = new Set<SourcePortId>()
  const ground = new Set<SourcePortId>()
  for (const { references } of model.metadata.pins) {
    for (const role of POWER_ROLES) power.add(references[role])
    for (const role of GROUND_ROLES) ground.add(references[role])
  }
  const seen = new Set<SourcePortId>()
  const bindings: RailBinding[] = []
  let powerIndex = 0
  let groundIndex = 0
  const { modelIndex, delivery } = settings
  for (const terminal of componentSubcircuit(parsed).ports) {
    const port = model.spicePinMapping[terminal]
    if (seen.has(port) || (!power.has(port) && !ground.has(port))) continue
    const { dieNode } = packageRailBranch({ netlist: parsed, terminal })
    if (dieNode === undefined) continue
    const boardNode = netlist.nodeMap[port]
    const plane = planes.find((candidate) => candidate.supplyNode === boardNode)
    const source = netlist.supplyBindings.find(
      (candidate) => candidate.positiveNode === boardNode,
    )
    const isReturn =
      boardNode === "0" ||
      planes.some((candidate) => candidate.returnNode === boardNode)
    let role: RailBinding["role"] = "ground"
    let index = groundIndex
    let name = `${modelIndex}G${index}`
    let feedNode = boardNode
    let currentNode: string | undefined
    let returnNode: string | undefined
    if (
      plane !== undefined ||
      (power.has(port) && (source !== undefined || !isReturn))
    ) {
      role = "power"
      index = powerIndex++
      name = `${modelIndex}P${index}`
      feedNode = plane?.planeNode ?? boardNode
      returnNode = plane?.returnNode ?? source?.negativeNode
      currentNode = `PDNI${name}`
    } else {
      groundIndex++
    }
    bindings.push({
      modelIndex,
      index,
      port,
      terminal,
      dieNode,
      boardNode,
      feedNode,
      returnNode,
      ballNode: `PDNBALL${name}`,
      currentNode,
      role,
      ballCount: delivery.balls[role],
    })
    seen.add(port)
  }
  return bindings
}

/**
 * Bind each listed supply to the board: its net's node and the ideal supply or
 * voltage source that drives it. The source's negative node is the supply's
 * return, so a VDDQ supply referenced to a separate VSSQ net returns there.
 */
export function supplyPlanes({
  network,
  netlist,
  db,
}: {
  network: PowerDeliveryNetwork
  netlist: ChannelNetlist
  db: BoardRecords
}): SupplyPlane[] {
  const nodeMap: Readonly<Record<string, SpiceNodeName>> = netlist.nodeMap
  return Object.entries(network.supplies).map(([name, delivery], index) => {
    const net = db.source_net.list().find((record) => record.name === name)
    const supplyNode = nodeMap[net?.source_net_id ?? ""]
    if (supplyNode === undefined)
      fail(
        "electrical_input",
        `powerDelivery.supplies.${name}: no board net with this name reaches the channel`,
      )
    const binding = netlist.supplyBindings.find(
      (source) => source.positiveNode === supplyNode,
    )
    if (binding === undefined)
      fail(
        "electrical_input",
        `powerDelivery.supplies.${name}: no declared supply or voltage source drives this net`,
      )
    return {
      name,
      delivery,
      supplyNode,
      returnNode: binding.negativeNode,
      planeNode: `PDNPLANE${index}`,
    }
  })
}
