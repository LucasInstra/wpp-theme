// Tailwind v4 emits its rules inside `@layer`. CSS without a layer always wins over
// layered CSS, so on a page like WhatsApp Web (whose own stylesheets are unlayered)
// every layered utility loses. Unwrap the layer blocks before injecting, keeping the
// original order: theme, base, utilities.
//
// The scanner skips strings and comments, so a `{` inside `content: "{"` or an
// `@layer` mentioned in a comment can never corrupt the output.

function skipComment(css: string, start: number): number {
  const end = css.indexOf('*/', start + 2)
  return end === -1 ? css.length : end + 2
}

function skipString(css: string, start: number): number {
  const quote = css[start]
  let i = start + 1
  while (i < css.length) {
    if (css[i] === '\\') {
      i += 2
      continue
    }
    if (css[i] === quote) return i + 1
    i += 1
  }
  return css.length
}

function isIdentChar(char: string): boolean {
  return /[A-Za-z0-9_-]/.test(char)
}

function findLayerStart(css: string, from: number): number {
  let i = from
  while (i < css.length) {
    if (css.startsWith('/*', i)) {
      i = skipComment(css, i)
      continue
    }
    const char = css[i]
    if (char === '"' || char === "'" || char === '`') {
      i = skipString(css, i)
      continue
    }
    if (css.startsWith('@layer', i) && !isIdentChar(css[i + 6] ?? '')) {
      return i
    }
    i += 1
  }
  return -1
}

function findBlockDelimiter(css: string, from: number): { brace: number; semicolon: number } {
  let i = from
  while (i < css.length) {
    if (css.startsWith('/*', i)) {
      i = skipComment(css, i)
      continue
    }
    const char = css[i]
    if (char === '"' || char === "'" || char === '`') {
      i = skipString(css, i)
      continue
    }
    if (char === '{') return { brace: i, semicolon: -1 }
    if (char === ';') return { brace: -1, semicolon: i }
    i += 1
  }
  return { brace: -1, semicolon: -1 }
}

function findBlockEnd(css: string, brace: number): number {
  let depth = 1
  let i = brace + 1
  while (i < css.length && depth > 0) {
    if (css.startsWith('/*', i)) {
      i = skipComment(css, i)
      continue
    }
    const char = css[i]
    if (char === '"' || char === "'" || char === '`') {
      i = skipString(css, i)
      continue
    }
    if (char === '{') depth += 1
    else if (char === '}') depth -= 1
    i += 1
  }
  return i
}

export function stripLayers(css: string): string {
  let out = ''
  let index = 0

  while (index < css.length) {
    const start = findLayerStart(css, index)
    if (start === -1) {
      out += css.slice(index)
      break
    }

    out += css.slice(index, start)

    const { brace, semicolon } = findBlockDelimiter(css, start + '@layer'.length)

    if (brace === -1) {
      // `@layer a, b;` order declaration: drop it.
      index = semicolon === -1 ? css.length : semicolon + 1
      continue
    }

    const end = findBlockEnd(css, brace)
    out += stripLayers(css.slice(brace + 1, end - 1))
    index = end
  }

  return out
}
