import type { DieDecoupling } from "../buffers"

/** One group of identical decoupling capacitors, lumped at the plane. */
export interface DecouplingCapacitorGroup {
  count: number
  capacitanceF: number
  /** Equivalent series resistance (ESR) of one capacitor. */
  seriesResistanceOhm: number
  /** Equivalent series inductance (ESL) of one capacitor, including its mounting vias. */
  seriesInductanceH: number
}

/**
 * The board network behind one supply net: its regulator, its plane pair and
 * the decoupling capacitors on that plane. Every capacitor is a shunt from the
 * plane to the supply's return node (the negative node of the supply that
 * drives the net).
 */
export interface SupplyPowerDelivery {
  /** Output resistance and inductance between the ideal supply and the plane. */
  regulator: { resistanceOhm: number; inductanceH: number }
  /** Capacitance between this supply's plane and its return plane, with its loss resistance in series. */
  plane: { capacitanceF: number; seriesResistanceOhm: number }
  decouplingCapacitors: readonly DecouplingCapacitorGroup[]
}

/** How one chip's rail balls reach the board. */
export interface ChipPowerDelivery {
  /**
   * Identical balls per mapped physical power or return pin (1 to 1024).
   * Pins on one board rail share a terminal and their vias are in parallel.
   */
  balls: { power: number; ground: number }
  /** Parallel vias from every ball to its plane; each via has this resistance and inductance. */
  via: { count: number; resistanceOhm: number; inductanceH: number }
  /** Series plane inductance per connected power terminal, between its vias and the supply plane. */
  powerSpreadingInductanceH: number
  /** Series plane inductance per connected return terminal, between its vias and the board return (0 when omitted). */
  groundSpreadingInductanceH?: number
  /**
   * On-die decoupling between each die power and die ground pair, with its
   * series resistance. It replaces any assumed `DIE_RAIL_CAPACITANCE_FARADS`
   * capacitor while preserving the vendor package elements.
   */
  die?: DieDecoupling
}

/**
 * Optional lumped board power-delivery network (PDN). Supplies are named by
 * their board net (for example `VDD`); chips by their board component name (for
 * example `U1`). A chip that is not listed keeps ideal board rails behind its
 * package. A listed chip's power vias land on the plane of their supply when
 * that supply is listed, or on the ideal supply node when it is not.
 */
export interface PowerDeliveryNetwork {
  supplies: Readonly<Record<string, SupplyPowerDelivery>>
  chips: Readonly<Record<string, ChipPowerDelivery>>
}
