import type { PowerDeliveryNetwork } from "../../src/simulation"

/**
 * A lumped board power-delivery network with typical, hand-picked values: 1 nF of on-die
 * capacitance, one 0.6 nH via per rail ball, a 150 pF plane pair, eight 100 nF and two 10 uF
 * decoupling capacitors, and a regulator with 2 milliohm and 5 nH output impedance.
 */
export const BOARD_POWER_DELIVERY: PowerDeliveryNetwork = {
  die: { capacitanceF: 1e-9, resistanceOhm: 0.1 },
  regulator: { resistanceOhm: 0.002, inductanceH: 5e-9 },
  plane: {
    capacitanceF: 150e-12,
    resistanceOhm: 0.001,
    spreadingInductanceH: 50e-12,
  },
  via: { count: 1, resistanceOhm: 0.001, inductanceH: 0.6e-9 },
  decouplingCapacitors: [
    {
      count: 8,
      capacitanceF: 100e-9,
      seriesResistanceOhm: 0.03,
      seriesInductanceH: 0.6e-9,
    },
    {
      count: 2,
      capacitanceF: 10e-6,
      seriesResistanceOhm: 0.005,
      seriesInductanceH: 1e-9,
    },
  ],
}
