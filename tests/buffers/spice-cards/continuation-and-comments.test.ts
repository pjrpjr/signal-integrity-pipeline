import { test } from "bun:test"
import assert from "node:assert/strict"
import { spiceCards } from "../../../src/buffers/spice-cards"

test("continuation lines join their card across comments and keep its line span", () => {
  const source = [
    "* title comment",
    "RPKG0 PAD0 PKGR0 ; inline comment",
    "* a comment between the card and its continuation",
    "+ 0.05",
    "",
    "LPKG0 PKGR0 PKGL0 0.5n $ dollar comment",
  ].join("\n")
  const cards = spiceCards(source)
  assert.deepEqual(cards, [
    { words: ["RPKG0", "PAD0", "PKGR0", "0.05"], firstLine: 1, lastLine: 3 },
    { words: ["LPKG0", "PKGR0", "PKGL0", "0.5n"], firstLine: 5, lastLine: 5 },
  ])
})
