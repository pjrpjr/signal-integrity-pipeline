import { cju } from "@tscircuit/circuit-json-util"
import { cloneCircuitJson, type SourcePortId } from "../board"
import {
  componentSubcircuit,
  DIE_RAIL_CAPACITANCE_WARNING,
  dieRailPairs,
  parseSpiceNetlist,
  type RailBallCount,
  type SpiceNetlist,
  type SpiceSubcircuit,
  withDieRailElements,
  withParallelRailBalls,
} from "../buffers"
import type { ChannelNetlist } from "./channel-netlist"
import { chipProbes, type PowerDeliveryProbe } from "./power-delivery-probes"
import {
  chipSettings,
  type NetlistModel,
  type RailBinding,
  type RailSettings,
  railBindings,
  type SupplyPlane,
  supplyPlanes,
} from "./power-delivery-rails"
import type {
  ChipPowerDelivery,
  PowerDeliveryNetwork,
} from "./power-delivery-types"
import type { SpiceNodeName } from "./types"

/** Resolved supply and chip settings and the circuit each rail port reaches. */
export interface PowerDeliveryEvidence {
  supplies: SupplyPlane[]
  chips: RailSettings[]
  bindings: ResolvedRailBinding[]
}

/** The PDN's socket bindings, model edits, probes and board SPICE lines. */
export interface PowerDeliveryDeck {
  models: NetlistModel[]
  /** Port overrides are isolated to their corresponding IBIS instance. */
  railNodes: Record<number, Record<SourcePortId, SpiceNodeName>>
  components: Record<number, Pick<SpiceSubcircuit, "name" | "ports">>
  lines: string[]
  probes: PowerDeliveryProbe[]
  evidence: PowerDeliveryEvidence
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

/** The aggregate resistance and inductance of one rail port's vias and plane spreading. */
interface ViaBranch {
  resistanceOhm: number
  inductanceH: number
}

/** A rail binding and the equivalent via branch stamped for it. */
interface ResolvedRailBinding extends RailBinding {
  via: ViaBranch
}

/** Combine all identical vias in parallel, with spreading inductance in series. */
function viaBranch({
  delivery,
  rail,
}: {
  delivery: ChipPowerDelivery
  rail: RailBinding
}): ViaBranch {
  const vias = delivery.via.count * rail.ballCount
  const spreading = delivery[`${rail.role}SpreadingInductanceH`] ?? 0
  return {
    resistanceOhm: delivery.via.resistanceOhm / vias,
    inductanceH: delivery.via.inductanceH / vias + spreading,
  }
}

/** One via branch, with a series current sensor on the power path. */
function railLines({
  rail,
  branch,
}: {
  rail: RailBinding
  branch: ViaBranch
}): string[] {
  const name = rail.ballNode.slice("PDNBALL".length)
  const lines: string[] = []
  let feed = rail.feedNode
  if (rail.currentNode !== undefined) {
    feed = `PDN${name}S`
    lines.push(
      `VPDN${name} ${rail.feedNode} ${feed} 0`,
      `HPDN${name} ${rail.currentNode} 0 VPDN${name} 1`,
    )
  }
  lines.push(
    `RPDN${name} ${feed} PDN${name}R ${branch.resistanceOhm}`,
    `LPDN${name} PDN${name}R ${rail.ballNode} ${branch.inductanceH}`,
  )
  return lines
}

/** Replace only the assumed capacitors recorded when the IBIS model was compiled. */
function withDieDecoupling({
  model,
  parsed,
  die,
}: {
  model: NetlistModel
  parsed: SpiceNetlist
  die: NonNullable<ChipPowerDelivery["die"]>
}): NetlistModel {
  const pairs = dieRailPairs(parsed).filter(
    ({ power, ground }) => power.toLowerCase() !== ground.toLowerCase(),
  )
  const names = new Set(model.dieRailCapacitorNames)
  const component = componentSubcircuit(parsed)
  const removed = component.elements.filter(
    ({ name, letter }) => letter === "C" && names.has(name),
  )
  const added = pairs.flatMap(({ power, ground }, k) => [
    `RPDNDIE${k} ${power} PDNDIE${k} ${die.resistanceOhm}`,
    `CPDNDIE${k} PDNDIE${k} ${ground} ${die.capacitanceF}`,
  ])
  return {
    ...model,
    source: withDieRailElements({
      source: model.source,
      component,
      removed,
      added,
    }),
    warnings: model.warnings.filter(
      (warning) => warning !== DIE_RAIL_CAPACITANCE_WARNING,
    ),
    dieRailCapacitorNames: [],
  }
}

/** Resolve and stamp the requested board power-delivery network. */
export function powerDeliveryDeck({
  network,
  netlist,
}: {
  network: PowerDeliveryNetwork
  netlist: ChannelNetlist
}): PowerDeliveryDeck {
  const db = cju(cloneCircuitJson(netlist.circuitJson))
  const supplies = supplyPlanes({ network, netlist, db })
  const chips = chipSettings({ network, netlist, db })
  const lines = supplies.flatMap(planeLines)
  const models = [...netlist.models]
  const railNodes: PowerDeliveryDeck["railNodes"] = {}
  const components: PowerDeliveryDeck["components"] = {}
  const probes: PowerDeliveryProbe[] = []
  const bindings: ResolvedRailBinding[] = []
  for (const settings of chips) {
    const { modelIndex, delivery } = settings
    const model = models[modelIndex]
    const parsed = parseSpiceNetlist(model.source)
    const { name, ports } = componentSubcircuit(parsed)
    components[modelIndex] = { name, ports }
    const rails = railBindings({
      settings,
      model,
      parsed,
      netlist,
      planes: supplies,
    })
    railNodes[modelIndex] = Object.fromEntries(
      rails.map(({ port, ballNode }) => [port, ballNode]),
    )
    for (const rail of rails) {
      const via = viaBranch({ delivery, rail })
      bindings.push({ ...rail, via })
      lines.push(...railLines({ rail, branch: via }))
    }
    probes.push(
      ...chipProbes({ settings, bindings: rails, pairs: dieRailPairs(parsed) }),
    )
    let rewired = model
    if (delivery.die !== undefined)
      rewired = withDieDecoupling({ model, parsed, die: delivery.die })
    const balls: RailBallCount[] = rails
      .filter(({ ballCount }) => ballCount > 1)
      .map(({ terminal, ballCount }) => ({ terminal, count: ballCount }))
    if (balls.length > 0)
      rewired = {
        ...rewired,
        source: withParallelRailBalls({ source: rewired.source, balls }),
      }
    models[modelIndex] = rewired
  }
  return {
    models,
    railNodes,
    components,
    lines,
    probes,
    evidence: { supplies, chips, bindings },
  }
}
