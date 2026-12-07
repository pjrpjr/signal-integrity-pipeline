import { fail } from "./diagnostics"
import { type SpiceCard, spiceCards } from "./spice-cards"
import { spiceNumber } from "./spice-number"

/** First letters of the SPICE elements this grammar reads. */
export type SpiceElementLetter =
  | "R"
  | "L"
  | "C"
  | "K"
  | "V"
  | "I"
  | "E"
  | "F"
  | "G"
  | "H"
  | "B"
  | "X"

/** One SPICE element card, read by the grammar for its first letter. */
export interface SpiceElement {
  name: string
  letter: SpiceElementLetter
  /** Connected nodes in card order, as written. */
  nodes: string[]
  /** The inductors a K element couples, or the voltage sources whose current controls an F or H element. */
  controls: string[]
  /** Words between the output nodes and the control nodes, such as `poly(2)`; usually empty. */
  form: string[]
  /** The subcircuit an X instance uses; empty for other elements. */
  subcircuit: string
  /** The words after the nodes, controls and subcircuit: value, function or parameters, verbatim. */
  rest: string[]
  /** The value as a number after `.param` substitution, when it is a plain number. */
  value: number | undefined
  firstLine: number
  lastLine: number
}

/** `.param` values by lower-case name, as written. */
export type SpiceParameters = Readonly<Record<string, string>>

/** One `.subckt` definition. */
export interface SpiceSubcircuit {
  name: string
  ports: string[]
  elements: SpiceElement[]
  parameters: SpiceParameters
  firstLine: number
  /** Source line of the `.ends` card. */
  endLine: number
}

/** A SPICE netlist read into elements, subcircuits and parameters. */
export interface SpiceNetlist {
  /** Elements outside every subcircuit. */
  elements: SpiceElement[]
  subcircuits: SpiceSubcircuit[]
  parameters: SpiceParameters
  /** Other dot cards, such as `.model`, `.tran` or `.save`, as read. */
  directives: SpiceCard[]
}

/** Word counts of one element card after its name. */
interface ElementLayout {
  /** Output nodes plus any control nodes. */
  nodes: number
  /** Controlling voltage sources or coupled inductors. */
  controls: number
  /** Words between the output nodes and the rest, such as `poly(2)`. */
  form: number
}

/** Layouts of elements whose layout does not depend on their form. */
const ELEMENT_LAYOUTS = {
  R: { nodes: 2, controls: 0, form: 0 },
  L: { nodes: 2, controls: 0, form: 0 },
  C: { nodes: 2, controls: 0, form: 0 },
  V: { nodes: 2, controls: 0, form: 0 },
  I: { nodes: 2, controls: 0, form: 0 },
  B: { nodes: 2, controls: 0, form: 0 },
  K: { nodes: 0, controls: 2, form: 0 },
  F: { nodes: 2, controls: 1, form: 0 },
  H: { nodes: 2, controls: 1, form: 0 },
  E: { nodes: 4, controls: 0, form: 0 },
  G: { nodes: 4, controls: 0, form: 0 },
} as const
/** Every element but K starts with two output nodes. */
const OUTPUT_NODE_COUNT = 2
/** Keywords after the output nodes that make E and G behavioural, with no control nodes. */
const BEHAVIOURAL_KEYWORDS = ["value", "vol", "cur", "table", "laplace", "freq"]
const POLYNOMIAL_PREFIX = "poly("
const PARAMETERS_KEYWORD = "params:"
const ASSIGNMENT = "="
const SUBCIRCUIT_CARD = ".subckt"
const SUBCIRCUIT_END_CARD = ".ends"
const PARAMETER_CARD = ".param"
const DC_KEYWORD = "dc"
/** Parameters may name other parameters; stop after this many hops, which also ends cycles. */
const MAX_PARAMETER_DEPTH = 16

/** Cards of one scope: the whole deck or one `.subckt` definition. */
interface CardScope {
  header: SpiceCard | undefined
  cards: SpiceCard[]
  endLine: number
}

/** True when `letter` starts an element this grammar reads. */
function isElementLetter(letter: string): letter is SpiceElementLetter {
  return letter === "X" || letter in ELEMENT_LAYOUTS
}

/** Index of the first `name = value` pair or `params:` keyword at or after `start`. */
function parametersStart({
  words,
  start,
}: {
  words: readonly string[]
  start: number
}): number {
  for (let index = start; index < words.length; index++) {
    if (words[index].toLowerCase() === PARAMETERS_KEYWORD) return index
    if (words[index + 1] === ASSIGNMENT) return index
  }
  return words.length
}

/** Read `name = value` pairs into parameters on top of `inherited`. */
function withParameters({
  words,
  inherited,
}: {
  words: readonly string[]
  inherited: SpiceParameters
}): SpiceParameters {
  const parameters: Record<string, string> = { ...inherited }
  for (let index = 0; index + 2 < words.length; index++) {
    if (words[index + 1] !== ASSIGNMENT) continue
    parameters[words[index].toLowerCase()] = words[index + 2]
  }
  return parameters
}

/** Number of control nodes or sources a `poly(n)` word declares, per dimension. */
function polynomialDimension(word: string): number {
  const dimension = Number(word.slice(POLYNOMIAL_PREFIX.length, -1))
  if (Number.isSafeInteger(dimension) && dimension > 0) return dimension
  fail("converter_version", `${word}: invalid polynomial dimension`)
}

/** Node and control counts of a controlled source, which depend on its form. */
function controlledLayout(words: readonly string[]): ElementLayout {
  const letter = words[0][0].toUpperCase()
  const form = (words[3] ?? "").toLowerCase()
  const voltageControlled = letter === "E" || letter === "G"
  if (form.startsWith(POLYNOMIAL_PREFIX) && voltageControlled)
    return { nodes: 2 + 2 * polynomialDimension(form), controls: 0, form: 1 }
  if (form.startsWith(POLYNOMIAL_PREFIX))
    return { nodes: 2, controls: polynomialDimension(form), form: 1 }
  if (!voltageControlled) return ELEMENT_LAYOUTS.F
  if (BEHAVIOURAL_KEYWORDS.includes(form) || words[4] === ASSIGNMENT)
    return { nodes: 2, controls: 0, form: 0 }
  return ELEMENT_LAYOUTS.E
}

/** The number a value word stands for, looking up `name` and `{name}` in the parameters. */
function resolvedNumber({
  word,
  parameters,
}: {
  word: string | undefined
  parameters: SpiceParameters
}): number | undefined {
  let text = word
  for (let depth = 0; depth < MAX_PARAMETER_DEPTH; depth++) {
    if (text === undefined) return undefined
    let name = text
    if (text.startsWith("{") && text.endsWith("}")) name = text.slice(1, -1)
    const parameter = parameters[name.trim().toLowerCase()]
    if (parameter === undefined) return spiceNumber(text)
    text = parameter
  }
  return undefined
}

/** The numeric value of an element: its first remaining word, after an optional `DC`. */
function elementValue({
  rest,
  parameters,
}: {
  rest: readonly string[]
  parameters: SpiceParameters
}): number | undefined {
  let word = rest[0]
  if (word?.toLowerCase() === DC_KEYWORD) word = rest[1]
  return resolvedNumber({ word, parameters })
}

/** Read an X instance: nodes, then the subcircuit name, then optional parameters. */
function instanceElement(card: SpiceCard): SpiceElement {
  const { words } = card
  const end = parametersStart({ words, start: 1 })
  if (end < 2) fail("converter_version", `${words[0]}: missing subcircuit`)
  return {
    name: words[0],
    letter: "X",
    nodes: words.slice(1, end - 1),
    form: [],
    controls: [],
    subcircuit: words[end - 1],
    rest: words.slice(end),
    value: undefined,
    firstLine: card.firstLine,
    lastLine: card.lastLine,
  }
}

/** Read one element card by the layout of its first letter. */
function spiceElement({
  card,
  parameters,
}: {
  card: SpiceCard
  parameters: SpiceParameters
}): SpiceElement {
  const { words } = card
  const letter = words[0][0].toUpperCase()
  if (!isElementLetter(letter))
    fail("converter_version", `${words[0]}: unsupported SPICE element`)
  if (letter === "X") return instanceElement(card)
  let layout: ElementLayout = ELEMENT_LAYOUTS[letter]
  if ("EFGH".includes(letter)) layout = controlledLayout(words)
  const outputs = Math.min(layout.nodes, OUTPUT_NODE_COUNT)
  const controlsStart = 1 + layout.nodes + layout.form
  const controlsEnd = controlsStart + layout.controls
  if (words.length < controlsEnd)
    fail("converter_version", `${words[0]}: missing nodes`)
  const rest = words.slice(controlsEnd)
  // A polynomial form lists coefficients, not one value.
  let value: number | undefined
  if (layout.form === 0) value = elementValue({ rest, parameters })
  return {
    name: words[0],
    letter,
    nodes: [
      ...words.slice(1, 1 + outputs),
      ...words.slice(1 + outputs + layout.form, controlsStart),
    ],
    form: words.slice(1 + outputs, 1 + outputs + layout.form),
    controls: words.slice(controlsStart, controlsEnd),
    subcircuit: "",
    rest,
    value,
    firstLine: card.firstLine,
    lastLine: card.lastLine,
  }
}

/** Split the cards into the deck scope and one scope per `.subckt`, which may nest. */
function cardScopes(cards: readonly SpiceCard[]): CardScope[] {
  const deck: CardScope = { header: undefined, cards: [], endLine: -1 }
  const open: CardScope[] = [deck]
  const closed: CardScope[] = []
  for (const card of cards) {
    const keyword = card.words[0].toLowerCase()
    if (keyword === SUBCIRCUIT_CARD) {
      open.push({ header: card, cards: [], endLine: -1 })
      continue
    }
    const scope = open[open.length - 1]
    if (keyword !== SUBCIRCUIT_END_CARD) {
      scope.cards.push(card)
      continue
    }
    if (scope === deck)
      fail("converter_version", `SPICE line ${card.firstLine + 1}: stray .ends`)
    open.pop()
    closed.push({ ...scope, endLine: card.firstLine })
  }
  if (open.length > 1)
    fail("converter_version", `${open[1].header?.words[1]}: missing .ends`)
  return [deck, ...closed]
}

/** Parameters declared by `.param` cards in a scope, on top of `inherited`. */
function scopeParameters({
  cards,
  inherited,
}: {
  cards: readonly SpiceCard[]
  inherited: SpiceParameters
}): SpiceParameters {
  let parameters = inherited
  for (const card of cards) {
    if (card.words[0].toLowerCase() !== PARAMETER_CARD) continue
    parameters = withParameters({
      words: card.words.slice(1),
      inherited: parameters,
    })
  }
  return parameters
}

/** The elements of a scope; dot cards are skipped. */
function scopeElements({
  cards,
  parameters,
}: {
  cards: readonly SpiceCard[]
  parameters: SpiceParameters
}): SpiceElement[] {
  return cards
    .filter((card) => !card.words[0].startsWith("."))
    .map((card) => spiceElement({ card, parameters }))
}

/** Read one `.subckt` scope: its header ports and default parameters, then its cards. */
function subcircuit({
  scope,
  inherited,
}: {
  scope: CardScope
  inherited: SpiceParameters
}): SpiceSubcircuit {
  const header = scope.header?.words ?? []
  if (header.length < 2) fail("converter_version", "unnamed .subckt")
  const portsEnd = parametersStart({ words: header, start: 2 })
  const defaults = withParameters({ words: header.slice(portsEnd), inherited })
  const parameters = scopeParameters({
    cards: scope.cards,
    inherited: defaults,
  })
  return {
    name: header[1],
    ports: header.slice(2, portsEnd),
    elements: scopeElements({ cards: scope.cards, parameters }),
    parameters,
    firstLine: scope.header?.firstLine ?? 0,
    endLine: scope.endLine,
  }
}

/**
 * Read SPICE text with a small grammar: cards and words from `spiceCards`,
 * then R, L, C, K, V, I, E, F, G, H, B and X element cards, `.subckt`/`.ends`
 * definitions (which may nest) and `.param` values. Names keep their case;
 * compare them with `sameSpiceName`.
 */
export function parseSpiceNetlist(source: string): SpiceNetlist {
  const [deck, ...definitions] = cardScopes(spiceCards(source))
  const parameters = scopeParameters({ cards: deck.cards, inherited: {} })
  return {
    elements: scopeElements({ cards: deck.cards, parameters }),
    subcircuits: definitions.map((scope) =>
      subcircuit({ scope, inherited: parameters }),
    ),
    parameters,
    directives: deck.cards.filter(
      (card) =>
        card.words[0].startsWith(".") &&
        card.words[0].toLowerCase() !== PARAMETER_CARD,
    ),
  }
}

/**
 * The words of an element card in grammar order, so an edited element (for
 * example with renamed nodes) can be written back as one SPICE line.
 */
export function spiceElementWords(element: SpiceElement): string[] {
  const { name, nodes, form, controls, subcircuit, rest } = element
  const outputs = Math.min(nodes.length, OUTPUT_NODE_COUNT)
  if (element.letter === "X") return [name, ...nodes, subcircuit, ...rest]
  return [
    name,
    ...nodes.slice(0, outputs),
    ...form,
    ...nodes.slice(outputs),
    ...controls,
    ...rest,
  ]
}

/** SPICE names are case-insensitive. */
export function sameSpiceName(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase()
}
