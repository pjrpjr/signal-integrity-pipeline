import { test } from "bun:test"
import assert from "node:assert/strict"
import { parseSpiceNetlist, sameSpiceName } from "../../../src/buffers"

test("subcircuits nest, scope their parameters and record their end line", () => {
  const source = [
    ".PARAM lpin=1n",
    ".subckt COMPONENT PAD0 REF0 params: rpin=0.1",
    ".param cpin={lpin}",
    "RPKG0 PAD0 PKGR0 {rpin}",
    "LPKG0 PKGR0 PKGL0 LPIN",
    "CPKG0 PKGL0 0 cpin",
    "XBUF0 PKGL0 REF0 BUFFER",
    ".subckt BUFFER PAD VSS",
    "Ccomp PAD VSS 1p",
    ".ENDS BUFFER",
    ".ends COMPONENT",
    ".tran 1p 1n",
  ].join("\n")
  const netlist = parseSpiceNetlist(source)
  assert.deepEqual(
    netlist.subcircuits.map(({ name, ports, firstLine, endLine }) => ({
      name,
      ports,
      firstLine,
      endLine,
    })),
    [
      { name: "BUFFER", ports: ["PAD", "VSS"], firstLine: 7, endLine: 9 },
      { name: "COMPONENT", ports: ["PAD0", "REF0"], firstLine: 1, endLine: 10 },
    ],
  )
  const component = netlist.subcircuits[1]
  assert.deepEqual(
    component.elements.map((element) => element.value),
    [0.1, 1e-9, 1e-9, undefined],
  )
  assert.ok(sameSpiceName(component.elements[3].subcircuit, "buffer"))
  assert.deepEqual(netlist.parameters, { lpin: "1n" })
  assert.deepEqual(
    netlist.directives.map((card) => card.words),
    [[".tran", "1p", "1n"]],
  )
})
