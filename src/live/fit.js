const GAP = 16, TEXT = 116, EDGE = 26 // px: between cards, and what a card has under its board and beside it
const SMALLEST = 130 // px of a board that can still be read across a table

// How to show n boards in width x height px without scrolling: { columns, side }, as big as possible, or null if they would be too small.
export function fitBoards(n, width, height) {
  let best = null
  for (let columns = 1; columns <= n; columns++) {
    const rows = Math.ceil(n / columns)
    const side = Math.floor(Math.min((width - GAP * (columns - 1)) / columns - EDGE, (height - GAP * (rows - 1)) / rows - TEXT))
    if (side >= SMALLEST && side > (best?.side ?? 0)) best = { columns, side }
  }
  return best
}
