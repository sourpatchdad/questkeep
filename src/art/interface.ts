import { PixelBuffer, drawGrid, hex } from './buffer.ts';

/** Small pixel marks used inside the interface. */
const mark = (w: number, h: number, inks: Record<string, string>, rows: string[]) => {
  const b = new PixelBuffer(w, h);
  drawGrid(b, { x: 0, y: 0, rows }, inks);
  return b;
};

export const coin = () => mark(10, 10, { k: '#7a4a12', g: '#c98a22', G: '#eab54a', Y: '#fbe08f' }, [
  '...kkkk...', '..kYYGGk..', '.kYGGGGgk.', 'kYGGYkGGgk', 'kYGYGkGGgk', 'kGGYGkGGgk', 'kGGYkkGGgk', '.kGGGGggk.', '..kGgggk..', '...kkkk...',
]);

/** The app mark: a small keep with its lamp lit. */
export const keep = () => mark(18, 20, { k: '#1c3327', f: '#2f6a49', F: '#4d8f62', s: '#8f9088', S: '#c6c1ad', d: '#66676a', y: '#f7cd66', Y: '#fff0b0', r: '#c9553f', R: '#e58463', p: '#5a3b2b' }, [
  '.........p........', '.........pRRrr....', '.........pRRRrrr..', '.........pRrr.....', '.........p........', '..kkk...kkk..kkk..', '..kSkkkkkSkkkkskk.', '..kSSSSSSSSsssddk.', '..kkSSSSSsssssdkk.',
  '...kSSSkkksssdk...', '...kSSkyYyksssk...', '...kSSkyYykssdk...', '...kSSkyyykssdk...', '...kSSkkkkkssdk...', '...kSSSSSssssdk...', '...kSSSkkkkssdk...', '..kkSSkFfffksdkk..', '.kFkSSkFfffksdkFk.', 'kFFfkSkFfffkdkFffk', 'kkkkkkkkkkkkkkkkkk',
]);

/** Three by five numerals for scores that pop up in the world. */
const GLYPHS: Record<string, string[]> = {
  '0': ['###', '#.#', '#.#', '#.#', '###'], '1': ['.#.', '##.', '.#.', '.#.', '###'], '2': ['###', '..#', '###', '#..', '###'],
  '3': ['###', '..#', '.##', '..#', '###'], '4': ['#.#', '#.#', '###', '..#', '..#'], '5': ['###', '#..', '###', '..#', '###'],
  '6': ['###', '#..', '###', '#.#', '###'], '7': ['###', '..#', '.#.', '.#.', '.#.'], '8': ['###', '#.#', '###', '#.#', '###'],
  '9': ['###', '#.#', '###', '..#', '###'], '+': ['...', '.#.', '###', '.#.', '...'],
};

export function scoreTag(amount: number): PixelBuffer {
  const text = `+${amount}`;
  const b = new PixelBuffer(text.length * 4 + 14, 12);
  [...text].forEach((ch, i) => GLYPHS[ch]!.forEach((row, y) => [...row].forEach((c, x) => { if (c === '#') b.set(1 + i * 4 + x, 3 + y, hex('#fff6d8')); })));
  b.outline(0.95);
  b.blit(coin(), text.length * 4 + 3, 1);
  return b;
}
