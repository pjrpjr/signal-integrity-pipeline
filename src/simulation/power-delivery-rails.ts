import type { cju } from "@tscircuit/circuit-json-util"
import type { SourcePortId } from "../board"
import {
  type BufferPackageOptions,
  type ModelRunDefinition,
  packageRails,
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
type NetlistModel = ChannelNetlist["models"][number]

/** Electrical nodes and ideal supplies available when compiling or wiring a model. */
export type RailBoard = Pick<ChannelNetlist, "nodeMap" | "supplyBindings">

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
  physicalPins: string[]
  packageBoardNode: string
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
  model: Pick<NetlistModel, "spicePinMapping">
}): string | undefined {
  for (const port of Object.values(model.spicePinMapping)) {
    const record = db.source_port.get(port)
    if (record?.source_component_id === undefined) continue
    const component = db.source_component.get(record.source_component_id)
    if (component?.name !== undefined) return component.name
  }
  return undefined
}

/** Find the board power settings for a compiled component, when its chip is listed. */
function chipSetting({
  db,
  network,
  model,
  modelIndex,
}: {
  db: BoardRecords
  network: PowerDeliveryNetwork
  model: Pick<NetlistModel, "spicePinMapping">
  modelIndex: number
}): RailSettings | undefined {
  const name = modelChipName({ db, model })
  if (name === undefined || !Object.hasOwn(network.chips, name)) return
  const delivery = network.chips[name]
  return {
    modelIndex,
    name,
    delivery: {
      ...delivery,
      groundSpreadingInductanceH: delivery.groundSpreadingInductanceH ?? 0,
    },
  }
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
    const chip = chipSetting({ db, network, model, modelIndex })
    if (chip !== undefined) settings.push(chip)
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

/** Give physical rail pins on the same board node one converter port. */
export function withSharedBoardRailPorts({
  input,
  nodeMap,
}: {
  input: ModelRunDefinition
  nodeMap: RailBoard["nodeMap"]
}): ModelRunDefinition {
  const { definition, run } = input
  const { pinMap, references } = definition
  if (references === undefined) return input
  const railPorts = new Set(
    Object.values(references).flatMap((pins) => Object.values(pins)),
  )
  const portsByNode = new Map<SpiceNodeName, SourcePortId>()
  const aliases = new Map<SourcePortId, SourcePortId>()
  for (const port of Object.values(pinMap)) {
    if (!railPorts.has(port) || Object.hasOwn(run.pinStates, port)) continue
    const node = nodeMap[port]
    if (node === undefined) continue
    const canonical = portsByNode.get(node)
    if (canonical === undefined) portsByNode.set(node, port)
    else if (canonical !== port) aliases.set(port, canonical)
  }
  if (aliases.size === 0) return input
  return {
    ...input,
    definition: {
      ...definition,
      pinMap: Object.fromEntries(
        Object.entries(pinMap).map(([pin, port]) => [
          pin,
          aliases.get(port) ?? port,
        ]),
      ),
      references: Object.fromEntries(
        Object.entries(references).map(([pin, roles]) => [
          pin,
          Object.fromEntries(
            Object.entries(roles).map(([role, port]) => [
              role,
              aliases.get(port) ?? port,
            ]),
          ),
        ]),
      ),
    },
  }
}

/** Bind each converter rail port once, using its board node to resolve overlapping IBIS roles. */
export function railBindings({
  settings,
  model,
  netlist,
  planes,
}: {
  settings: RailSettings
  model: Pick<NetlistModel, "metadata">
  netlist: RailBoard
  planes: readonly SupplyPlane[]
}): RailBinding[] {
  const { railPins } = packageRails(model.metadata)
  const { mappedPins } = model.metadata.packageData
  const bindings: RailBinding[] = []
  let powerIndex = 0
  let groundIndex = 0
  const { modelIndex, delivery } = settings
  for (const {
    port,
    subcircuitPort,
    roles,
    boardNode: packageBoardNode,
    dieNode,
  } of railPins) {
    const power = POWER_ROLES.some((role) => roles.includes(role))
    const ground = GROUND_ROLES.some((role) => roles.includes(role))
    if (!power && !ground) continue
    const physicalPins = mappedPins
      .filter((pin) => pin.port === port && pin.role === "reference")
      .map(({ physicalPin }) => physicalPin)
    const boardNode = netlist.nodeMap[port]
    const plane = planes.find((candidate) => candidate.supplyNode === boardNode)
    const source = netlist.supplyBindings.find(
      (candidate) => candidate.positiveNode === boardNode,
    )
    const isReturn =
      boardNode === "0" ||
      netlist.supplyBindings.some(
        (candidate) => candidate.negativeNode === boardNode,
      )
    let role: RailBinding["role"] = "ground"
    let index = groundIndex
    let name = `${modelIndex}G${index}`
    let feedNode = boardNode
    let currentNode: string | undefined
    let returnNode: string | undefined
    if (plane !== undefined || (power && (source !== undefined || !isReturn))) {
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
      terminal: subcircuitPort,
      physicalPins,
      packageBoardNode,
      dieNode,
      boardNode,
      feedNode,
      returnNode,
      ballNode: `PDNBALL${name}`,
      currentNode,
      role,
      ballCount: delivery.balls[role] * Math.max(1, physicalPins.length),
    })
  }
  return bindings
}

/** Pass ball counts for connected physical pins and choose any explicit die decoupling. */
export function bufferPackageOptions({
  model,
  modelIndex,
  network,
  netlist,
  planes,
  db,
}: {
  model: Pick<NetlistModel, "metadata" | "spicePinMapping">
  modelIndex: number
  network: PowerDeliveryNetwork
  netlist: RailBoard
  planes: readonly SupplyPlane[]
  db: BoardRecords
}): BufferPackageOptions | undefined {
  const settings = chipSetting({ db, network, model, modelIndex })
  if (settings === undefined) return
  const rails = railBindings({ settings, model, netlist, planes })
  const balls = rails.flatMap(({ physicalPins, role }) => {
    const ballCount = settings.delivery.balls[role]
    if (ballCount === 1) return []
    return physicalPins.map((pin) => [pin, ballCount] as const)
  })
  const options: BufferPackageOptions = { die: settings.delivery.die }
  if (balls.length > 0) options.ballCounts = Object.fromEntries(balls)
  return options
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
  netlist: RailBoard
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
