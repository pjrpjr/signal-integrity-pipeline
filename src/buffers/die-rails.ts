import { fail } from "./diagnostics"
import {
  parseSpiceNetlist,
  type SpiceElement,
  type SpiceNetlist,
  type SpiceSubcircuit,
  sameSpiceName,
} from "./spice-netlist"

/**
 * Die buffer ports of each power and ground reference pair: pullup and pulldown,
 * then power clamp and ground clamp. The converter writes PU_REF, PD_REF, PC_REF
 * and GC_REF, or VDD and VSS when a buffer shares one pair for all four.
 */
const RAIL_PORT_PAIRS = [
  { power: ["PU_REF", "VDD"], ground: ["PD_REF", "VSS"] },
  { power: ["PC_REF", "VDD"], ground: ["GC_REF", "VSS"] },
] as const
/** SPICE ground. */
const GROUND_NODE = "0"
/**
 * Numerical stabilization value for inductive die rails. IBIS 4.x supplies
 * no measured die-rail capacitance. Pad C_comp is already stamped separately.
 */
export const DIE_RAIL_CAPACITANCE_FARADS = 100e-12
/** The converter's warning about ideal die bias sources. */
const DIE_BIAS_WARNING =
  "Vendor package parasitics applied. Die voltage sources bias rail branches with DC resistance."
/** The assembly warning when package biases are removed. */
const PACKAGE_DIE_RAIL_WARNING =
  "Removed ideal die bias sources from pullup, pulldown and clamp rails; those die rails follow their board connections through the package."
/** States the assumed die rail capacitance in the assembly evidence. */
export const DIE_RAIL_CAPACITANCE_WARNING = `Assumed ${DIE_RAIL_CAPACITANCE_FARADS} F of on-die decoupling across inductive package rail pairs; IBIS 4.x declares none.`

/** Die power and die ground nodes of a pullup/pulldown or clamp pair, shared by one or more die buffers. */
export interface DieRailPair {
  power: string
  ground: string
}

/** Converter output with die rails that follow their package branches. */
export interface PackageDieRails {
  source: string
  warnings: string[]
  /** Names of stabilization capacitors stamped by this transform. */
  dieRailCapacitorNames: string[]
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

/** The power and ground nodes of each reference pair of one die buffer instance. */
function instanceRailPairs({
  instance,
  netlist,
}: {
  instance: SpiceElement
  netlist: SpiceNetlist
}): DieRailPair[] {
  const definition = netlist.subcircuits.find((candidate) =>
    sameSpiceName(candidate.name, instance.subcircuit),
  )
  if (definition === undefined) return []
  const pairs: DieRailPair[] = []
  for (const ports of RAIL_PORT_PAIRS) {
    const power = instanceNode({ instance, definition, ports: ports.power })
    const ground = instanceNode({ instance, definition, ports: ports.ground })
    if (power === undefined || ground === undefined) continue
    pairs.push({ power, ground })
  }
  return pairs
}

/**
 * Group the component's die buffer instances by their die power and ground
 * nodes, read through each buffer subcircuit's reference ports: PU_REF/PD_REF
 * and PC_REF/GC_REF, or VDD/VSS. Capacitance plays no part.
 */
function bufferRailPairs(netlist: SpiceNetlist): DieRailPair[] {
  const pairs: DieRailPair[] = []
  for (const instance of componentSubcircuit(netlist).elements) {
    if (instance.letter !== "X") continue
    for (const pair of instanceRailPairs({ instance, netlist })) {
      const seen = pairs.some(
        (other) =>
          sameSpiceName(other.power, pair.power) &&
          sameSpiceName(other.ground, pair.ground),
      )
      if (!seen) pairs.push(pair)
    }
  }
  return pairs
}

/** Distinct power-to-return pairs. A shared clamp node still has a rail identity. */
export function dieRailPairs(netlist: SpiceNetlist): DieRailPair[] {
  return bufferRailPairs(netlist).filter(
    ({ power, ground }) => !sameSpiceName(power, ground),
  )
}

/** Die-side nodes of the converter's series package inductors. */
function inductiveDieNodes(component: SpiceSubcircuit): Set<string> {
  const terminals = new Set(component.ports.map((port) => port.toLowerCase()))
  const nodes = new Set<string>()
  for (const element of component.elements) {
    if (!element.name.toUpperCase().startsWith("LPKG")) continue
    if (!(element.value !== undefined && element.value > 0)) continue
    const node = element.nodes[1].toLowerCase()
    if (!terminals.has(node)) nodes.add(node)
  }
  // Resistive branches may end in a zero-volt package sensor, followed by
  // the die node. Inductor-only branches already end directly at the die.
  for (const element of component.elements) {
    if (element.letter !== "V") continue
    if (!element.name.toUpperCase().startsWith("VPKG")) continue
    if (nodes.has(element.nodes[0].toLowerCase()))
      nodes.add(element.nodes[1].toLowerCase())
  }
  return nodes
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
  if (!element.name.toUpperCase().startsWith("VDIE")) return false
  const [positive, negative] = element.nodes
  if (!sameSpiceName(negative, GROUND_NODE)) return false
  return railNodes.some((node) => sameSpiceName(node, positive))
}

/** Source lines of the converter's ideal die bias sources. */
function dieBiasElements(netlist: SpiceNetlist): SpiceElement[] {
  const railNodes = bufferRailPairs(netlist).flatMap(({ power, ground }) => [
    power,
    ground,
  ])
  return componentSubcircuit(netlist).elements.filter((element) =>
    isDieBiasSource({ element, railNodes }),
  )
}

/** Edit only the selected component elements, preserving the other source lines. */
export function withDieRailElements({
  source,
  component,
  removed,
  added,
}: {
  source: string
  component: SpiceSubcircuit
  removed: readonly SpiceElement[]
  added: readonly string[]
}): string {
  const omitted = new Set<number>()
  for (const element of removed) {
    for (let line = element.firstLine; line <= element.lastLine; line++)
      omitted.add(line)
  }
  return source
    .split("\n")
    .flatMap((line, index) => {
      if (omitted.has(index)) return []
      if (index === component.endLine) return [...added, line]
      return [line]
    })
    .join("\n")
}

/**
 * Remove converter bias sources from each pullup, pulldown and clamp rail.
 * Add the assumed decoupling only across pairs fed by package inductance.
 */
export function withPackageDieRails({
  source,
  warnings,
}: {
  source: string
  warnings: readonly string[]
}): PackageDieRails {
  const netlist = parseSpiceNetlist(source)
  const component = componentSubcircuit(netlist)
  const removed = dieBiasElements(netlist)
  const inductive = inductiveDieNodes(component)
  const pairs = dieRailPairs(netlist).filter(
    ({ power, ground }) =>
      inductive.has(power.toLowerCase()) || inductive.has(ground.toLowerCase()),
  )
  const dieRailCapacitorNames = pairs.map((_, index) => `CDIE${index}`)
  const added = pairs.map(
    ({ power, ground }, index) =>
      `${dieRailCapacitorNames[index]} ${power} ${ground} ${DIE_RAIL_CAPACITANCE_FARADS}`,
  )
  const replaced = warnings.filter((warning) => warning !== DIE_BIAS_WARNING)
  if (removed.length > 0) replaced.push(PACKAGE_DIE_RAIL_WARNING)
  if (added.length > 0) replaced.push(DIE_RAIL_CAPACITANCE_WARNING)
  return {
    source: withDieRailElements({ source, component, removed, added }),
    warnings: replaced,
    dieRailCapacitorNames,
  }
}
