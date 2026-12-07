import { test } from "bun:test"
import assert from "node:assert/strict"
import { parseSpiceNetlist } from "../../../src/buffers"

test("each element letter reads its nodes, controls, subcircuit and value", () => {
  const source = [
    "RPKG0 PAD0 PKGR0 0.05",
    "lpkg0 PKGR0 PKGL0 0.5n",
    "CPKG0a PAD0 0 {cpad}",
    "KPKG0_1 LPKG0 LPKG1 0.2",
    "VPKG8 PKGL8 DIE8 DC 0",
    "VKU0 KU0 DIE8 PWL(0 0 1n 1)",
    "ISINK A 0 1m",
    "HPKG0_1 PKGR0 PKGR0_1 VPKGS1 0.01",
    "FCOPY A 0 VPKG8 2",
    "EGAIN A 0 B 0 3",
    "GVALUE A 0 value={V(B)*2}",
    "EPOLY A 0 poly(2) B 0 C 0 1 2 3",
    "HPOLY A 0 poly(2) VPKG8 VKU0 1 2 3",
    "Bpu PAD PU_REF I={pwl(V(PAD),0,0,1,1)}",
    "XBUF0 PKGL0 DIE9 DIE8 IBIS_BUF0 corner=typ",
    ".param cpad=0.25p",
  ].join("\n")
  const read = parseSpiceNetlist(source).elements.map(
    ({ letter, nodes, controls, subcircuit, value }) => ({
      letter,
      nodes,
      controls,
      subcircuit,
      value,
    }),
  )
  const plain = { controls: [], subcircuit: "" }
  assert.deepEqual(read, [
    { ...plain, letter: "R", nodes: ["PAD0", "PKGR0"], value: 0.05 },
    { ...plain, letter: "L", nodes: ["PKGR0", "PKGL0"], value: 0.5e-9 },
    { ...plain, letter: "C", nodes: ["PAD0", "0"], value: 0.25e-12 },
    {
      ...plain,
      letter: "K",
      nodes: [],
      controls: ["LPKG0", "LPKG1"],
      value: 0.2,
    },
    { ...plain, letter: "V", nodes: ["PKGL8", "DIE8"], value: 0 },
    { ...plain, letter: "V", nodes: ["KU0", "DIE8"], value: undefined },
    { ...plain, letter: "I", nodes: ["A", "0"], value: 1e-3 },
    {
      ...plain,
      letter: "H",
      nodes: ["PKGR0", "PKGR0_1"],
      controls: ["VPKGS1"],
      value: 0.01,
    },
    { ...plain, letter: "F", nodes: ["A", "0"], controls: ["VPKG8"], value: 2 },
    { ...plain, letter: "E", nodes: ["A", "0", "B", "0"], value: 3 },
    { ...plain, letter: "G", nodes: ["A", "0"], value: undefined },
    {
      ...plain,
      letter: "E",
      nodes: ["A", "0", "B", "0", "C", "0"],
      value: undefined,
    },
    {
      ...plain,
      letter: "H",
      nodes: ["A", "0"],
      controls: ["VPKG8", "VKU0"],
      value: undefined,
    },
    { ...plain, letter: "B", nodes: ["PAD", "PU_REF"], value: undefined },
    {
      letter: "X",
      nodes: ["PKGL0", "DIE9", "DIE8"],
      controls: [],
      subcircuit: "IBIS_BUF0",
      value: undefined,
    },
  ])
})
