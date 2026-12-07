import { fail } from "./diagnostics"
import {
  parseSpiceNetlist,
  type SpiceElement,
  type SpiceNetlist,
  type SpiceSubcircuit,
  sameSpiceName,
} from "./spice-netlist"

/** Die buffer ports for the pullup reference; the converter writes PU_REF, or VDD for shared references. */
const PULLUP_PORTS = ["PU_REF", "VDD"]
/** Die buffer ports for the pulldown reference: PD_REF, or VSS for shared references. */
const PULLDOWN_PORTS = ["PD_REF", "VSS"]
/** SPICE ground. */
const GROUND_NODE = "0"
/**
 * Assumed on-die decoupling between each die power and die ground pair, about
 * what one I/O bank's own decoupling gives. IBIS 4.x declares no on-die rail
 * capacitance, and the C_comp of each pad already sits from the pad to its
 * pulldown reference, so it is not reused here. Without some capacitance a die
 * rail fed only through package inductance stops ngspice ("timestep too small").
 */
export const DIE_RAIL_CAPACITANCE_FARADS = 100e-12
/** The converter's warning about the ideal die bias sources that this module removes. */
const DIE_BIAS_WARNING =
  "Vendor package parasitics applied. Die voltage sources bias rail branches with DC resistance."
/** What sets the die rail voltage once those sources are gone. */
const PACKAGE_DIE_RAIL_WARNING =
  "Vendor package parasitics applied. Die power and ground reach the board rails only through their package power and ground branches, so the board supply sets each die rail voltage through its branch."
/** States the assumed die rail capacitance in the assembly evidence. */
const DIE_RAIL_CAPACITANCE_WARNING = `Assumed ${DIE_RAIL_CAPACITANCE_FARADS} F of on-die decoupling between each die power and die ground pair; IBIS 4.x declares none.`

/** Die power and die ground nodes shared by one or more die buffers. */
export interface DieRailPair {
  pullup: string
  pulldown: string
}

/** Converter output with die rails that follow their package branches. */
export interface PackageDieRails {
  source: string
  warnings: string[]
}

/** The subcircuit no other subcircuit instantiates: the converted component. */
export function componentSubcircuit(netlist: SpiceNetlist): SpiceSubcircuit {
  const used = netlist.subcircuits.flatMap((definition) =>
    definition.elements.map((element) => element.subcircuit.toLowerCase()),
  )
  const roots = netlist.subcircuits.filter(
    (definition) => !used.includes(definition.name.toLowerCase()),
  )
  if (roots.length === 1) return roots[0]
  fail(
    "converter_version",
    `expected one component subcircuit, found ${roots.length}`,
  )
}

/** The instance node on the first of `ports` that the instantiated subcircuit declares. */
function instanceNode({
  instance,
  definition,
  ports,
}: {
  instance: SpiceElement
  definition: SpiceSubcircuit
  ports: readonly string[]
}): string | undefined {
  const index = definition.ports.findIndex((port) =>
    ports.some((name) => sameSpiceName(name, port)),
  )
  if (index < 0) return undefined
  return instance.nodes[index]
}

/** The pullup and pulldown nodes of one die buffer instance, when it has both. */
function instanceRailPair({
  instance,
  netlist,
}: {
  instance: SpiceElement
  netlist: SpiceNetlist
}): DieRailPair | undefined {
  const definition = netlist.subcircuits.find((candidate) =>
    sameSpiceName(candidate.name, instance.subcircuit),
  )
  if (definition === undefined) return undefined
  const pullup = instanceNode({ instance, definition, ports: PULLUP_PORTS })
  const pulldown = instanceNode({ instance, definition, ports: PULLDOWN_PORTS })
  if (pullup === undefined || pulldown === undefined) return undefined
  if (sameSpiceName(pullup, pulldown)) return undefined
  return { pullup, pulldown }
}

/**
 * Group the component's die buffer instances by their pullup and pulldown nodes,
 * read through each buffer subcircuit's PU_REF/PD_REF (or VDD/VSS) ports.
 */
export function dieRailPairs(netlist: SpiceNetlist): DieRailPair[] {
  const pairs: DieRailPair[] = []
  for (const instance of componentSubcircuit(netlist).elements) {
    if (instance.letter !== "X") continue
    const pair = instanceRailPair({ instance, netlist })
    if (pair === undefined) continue
    const seen = pairs.some(
      (other) =>
        sameSpiceName(other.pullup, pair.pullup) &&
        sameSpiceName(other.pulldown, pair.pulldown),
    )
    if (!seen) pairs.push(pair)
  }
  return pairs
}

/** True when the element is a voltage source from a die rail node to SPICE ground. */
function isDieBiasSource({
  element,
  railNodes,
}: {
  element: SpiceElement
  railNodes: readonly string[]
}): boolean {
  if (element.letter !== "V") return false
  const [positive, negative] = element.nodes
  if (!sameSpiceName(negative, GROUND_NODE)) return false
  return railNodes.some((node) => sameSpiceName(node, positive))
}

/** Source lines of the converter's ideal die bias sources. */
function dieBiasLines(netlist: SpiceNetlist): Set<number> {
  const railNodes = dieRailPairs(netlist).flatMap(({ pullup, pulldown }) => [
    pullup,
    pulldown,
  ])
  const lines = new Set<number>()
  for (const element of componentSubcircuit(netlist).elements) {
    if (!isDieBiasSource({ element, railNodes })) continue
    for (let line = element.firstLine; line <= element.lastLine; line++)
      lines.add(line)
  }
  return lines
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
 * Route die power and ground through the vendor package instead of ideal rails.
 * Drop the converter's ideal die bias sources (voltage sources from a die rail
 * node to ground), so each die rail reaches its board rail only through its
 * power or ground ball's package R/L/C, and join each die power and ground pair
 * with the assumed `DIE_RAIL_CAPACITANCE_FARADS`. The buffers keep the
 * converter's C_comp from each pad to its pulldown reference.
 */
export function withPackageDieRails({
  source,
  warnings,
}: {
  source: string
  warnings: readonly string[]
}): PackageDieRails {
  const netlist = parseSpiceNetlist(source)
  const removed = dieBiasLines(netlist)
  const capacitors = dieRailPairs(netlist).map(
    ({ pullup, pulldown }, index) =>
      `CDIE${index} ${pullup} ${pulldown} ${DIE_RAIL_CAPACITANCE_FARADS}`,
  )
  const end = componentSubcircuit(netlist).endLine
  const lines = source.split("\n")
  const replaced = warnings.map((warning) => {
    if (warning === DIE_BIAS_WARNING) return PACKAGE_DIE_RAIL_WARNING
    return warning
  })
  if (capacitors.length > 0) replaced.push(DIE_RAIL_CAPACITANCE_WARNING)
  return {
    source: [
      ...keptLines({ lines, removed, from: 0, to: end }),
      ...capacitors,
      ...keptLines({ lines, removed, from: end, to: lines.length }),
    ].join("\n"),
    warnings: replaced,
  }
}
