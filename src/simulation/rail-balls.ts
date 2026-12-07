import { dieRailPairs } from "../buffers"
import { fail } from "./diagnostics"

/** Identical power and ground balls in parallel behind each mapped rail pin. */
export interface RailBalls {
  power: number
  ground: number
}

/** The converter's zero-volt sense source ends each package rail branch: VPKG<n> <branch end> <die rail> 0. */
const PACKAGE_SENSE_PREFIX = "VPKG"
/** Two-terminal element lines read: name, first node, second node, value. */
const SECOND_NODE_WORD = 2
const VALUE_WORD = 3

/** Index of the element line with this prefix whose second node is the first node of line `index`. */
function upstreamIndex({
  lines,
  prefix,
  index,
}: {
  lines: readonly string[]
  prefix: string
  index: number
}): number {
  const node = lines[index].split(" ")[1]
  const found = lines.findIndex(
    (line) =>
      line.startsWith(prefix) && line.split(" ")[SECOND_NODE_WORD] === node,
  )
  if (found < 0) fail("ibis_mapping", `${node}: missing package rail ${prefix}`)
  return found
}

/** Line indexes of the series resistor and inductor of the package branch that feeds one die rail. */
function railBranchIndexes({
  lines,
  node,
}: {
  lines: readonly string[]
  node: string
}): number[] {
  const sense = lines.findIndex(
    (line) =>
      line.startsWith(PACKAGE_SENSE_PREFIX) &&
      line.split(" ")[SECOND_NODE_WORD] === node,
  )
  if (sense < 0) fail("ibis_mapping", `${node}: missing package rail branch`)
  const inductor = upstreamIndex({ lines, prefix: "L", index: sense })
  const resistor = upstreamIndex({ lines, prefix: "R", index: inductor })
  return [inductor, resistor]
}

/** Divide an element line's value by `divisor`. */
function dividedValue({
  line,
  divisor,
}: {
  line: string
  divisor: number
}): string {
  const words = line.split(" ")
  words[VALUE_WORD] = String(Number(words[VALUE_WORD]) / divisor)
  return words.join(" ")
}

/**
 * Put N identical balls in parallel behind each package rail branch: divide the series R and L
 * of the branch feeding every die power by `balls.power`, and every die ground by `balls.ground`.
 */
export function withParallelRailBalls({
  source,
  balls,
}: {
  source: string
  balls: RailBalls
}): string {
  const lines = source.split("\n")
  const divisors = lines.map(() => 1)
  for (const { pullup, pulldown } of dieRailPairs(lines)) {
    const rails = [
      { node: pullup, count: balls.power },
      { node: pulldown, count: balls.ground },
    ]
    for (const { node, count } of rails) {
      if (count === 1) continue
      for (const index of railBranchIndexes({ lines, node }))
        divisors[index] = count
    }
  }
  return lines
    .map((line, i) => {
      if (divisors[i] === 1) return line
      return dividedValue({ line, divisor: divisors[i] })
    })
    .join("\n")
}
