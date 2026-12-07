import { fail } from "./diagnostics"
import { componentSubcircuit, dieRailPairs } from "./die-rails"
import {
  parseSpiceNetlist,
  type SpiceElement,
  type SpiceNetlist,
  spiceElementWords,
} from "./spice-netlist"

/** Elements whose first two nodes carry a series current: R, L, V and the voltage outputs of E and H. */
const SERIES_LETTERS = "RLVEH"
/** Controlled sources whose output is a voltage, so a copy without their control becomes a short. */
const VOLTAGE_OUTPUT_LETTERS = "EH"
/** SPICE ground. */
const GROUND_NODE = "0"
/** Behavioural sources write their output as `V=...` (a voltage) or `I=...` (a current). */
const VOLTAGE_KEYWORD = "v"

/** One package rail branch: everything between a rail pin's board terminal and its die rail. */
export interface PackageRailBranch {
  /** The component subcircuit port of the rail pin. */
  terminal: string
  /**
   * The die rail node the branch ends on. It is the terminal itself when the pin
   * has no package branch, and undefined for a merged pin whose group's branch
   * starts at another terminal.
   */
  dieNode: string | undefined
  /** Nodes strictly between the terminal and the die rail. */
  internalNodes: string[]
  /** Series elements of the branch and the elements that shunt its terminal or internal nodes. */
  elements: SpiceElement[]
}

/** One rail pin and the number of identical balls it stands for. */
export interface RailBallCount {
  terminal: string
  count: number
}

/** Lower-case SPICE node name, for case-insensitive sets. */
function nodeKey(node: string): string {
  return node.toLowerCase()
}

/** Ground, the component ports and every node of a die buffer instance: a branch walk stops at them. */
function stopNodes(netlist: SpiceNetlist): Set<string> {
  const component = componentSubcircuit(netlist)
  const nodes = new Set([GROUND_NODE, ...component.ports.map(nodeKey)])
  for (const element of component.elements) {
    if (element.letter !== "X") continue
    for (const node of element.nodes) nodes.add(nodeKey(node))
  }
  return nodes
}

/** Every die power and die ground node of the component. */
function dieRailNodes(netlist: SpiceNetlist): Set<string> {
  return new Set(
    dieRailPairs(netlist).flatMap(({ power, ground }) => [
      nodeKey(power),
      nodeKey(ground),
    ]),
  )
}

/** The two nodes a series element joins, or none for other elements. */
function seriesNodes(element: SpiceElement): string[] {
  if (!SERIES_LETTERS.includes(element.letter)) return []
  return element.nodes.slice(0, 2)
}

/** Nodes reached from `terminal` through series elements, stopping at `stops`, and the stops reached. */
function walkedNodes({
  elements,
  terminal,
  stops,
}: {
  elements: readonly SpiceElement[]
  terminal: string
  stops: ReadonlySet<string>
}): { internal: string[]; reached: string[] } {
  const internal: string[] = []
  const reached: string[] = []
  const seen = new Set([nodeKey(terminal)])
  const queue = [terminal]
  for (let index = 0; index < queue.length; index++) {
    const node = nodeKey(queue[index])
    for (const element of elements) {
      const [a, b] = seriesNodes(element)
      if (a === undefined) continue
      let next = b
      if (nodeKey(b) === node) next = a
      else if (nodeKey(a) !== node) continue
      if (seen.has(nodeKey(next))) continue
      seen.add(nodeKey(next))
      if (stops.has(nodeKey(next))) {
        reached.push(next)
        continue
      }
      internal.push(next)
      queue.push(next)
    }
  }
  return { internal, reached }
}

/**
 * Find the package branch of one rail pin structurally: walk from its terminal
 * through series elements (R, L, V, E and H outputs) until the walk meets a die
 * rail, ground or another port. Works for any series order, so zero-R packages
 * (no sense source), zero-L packages and coupled packages (with H sources in
 * the chain) all give their branch.
 */
export function packageRailBranch({
  netlist,
  terminal,
}: {
  netlist: SpiceNetlist
  terminal: string
}): PackageRailBranch {
  const rails = dieRailNodes(netlist)
  if (rails.has(nodeKey(terminal)))
    return { terminal, dieNode: terminal, internalNodes: [], elements: [] }
  const { elements: all } = componentSubcircuit(netlist)
  const stops = stopNodes(netlist)
  const { internal, reached } = walkedNodes({ elements: all, terminal, stops })
  const dies = reached.filter((node) => rails.has(nodeKey(node)))
  if (dies.length > 1)
    fail(
      "converter_version",
      `${terminal}: package branch reaches two die rails`,
    )
  const members = new Set([terminal, ...internal].map(nodeKey))
  const elements = all.filter(
    (element) =>
      element.letter !== "X" &&
      element.nodes.some((node) => members.has(nodeKey(node))),
  )
  return { terminal, dieNode: dies[0], internalNodes: internal, elements }
}

/** True when the element ties the branch to another pin, so ball copies leave it out. */
function isCoupling({
  element,
  branch,
  references,
}: {
  element: SpiceElement
  branch: PackageRailBranch
  references: ReadonlySet<string>
}): boolean {
  if (element.letter === "B") return true
  const members = new Set(
    [branch.terminal, ...branch.internalNodes].map(nodeKey),
  )
  const outside = element.nodes.filter((node) => !members.has(nodeKey(node)))
  if (outside.some((node) => !references.has(nodeKey(node)))) return true
  const names = new Set(branch.elements.map(({ name }) => nodeKey(name)))
  return element.controls.some((name) => !names.has(nodeKey(name)))
}

/** True when a coupling element's output is a voltage, so its copy becomes a short. */
function hasVoltageOutput(element: SpiceElement): boolean {
  if (VOLTAGE_OUTPUT_LETTERS.includes(element.letter)) return true
  if (element.letter !== "B") return false
  return element.rest[0]?.toLowerCase() === VOLTAGE_KEYWORD
}

/** The SPICE line of one element in ball copy `copy`, or undefined when the copy leaves it out. */
function copiedLine({
  element,
  branch,
  references,
  copy,
}: {
  element: SpiceElement
  branch: PackageRailBranch
  references: ReadonlySet<string>
  copy: number
}): string | undefined {
  const internal = new Set(branch.internalNodes.map(nodeKey))
  const nodes = element.nodes.map((node) => {
    if (internal.has(nodeKey(node))) return `${node}_BALL${copy}`
    return node
  })
  const name = `${element.name}_BALL${copy}`
  if (!isCoupling({ element, branch, references }))
    return spiceElementWords({ ...element, name, nodes }).join(" ")
  if (!hasVoltageOutput(element)) return undefined
  return `V${name} ${nodes[0]} ${nodes[1]} 0`
}

/** The lines of copies 1 to `count - 1` of one branch. */
function branchCopies({
  branch,
  references,
  count,
}: {
  branch: PackageRailBranch
  references: ReadonlySet<string>
  count: number
}): string[] {
  const lines: string[] = []
  for (let copy = 1; copy < count; copy++) {
    for (const element of branch.elements) {
      const line = copiedLine({ element, branch, references, copy })
      if (line !== undefined) lines.push(line)
    }
  }
  return lines
}

/** Lines that replace a branch's own lines, by source line, and the lines its copies add. */
interface BallLines {
  replaced: Map<number, string>
  added: string[]
}

/** True when no resistance sits in the branch, so copies would be ideal inductors in parallel. */
function isLossless(branch: PackageRailBranch): boolean {
  return !branch.elements.some(({ letter }) => letter === "R" || letter === "H")
}

/** An inductor line with its value divided by `count`, as a number or an expression. */
function dividedInductor({
  element,
  count,
}: {
  element: SpiceElement
  count: number
}): string {
  let value = `{(${element.rest[0]})/${count}}`
  if (element.value !== undefined) value = String(element.value / count)
  const rest = [value, ...element.rest.slice(1)]
  return spiceElementWords({ ...element, rest }).join(" ")
}

/**
 * N lossless balls in place: ideal inductors in parallel leave their DC
 * current split undefined, so ngspice would start from a wrong operating
 * point. Divide each series inductor by N where it is and add N - 1 copies of
 * the self shunt capacitors on the same nodes. For an uncoupled branch this is
 * exactly N copies; a K coupling on the branch then refers to L/N.
 */
function losslessBalls({
  branch,
  references,
  count,
}: {
  branch: PackageRailBranch
  references: ReadonlySet<string>
  count: number
}): BallLines {
  const replaced = new Map<number, string>()
  const added: string[] = []
  for (const element of branch.elements) {
    if (element.letter === "L") {
      replaced.set(element.firstLine, dividedInductor({ element, count }))
      for (let line = element.firstLine + 1; line <= element.lastLine; line++)
        replaced.set(line, "")
      continue
    }
    if (element.letter !== "C") continue
    if (isCoupling({ element, branch, references })) continue
    for (let copy = 1; copy < count; copy++) {
      const name = `${element.name}_BALL${copy}`
      added.push(spiceElementWords({ ...element, name }).join(" "))
    }
  }
  return { replaced, added }
}

/** The lines that put `count` balls behind one rail pin. */
function ballLines({
  branch,
  references,
  count,
}: {
  branch: PackageRailBranch
  references: ReadonlySet<string>
  count: number
}): BallLines {
  if (count === 1 || branch.elements.length === 0)
    return { replaced: new Map(), added: [] }
  if (isLossless(branch)) return losslessBalls({ branch, references, count })
  return {
    replaced: new Map(),
    added: branchCopies({ branch, references, count }),
  }
}

/**
 * Put `count` identical balls in parallel behind each listed rail pin by
 * stamping `count - 1` extra copies of its parsed package branch between the
 * same terminal and die rail. Copies keep the branch's series R, L and sense
 * sources and its shunt capacitance to ground or the die rails, so N balls give
 * R/N, L/N and N times the shunt C for any branch topology. Elements that
 * couple the branch to another pin stay on the original ball only: K
 * couplings, capacitors to other pins and controlled sources driven by other
 * pins (a voltage-output one becomes a short in each copy). Other pins
 * therefore couple to one ball's current, not all N. A branch without series
 * resistance is handled in place instead (see `losslessBalls`).
 */
export function withParallelRailBalls({
  source,
  balls,
}: {
  source: string
  balls: readonly RailBallCount[]
}): string {
  const netlist = parseSpiceNetlist(source)
  const references = new Set([GROUND_NODE, ...dieRailNodes(netlist)])
  const replaced = new Map<number, string>()
  const added: string[] = []
  for (const { terminal, count } of balls) {
    const branch = packageRailBranch({ netlist, terminal })
    const lines = ballLines({ branch, references, count })
    for (const [line, text] of lines.replaced) replaced.set(line, text)
    added.push(...lines.added)
  }
  if (replaced.size === 0 && added.length === 0) return source
  const end = componentSubcircuit(netlist).endLine
  const lines = source.split("\n").flatMap((line, index) => {
    const before: string[] = []
    if (index === end) before.push(...added)
    const text = replaced.get(index)
    if (text === undefined) return [...before, line]
    if (text === "") return before
    return [...before, text]
  })
  return lines.join("\n")
}
