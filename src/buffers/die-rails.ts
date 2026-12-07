import { fail } from "./diagnostics"

/** The converter names each ideal die bias source VDIE followed by its package branch index. */
const DIE_BIAS_PREFIX = "VDIE"
/** Each die buffer instance line: XBUF<k> PAD PU_REF PD_REF PC_REF GC_REF ... <subcircuit>. */
const BUFFER_INSTANCE_PREFIX = "XBUF"
const PULLUP_FIELD = 2
const PULLDOWN_FIELD = 3
/** Each die buffer subcircuit starts with its pad capacitance: Ccomp PAD <reference> <farads>. */
const PAD_CAPACITANCE_PREFIX = "Ccomp "
const CAPACITANCE_FIELD = 3

/** Die power and die ground nodes shared by one or more buffers, with their summed pad capacitance. */
export interface DieRailPair {
  pullup: string
  pulldown: string
  capacitanceFarads: number
}

/** Map each die buffer subcircuit name to its IBIS C_comp in farads. */
function padCapacitances(lines: readonly string[]): Map<string, number> {
  const capacitances = new Map<string, number>()
  let subcircuit: string | undefined
  for (const line of lines) {
    if (line.startsWith(".subckt ")) subcircuit = line.split(" ")[1]
    if (subcircuit === undefined) continue
    if (!line.startsWith(PAD_CAPACITANCE_PREFIX)) continue
    capacitances.set(subcircuit, Number(line.split(" ")[CAPACITANCE_FIELD]))
  }
  return capacitances
}

/** Group the die buffers by their pullup and pulldown nodes and sum their C_comp. */
export function dieRailPairs(lines: readonly string[]): DieRailPair[] {
  const capacitances = padCapacitances(lines)
  const pairs = new Map<string, DieRailPair>()
  for (const line of lines) {
    if (!line.startsWith(BUFFER_INSTANCE_PREFIX)) continue
    const fields = line.split(" ")
    const pullup = fields[PULLUP_FIELD]
    const pulldown = fields[PULLDOWN_FIELD]
    const capacitanceFarads = capacitances.get(fields[fields.length - 1])
    if (capacitanceFarads === undefined)
      fail("converter_version", `${fields[0]}: missing die buffer C_comp`)
    if (pullup === pulldown) continue
    const key = `${pullup} ${pulldown}`
    const previous = pairs.get(key)
    pairs.set(key, {
      pullup,
      pulldown,
      capacitanceFarads: (previous?.capacitanceFarads ?? 0) + capacitanceFarads,
    })
  }
  return [...pairs.values()].filter((pair) => pair.capacitanceFarads > 0)
}

/**
 * Route die power and ground through the vendor package instead of ideal rails.
 * Drop the converter's ideal die bias sources, so each die rail reaches its
 * board rail only through its power or ground ball's package R/L/C. Join each
 * die power and ground pair with the summed C_comp of its buffers, the only die
 * capacitance an IBIS 4.x model declares, so the die rail has a charge store.
 */
export function withPackageDieRails(source: string): string {
  const lines = source.split("\n")
  const capacitors = dieRailPairs(lines).map(
    ({ pullup, pulldown, capacitanceFarads }, index) =>
      `CDIE${index} ${pullup} ${pulldown} ${capacitanceFarads}`,
  )
  const end = lines.findIndex((line) => line.startsWith(".ends "))
  if (end < 0) fail("converter_version", "missing component subcircuit end")
  return [
    ...lines.slice(0, end).filter((line) => !line.startsWith(DIE_BIAS_PREFIX)),
    ...capacitors,
    ...lines.slice(end),
  ].join("\n")
}
