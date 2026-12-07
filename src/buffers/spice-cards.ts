import { fail } from "./diagnostics"

/** One SPICE statement after joining its `+` continuation lines, with the source lines it spans. */
export interface SpiceCard {
  words: string[]
  firstLine: number
  lastLine: number
}

/** Brackets that keep an expression, function call or value list in one word. */
const OPENING_BRACKETS = "({["
const CLOSING_BRACKETS = ")}]"
/** Characters that separate words outside brackets; ngspice reads a comma as a space. */
const SEPARATORS = " \t\r,"
/** A semicolon starts a comment that runs to the end of the line. */
const INLINE_COMMENT = ";"
/** A dollar sign after a separator also starts an end-of-line comment. */
const DOLLAR_COMMENT = "$"
const ASSIGNMENT = "="
const COMMENT_LINE = "*"
const CONTINUATION = "+"

/** Running state while one line is split into words. */
interface WordScan {
  words: string[]
  word: string
  depth: number
}

/** Close the word being read, if any. */
function closedWord(scan: WordScan): WordScan {
  if (scan.word === "") return scan
  return { ...scan, words: [...scan.words, scan.word], word: "" }
}

/** True when `character` ends the line's words: an inline comment outside brackets. */
function startsComment({
  scan,
  character,
}: {
  scan: WordScan
  character: string
}): boolean {
  if (scan.depth > 0) return false
  if (character === INLINE_COMMENT) return true
  return character === DOLLAR_COMMENT && scan.word === ""
}

/** Read one more character into the scan. */
function scannedCharacter({
  scan,
  character,
}: {
  scan: WordScan
  character: string
}): WordScan {
  if (OPENING_BRACKETS.includes(character))
    return { ...scan, word: scan.word + character, depth: scan.depth + 1 }
  if (CLOSING_BRACKETS.includes(character))
    return {
      ...scan,
      word: scan.word + character,
      depth: Math.max(0, scan.depth - 1),
    }
  if (scan.depth > 0) return { ...scan, word: scan.word + character }
  if (SEPARATORS.includes(character)) return closedWord(scan)
  if (character === ASSIGNMENT) {
    const closed = closedWord(scan)
    return { ...closed, words: [...closed.words, ASSIGNMENT] }
  }
  return { ...scan, word: scan.word + character }
}

/**
 * Split one line into SPICE words. Bracketed groups such as `{a*2}`, `PWL(0 0 1n 1)`
 * and `V(PAD,VSS)` stay whole, `=` outside brackets is its own word, and a `;` or
 * a `$` that starts a word begins a comment.
 */
export function spiceTokens(text: string): string[] {
  let scan: WordScan = { words: [], word: "", depth: 0 }
  for (const character of text) {
    if (startsComment({ scan, character })) break
    scan = scannedCharacter({ scan, character })
  }
  return closedWord(scan).words
}

/**
 * Read SPICE text into cards. `*` lines and blank lines are comments, a line
 * starting with `+` continues the previous card (also across comment lines), and
 * every card records the first and last source line it came from.
 */
export function spiceCards(source: string): SpiceCard[] {
  const cards: SpiceCard[] = []
  for (const [index, line] of source.split("\n").entries()) {
    const text = line.trim()
    if (text === "" || text.startsWith(COMMENT_LINE)) continue
    if (!text.startsWith(CONTINUATION)) {
      cards.push({
        words: spiceTokens(text),
        firstLine: index,
        lastLine: index,
      })
      continue
    }
    const previous = cards.pop()
    if (previous === undefined)
      fail("converter_version", `SPICE line ${index + 1}: continues no card`)
    cards.push({
      ...previous,
      words: [...previous.words, ...spiceTokens(text.slice(1))],
      lastLine: index,
    })
  }
  return cards.filter((card) => card.words.length > 0)
}
