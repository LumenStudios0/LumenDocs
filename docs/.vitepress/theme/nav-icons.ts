// Solid, single-colour glyphs in the style of a hosting-panel sidebar (PebbleHost-style):
// filled shapes, no outlines, no colour boxes — they inherit `currentColor`.
// 24×24 viewBox, rendered with fill-rule evenodd so inner cut-outs read as holes.
export const navIcons: Record<string, string> = {
  book: 'M4 4.5A2.5 2.5 0 0 1 6.5 2H20v15H6.5a1.5 1.5 0 0 0 0 3H20v2H6.5A2.5 2.5 0 0 1 4 19.5zM8 6v2h8V6z',
  puzzle: 'M10 3a2 2 0 0 1 4 0v1h5v5h-1a2 2 0 0 0 0 4h1v6h-6v-1a2 2 0 0 0-4 0v1H4v-5h1a2 2 0 0 0 0-4H4V4h6z',
  rocket: 'M12 1.5c3.2 2.2 5 6 5 10.5l2 3v5l-3.2-2.2H8.2L5 20v-5l2-3c0-4.5 1.8-8.3 5-10.5zM12 7.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM10 19.5h4L12 23z',
  check: 'M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20zm-1.2 13.6 6.3-6.3-1.4-1.4-4.9 4.9-2.4-2.4-1.4 1.4z',
  wrench: 'M21.7 6.3a5.5 5.5 0 0 1-7.2 5.3l-8.2 8.2a2.1 2.1 0 0 1-3-3l8.2-8.2A5.5 5.5 0 0 1 17.7 2.3l-3.4 3.4.6 2.8 2.8.6z',
  chart: 'M3 20h18v2H3zM5 12h3.5v7H5zm5.25-7h3.5v14h-3.5zM15.5 9H19v10h-3.5z',
  folder: 'M2 5.5A2.5 2.5 0 0 1 4.5 3h5l2 2.5h8A2.5 2.5 0 0 1 22 8v10.5a2.5 2.5 0 0 1-2.5 2.5h-15A2.5 2.5 0 0 1 2 18.5z',
  user: 'M12 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10zm-9 10a9 9 0 0 1 18 0z',
  flask: 'M8.5 2h7v2h-1.2v5.2l5.9 9.8A2 2 0 0 1 18.5 22h-13a2 2 0 0 1-1.7-3l5.9-9.8V4H8.5zM8 15l-2.4 4h12.8L16 15z',
  newspaper: 'M3 4h15v14.5a1.5 1.5 0 0 0 3 0V8h1v10.5a3.5 3.5 0 0 1-3.5 3.5H5a2 2 0 0 1-2-2zm3 3v5h6V7zm8 0v1.5h2V7zm0 3.5V12h2v-1.5zM6 14v1.5h10V14zm0 3v1.5h10V17z',
  tag: 'M2.5 3.5A1 1 0 0 1 3.5 2.5h7.6l10.4 10.4-8.6 8.6L2.5 11.1zM7.5 5.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  server: 'M3 3h18v7.5H3zm0 10.5h18V21H3zM6 5.75v2h2v-2zm0 10.5v2h2v-2zM11 5.75v2h7v-2zm0 10.5v2h7v-2z',
  comment: 'M4 3h16a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-8l-5 4v-4H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z',
  terminal: 'M2 4h20v16H2zm3.6 4.6L9 12l-3.4 3.4 1.4 1.4 4.8-4.8L7 7.2zM12 15v2h6v-2z',
  shield: 'M12 1.5 20.5 5v6c0 5.3-3.6 9.9-8.5 11.5C7.1 20.9 3.5 16.3 3.5 11V5z',
  ticket: 'M2 5.5h20v4.25a2.25 2.25 0 0 0 0 4.5v4.25H2v-4.25a2.25 2.25 0 0 0 0-4.5zM14.5 7.5v2h1.5v-2zm0 3.5v2h1.5v-2zm0 3.5v2h1.5v-2z',
  bookmark: 'M5 2h14v20l-7-4.5L5 22z',
  code: 'M8.3 5.3 1.6 12l6.7 6.7 1.4-1.4L4.4 12l5.3-5.3zm7.4 0-1.4 1.4 5.3 5.3-5.3 5.3 1.4 1.4 6.7-6.7z',
  exit: 'M3 3h10v2.5H5.5v13H13V21H3zm13.4 3.6L21.8 12l-5.4 5.4-1.8-1.8 2.3-2.3H9v-2.6h7.9l-2.3-2.3z',
}
