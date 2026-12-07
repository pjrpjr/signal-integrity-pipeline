/** ngspice scale suffixes, case-insensitive. The three-letter ones are checked first. */
const SCALE_SUFFIXES: readonly (readonly [suffix: string, scale: number])[] = [
  ["meg", 1e6],
  /** One mil is a thousandth of an inch, in meters. */
  ["mil", 25.4e-6],
  ["t", 1e12],
  ["g", 1e9],
  ["k", 1e3],
  ["m", 1e-3],
  ["u", 1e-6],
  ["n", 1e-9],
  ["p", 1e-12],
  ["f", 1e-15],
  ["a", 1e-18],
]

/** True for the ASCII digits 0-9. */
function isDigit(character: string): boolean {
  return character >= "0" && character <= "9"
}

/** True for ASCII letters, which ngspice ignores as units after a number. */
function isLetter(character: string): boolean {
  const lower = character.toLowerCase()
  return lower >= "a" && lower <= "z"
}

/** Length of the run of digits at `start`. */
function digitRun({ text, start }: { text: string; start: number }): number {
  let end = start
  while (end < text.length && isDigit(text[end])) end++
  return end - start
}

/** Length of the leading `[+-]digits[.digits][e[+-]digits]` number, or 0 when there is none. */
function mantissaLength(text: string): number {
  let end = 0
  if (text[end] === "+" || text[end] === "-") end++
  const whole = digitRun({ text, start: end })
  end += whole
  let fraction = 0
  if (text[end] === ".") {
    fraction = digitRun({ text, start: end + 1 })
    end += 1 + fraction
  }
  if (whole + fraction === 0) return 0
  if (text[end] !== "e" && text[end] !== "E") return end
  let exponentStart = end + 1
  if (text[exponentStart] === "+" || text[exponentStart] === "-")
    exponentStart++
  const exponent = digitRun({ text, start: exponentStart })
  if (exponent === 0) return end
  return exponentStart + exponent
}

/** The scale of a leading ngspice suffix such as `n` or `meg`, and how many characters it uses. */
function scaleSuffix(text: string): { scale: number; length: number } {
  const lower = text.toLowerCase()
  for (const [suffix, scale] of SCALE_SUFFIXES) {
    if (lower.startsWith(suffix)) return { scale, length: suffix.length }
  }
  return { scale: 1, length: 0 }
}

/**
 * Read an ngspice number such as `1.2n`, `4meg`, `10pF` or `-3e-2`: a decimal
 * number, an optional scale suffix and optional unit letters, which ngspice
 * ignores. Like ngspice, `1F` is one femtofarad's worth of `f`, not one farad.
 * Returns undefined for anything else, such as a `{}` expression or a node name.
 */
export function spiceNumber(word: string): number | undefined {
  const length = mantissaLength(word)
  if (length === 0) return undefined
  const rest = word.slice(length)
  const { scale, length: suffixLength } = scaleSuffix(rest)
  const unit = rest.slice(suffixLength)
  for (const character of unit) {
    if (!isLetter(character)) return undefined
  }
  return Number(word.slice(0, length)) * scale
}
