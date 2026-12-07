import type { cju } from "@tscircuit/circuit-json-util"
import type { SourcePortId } from "../board"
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

/** The power and ground rail pins of one chip that a power-delivery network connects. */
export interface ChipRails {
  modelIndex: number
  name: string
  delivery: ChipPowerDelivery
  /** Mapped ports that are a pullup or power clamp reference, in terminal order. */
  power: SourcePortId[]
  /** Mapped ports that are a pulldown or ground clamp reference, in terminal order. */
  ground: SourcePortId[]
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

/** Mapped reference ports of `roles`, deduplicated, in the model's terminal order. */
function roleRailPorts({
  model,
  roles,
}: {
  model: NetlistModel
  roles: readonly ("pullup" | "powerClamp" | "pulldown" | "groundClamp")[]
}): SourcePortId[] {
  const referenced = new Set<SourcePortId>()
  for (const pin of model.metadata.pins) {
    for (const role of roles) referenced.add(pin.references[role])
  }
  const mapped = Object.values(model.spicePinMapping)
  return [...new Set(mapped)].filter((port) => referenced.has(port))
}

/**
 * The listed chips' rail pins, by IBIS reference role: pullup and power clamp
 * ports are power rails, pulldown and ground clamp ports are returns. External
 * threshold references stay untouched. Fails for a listed chip that no IBIS
 * model belongs to.
 */
export function chipRails({
  network,
  netlist,
  db,
}: {
  network: PowerDeliveryNetwork
  netlist: ChannelNetlist
  db: BoardRecords
}): ChipRails[] {
  const rails: ChipRails[] = []
  for (const [modelIndex, model] of netlist.models.entries()) {
    const name = modelChipName({ db, model })
    if (name === undefined) continue
    const delivery = network.chips[name]
    if (delivery === undefined) continue
    rails.push({
      modelIndex,
      name,
      delivery,
      power: roleRailPorts({ model, roles: POWER_ROLES }),
      ground: roleRailPorts({ model, roles: GROUND_ROLES }),
    })
  }
  for (const name of Object.keys(network.chips)) {
    if (rails.some((chip) => chip.name === name)) continue
    fail(
      "electrical_input",
      `powerDelivery.chips.${name}: no IBIS model belongs to this chip`,
    )
  }
  return rails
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
