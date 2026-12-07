import type { SourcePortId } from "../board"
import {
  dieRailPairs,
  packageRailBranch,
  parseSpiceNetlist,
  type SpiceNetlist,
  sameSpiceName,
} from "../buffers"
import { fail } from "./diagnostics"
import type { ChipRails, NetlistModel } from "./power-delivery-rails"
import { spiceSubcircuitHeader, spiceWords } from "./spice-header"
import type { SpiceNodeName, VoltageProbePlan } from "./types"

/** A probe before the assembly gives it its column in the capture. */
export type PowerDeliveryProbe = Omit<VoltageProbePlan, "column">

/** The rail port among `ports` whose package branch ends on `dieNode`. */
function dieRailPort({
  netlist,
  model,
  ports,
  dieNode,
}: {
  netlist: SpiceNetlist
  model: NetlistModel
  ports: readonly SourcePortId[]
  dieNode: string
}): SourcePortId {
  for (const [terminal, port] of Object.entries(model.spicePinMapping)) {
    if (!ports.includes(port)) continue
    const branch = packageRailBranch({ netlist, terminal })
    if (branch.dieNode === undefined) continue
    if (sameSpiceName(branch.dieNode, dieNode)) return port
  }
  fail(
    "ibis_mapping",
    `${model.name}: no mapped rail pin reaches die node ${dieNode}`,
  )
}

/** The deck node of a die rail: the instance's board node when it is a terminal, else its internal node. */
function dieNodeName({
  model,
  modelIndex,
  instanceNodes,
  dieNode,
}: {
  model: NetlistModel
  modelIndex: number
  instanceNodes: readonly SpiceNodeName[]
  dieNode: string
}): SpiceNodeName {
  const header = spiceSubcircuitHeader(model.source)
  const terminals = spiceWords(header?.[1] ?? "")
  const index = terminals.findIndex((terminal) =>
    sameSpiceName(terminal, dieNode),
  )
  if (index >= 0) return instanceNodes[index]
  return `xibis${modelIndex}.${dieNode.toLowerCase()}`
}

/**
 * Probes for one listed chip: the voltage of every die power and die ground
 * node, labelled with the rail port whose branch reaches it, and the current
 * of every power ball (positive from the plane into the chip), recorded as 1 V
 * per ampere. Their `quantity` keeps them out of the signal waveform views.
 */
export function chipProbes({
  chip,
  model,
  instanceNodes,
}: {
  chip: ChipRails
  model: NetlistModel
  instanceNodes: readonly SpiceNodeName[]
}): PowerDeliveryProbe[] {
  const i = chip.modelIndex
  const netlist = parseSpiceNetlist(model.source)
  const probes: PowerDeliveryProbe[] = []
  for (const [k, pair] of dieRailPairs(netlist).entries()) {
    const rails = [
      { role: "power", dieNode: pair.power, ports: chip.power },
      { role: "ground", dieNode: pair.ground, ports: chip.ground },
    ]
    for (const { role, dieNode, ports } of rails) {
      probes.push({
        simulationVoltageProbeId: `pdn_die_${role}_${i}_${k}`,
        name: `PDN_DIE_${role.toUpperCase()}_${i}_${k}`,
        signalSourceId: dieRailPort({ netlist, model, ports, dieNode }),
        signalNode: dieNodeName({
          model,
          modelIndex: i,
          instanceNodes,
          dieNode,
        }),
        referenceSourceId: null,
        referenceNode: "0",
        quantity: "rail_voltage",
      })
    }
  }
  for (const [j, port] of chip.power.entries()) {
    probes.push({
      simulationVoltageProbeId: `pdn_power_current_${i}_${j}`,
      name: `PDN_POWER_CURRENT_${i}_${j}`,
      signalSourceId: port,
      signalNode: `PDNI${i}P${j}`,
      referenceSourceId: null,
      referenceNode: "0",
      quantity: "rail_current",
    })
  }
  return probes
}
