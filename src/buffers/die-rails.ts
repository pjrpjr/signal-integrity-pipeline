import type {
  ConvertedGeneralIbisComponent,
  IbisConversionMetadata,
} from "@tscircuit/ibis-to-spice"
import type { Snapshot } from "../kernel"
import { fail } from "./diagnostics"

/** Numerical stabilization value for inductive die rails. IBIS 4.x supplies no measured value. */
export const DIE_RAIL_CAPACITANCE_FARADS = 100e-12
/** States the assumed die rail capacitance in the assembly evidence. */
export const DIE_RAIL_CAPACITANCE_WARNING = `Assumed ${DIE_RAIL_CAPACITANCE_FARADS} F of on-die decoupling across inductive package rail pairs; IBIS 4.x declares none.`

/** The power and return nodes of a die buffer's output or clamp rails. */
export interface DieRailPair {
  power: string
  ground: string
}

/** Structured rail data from the pinned general IBIS converter. */
export type PackageRails = NonNullable<
  Snapshot<IbisConversionMetadata>["packageRails"]
>

/** Read the package topology reported by the pinned general converter. */
export function packageRails(
  metadata: Snapshot<IbisConversionMetadata>,
): PackageRails {
  if (metadata.packageRails === undefined)
    fail("converter_version", "The IBIS converter must report package rails")
  return metadata.packageRails
}

/** Distinct output and clamp power-to-return pairs, in buffer order. */
export function dieRailPairs(rails: PackageRails): DieRailPair[] {
  const pairs: DieRailPair[] = []
  for (const { nodes } of rails.buffers) {
    for (const { power, ground } of [
      { power: nodes.pullup, ground: nodes.pulldown },
      { power: nodes.powerClamp, ground: nodes.groundClamp },
    ]) {
      if (power === ground) continue
      if (pairs.some((pair) => pair.power === power && pair.ground === ground))
        continue
      pairs.push({ power, ground })
    }
  }
  return pairs
}

/** Add decoupling to the converter's component wrapper, which precedes the buffer subcircuits. */
function withDieRailElements({
  source,
  elements,
}: {
  source: string
  elements: readonly string[]
}): string {
  return source.replace("\n.ends ", `\n${elements.join("\n")}\n.ends `)
}

/** Stamp the assumed capacitance only across die pairs reached through package inductance. */
export function withAssumedDieDecoupling(
  result: ConvertedGeneralIbisComponent,
): ConvertedGeneralIbisComponent {
  const rails = packageRails(result.metadata)
  const inductiveNodes = new Set(
    rails.railPins
      .filter(({ packageElements, physicalBranches }) =>
        (physicalBranches ?? [{ packageElements }]).some((branch) =>
          branch.packageElements.some((name) => name.startsWith("LPKG")),
        ),
      )
      .map(({ dieNode }) => dieNode),
  )
  const elements = dieRailPairs(rails)
    .filter(
      ({ power, ground }) =>
        inductiveNodes.has(power) || inductiveNodes.has(ground),
    )
    .map(
      ({ power, ground }, index) =>
        `CDIE${index} ${power} ${ground} ${DIE_RAIL_CAPACITANCE_FARADS}`,
    )
  if (elements.length === 0) return result
  return {
    ...result,
    source: withDieRailElements({ source: result.source, elements }),
    warnings: [...result.warnings, DIE_RAIL_CAPACITANCE_WARNING],
  }
}

/** Series resistance and capacitance across each die supply and return pair. */
export interface DieDecoupling {
  capacitanceF: number
  resistanceOhm: number
}

/** Add caller-supplied decoupling in series with its resistance. */
export function withExplicitDieDecoupling({
  result,
  die,
}: {
  result: ConvertedGeneralIbisComponent
  die: DieDecoupling
}): ConvertedGeneralIbisComponent {
  const elements = dieRailPairs(packageRails(result.metadata)).flatMap(
    ({ power, ground }, index) => [
      `RPDNDIE${index} ${power} PDNDIE${index} ${die.resistanceOhm}`,
      `CPDNDIE${index} PDNDIE${index} ${ground} ${die.capacitanceF}`,
    ],
  )
  if (elements.length === 0) return result
  return {
    ...result,
    source: withDieRailElements({ source: result.source, elements }),
  }
}
