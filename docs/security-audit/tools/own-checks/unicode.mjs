// Finds invisible and bidirectional characters, which can hide text from a person but not from a model.
const RANGES = [
  [0x0000, 0x0008, 'control'], [0x000b, 0x001f, 'control'], [0x007f, 0x009f, 'control'],
  [0x00ad, 0x00ad, 'invisible'], [0x034f, 0x034f, 'invisible'], [0x061c, 0x061c, 'bidirectional'],
  [0x115f, 0x1160, 'invisible'], [0x17b4, 0x17b5, 'invisible'], [0x180b, 0x180f, 'invisible'],
  [0x200b, 0x200d, 'invisible'], [0x200e, 0x200f, 'bidirectional'], [0x2028, 0x2029, 'invisible'],
  [0x202a, 0x202e, 'bidirectional'], [0x2060, 0x2065, 'invisible'], [0x2066, 0x2069, 'bidirectional'],
  [0x206a, 0x206f, 'invisible'], [0x3164, 0x3164, 'invisible'], [0xfe00, 0xfe0f, 'variation selector'],
  [0xfeff, 0xfeff, 'invisible'], [0xffa0, 0xffa0, 'invisible'], [0xfff9, 0xfffb, 'invisible'],
  [0xe0000, 0xe007f, 'tag character'], [0xe0100, 0xe01ef, 'variation selector'],
];

export function findHidden(text) {
  const hits = [];
  text.split('\n').forEach((raw, index) => {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    let column = 0;
    for (const char of line) {
      column += 1;
      const code = char.codePointAt(0);
      const range = RANGES.find(([from, to]) => code >= from && code <= to);
      if (range) {
        const codepoint = `U+${code.toString(16).toUpperCase().padStart(4, '0')}`;
        hits.push({ line: index + 1, column, codepoint, type: range[2] });
      }
    }
  });
  return hits;
}
