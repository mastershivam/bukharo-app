// The four aces: a dragon coiled into the shape of its suit, drawn as pale engraving on a dark card, with a ruled
// frame and corner scrollwork. Original artwork for this app.
const BG = '#0c0f18';

// Engraving inks, darkest to lightest: warm pewter for the black suits, copper red for the red ones.
const INKS = {
  black: { deep: '#1d1b19', mid: '#5d5644', line: '#b4a785', light: '#ecdfbb' },
  red: { deep: '#240a10', mid: '#7c2531', line: '#e0666c', light: '#ffc0b4' },
};

const n = (v) => +v.toFixed(2);
const pt = ([x, y]) => `${n(x)} ${n(y)}`;
const add = (p, d, k) => [p[0] + d[0] * k, p[1] + d[1] * k];
const steps = (count, from = 0, to = 1) => Array.from({ length: count }, (_, i) => from + ((to - from) * i) / (count - 1));

// A spine is a start point followed by three points per cubic segment. at(t) gives the point, direction and normal.
function spine([start, ...rest]) {
  const segs = Array.from({ length: rest.length / 3 }, (_, i) => rest.slice(i * 3, i * 3 + 3));
  return (t) => {
    const i = Math.min(segs.length - 1, Math.floor(t * segs.length));
    const u = t * segs.length - i;
    const p = [i ? segs[i - 1][2] : start, ...segs[i]];
    const v = 1 - u;
    const pos = [0, 1].map((k) => v ** 3 * p[0][k] + 3 * v * v * u * p[1][k] + 3 * v * u * u * p[2][k] + u ** 3 * p[3][k]);
    const d = [0, 1].map((k) => 3 * v * v * (p[1][k] - p[0][k]) + 6 * v * u * (p[2][k] - p[1][k]) + 3 * u * u * (p[3][k] - p[2][k]));
    const len = Math.hypot(...d) || 1;
    const dir = [d[0] / len, d[1] / len];
    return { pos, dir, nor: [-dir[1], dir[0]] };
  };
}

// The body: a tapering coil covered tail to neck in overlapping scales, with belly plates on the inside of the coil
// and a ridge of curved spines on the outside.
function body(points, width, ink) {
  const at = spine(points);
  const half = (t) => 0.5 + (width / 2) * Math.min(1, t * 1.8) ** 0.75;
  const edge = (k, t) => add(at(t).pos, at(t).nor, k * half(t));
  const line = (k, ts) => ts.map((t) => pt(edge(k, t))).join('L');
  const ts = steps(110);
  // which side faces out: the one further from the middle of the card
  const far = (k) => steps(12, 0.1, 0.8).reduce((s, t) => s + Math.hypot(edge(k, t)[0] - 46, edge(k, t)[1] - 66), 0);
  const out = far(1) > far(-1) ? 1 : -1;

  const ridge = steps(34, 0.06, 0.96)
    .map((t) => {
      const { pos, dir, nor } = at(t);
      const base = add(pos, nor, out * half(t) * 0.85);
      const tip = add(add(base, nor, out * half(t) * 0.75), dir, -half(t) * 0.8);
      return `M${pt(add(base, dir, -1.3))}Q${pt(add(base, nor, out * half(t) * 0.7))} ${pt(tip)}Q${pt(add(base, nor, out * 0.8))} ${pt(add(base, dir, 1.4))}Z`;
    })
    .join('');

  let scales = '';
  const count = 58;
  for (let i = 0; i < count; i++) {
    const t = 0.02 + (0.96 * i) / (count - 1);
    const { pos, dir, nor } = at(t);
    const h = half(t);
    const across = i % 2 ? [-0.3, 0.12, 0.54] : [-0.5, -0.08, 0.33, 0.75];
    for (const a of across) {
      const k = a * out;
      const c = add(pos, nor, k * h);
      const r = h * 0.24;
      const fill = a > 0.45 ? ink.deep : a < -0.2 ? ink.line : ink.mid;
      scales += `<path d="M${pt(add(c, nor, r))}Q${pt(add(add(c, dir, -r * 2.1), nor, r * 0.7))} ${pt(add(c, dir, -r * 1.7))}Q${pt(add(add(c, dir, -r * 2.1), nor, -r * 0.7))} ${pt(add(c, nor, -r))}Z" fill="${fill}" stroke="${ink.light}" stroke-width=".28"/>`;
    }
  }
  const belly = steps(52, 0.05, 0.98)
    .map((t) => `M${pt(edge(-out, t))}Q${pt(add(edge(-out * 0.75, t), at(t).dir, 1.2))} ${pt(edge(-out * 0.52, t))}`)
    .join('');

  return `<path d="${ridge}" fill="${ink.line}" stroke="${BG}" stroke-width=".35"/>
<path d="M${line(1, ts)}L${line(-1, [...ts].reverse())}Z" fill="${ink.mid}" stroke="${BG}" stroke-width="2.2"/>
<path d="M${line(-out, ts)}L${line(-out * 0.52, [...ts].reverse())}Z" fill="${ink.light}"/>
<path d="${belly}" stroke="${ink.deep}" stroke-width=".45" fill="none"/>
${scales}
<path d="M${line(1, ts)}M${line(-1, ts)}" stroke="${ink.light}" stroke-width=".55" fill="none"/>`;
}

// A folded wing: ribs fanning from a shoulder, with scalloped membrane and fine hatching between them.
function wing([sx, sy], tips, ink) {
  let out = '';
  for (let i = 0; i < tips.length - 1; i++) {
    const a = tips[i];
    const b = tips[i + 1];
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const sag = [mid[0] + (sx - mid[0]) * 0.22, mid[1] + (sy - mid[1]) * 0.22];
    out += `<path d="M${sx} ${sy}L${pt(a)}Q${pt(sag)} ${pt(b)}Z" fill="${i % 2 ? ink.mid : ink.deep}" stroke="${ink.line}" stroke-width=".5"/>`;
    for (const u of [0.25, 0.5, 0.75]) {
      const e = [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
      out += `<path d="M${pt([sx + (e[0] - sx) * 0.3, sy + (e[1] - sy) * 0.3])}L${pt([sx + (e[0] - sx) * 0.82, sy + (e[1] - sy) * 0.82])}" stroke="${ink.line}" stroke-width=".25"/>`;
    }
  }
  return out + tips.map((t) => `<path d="M${sx} ${sy}Q${pt([(sx + t[0]) / 2, (sy + t[1]) / 2 - 3])} ${pt(t)}" stroke="${ink.light}" stroke-width=".9" fill="none" stroke-linecap="round"/>`).join('');
}

// Each dragon wears its own crown: antlers, long swept blades, curled ram horns, or a fan of short spikes.
const HORNS = {
  H: (ink) => `<path d="M3-9C-5-18-14-20-27-18M-9-18L-13-29M-17-19L-26-27M10-11C8-22 1-30-9-34M4-24L9-34M-3-31L-5-39" stroke="${BG}" stroke-width="4.200" fill="none" stroke-linecap="round"/>
<path d="M3-9C-5-18-14-20-27-18M-9-18L-13-29M-17-19L-26-27M10-11C8-22 1-30-9-34M4-24L9-34M-3-31L-5-39" stroke="${ink.light}" stroke-width="2.200" fill="none" stroke-linecap="round"/>`,
  S: (ink, edge) => `<path d="M3-10C-6-18-16-20-30-18C-18-26-3-22 9-12ZM10-12C4-22 5-29-6-34C8-33 15-24 17-11ZM1-8C-7-12-15-11-22-8C-14-16-2-15 5-11Z" fill="${ink.line}" ${edge}/>
<path d="M3-12C-5-18-14-21-24-19M12-14C8-22 6-28 0-31" stroke="${ink.deep}" stroke-width=".45" fill="none"/>`,
  D: (ink, edge) => `<path d="M-2-6L-26-22L-6-13L-18-31L1-15L-4-36L9-15L12-33L16-11Z" fill="${ink.line}" ${edge}/>
<path d="M0-9L-20-20M2-12L-14-27M5-13L-2-31M10-13L11-28" stroke="${ink.deep}" stroke-width=".5"/>`,
  C: (ink, edge) => `<path d="M14-11C14-27-2-35-14-28C-25-21-23-5-11-5C-3-5-1-14-7-16C-11-17-14-13-11-11C-17-11-18-21-10-24C-1-28 5-19 4-9Z" fill="${ink.line}" ${edge}/>
<path d="M10-19l-6 3M5-26l-4 5M-3-30l-1 6M-12-28l3 5M-19-21l6 2M-19-12l6-2" stroke="${ink.deep}" stroke-width=".7" stroke-linecap="round"/>`,
};

// The head in profile, facing right, neck at 0,0: crown of horns, frilled jaw, heavy brow, slit eye, open fanged jaws.
const head = (x, y, turn, scale, ink, suit) => {
  const edge = `stroke="${BG}" stroke-width=".9" stroke-linejoin="round"`;
  return `<g transform="translate(${x} ${y}) rotate(${turn}) scale(${scale})">
<path d="M4-9C-4-14-12-11-24-16L-16-8L-28-7L-16-2L-27 4L-13 4L-20 12L-7 9L-10 18L3 10Z" fill="${ink.mid}" ${edge}/>
<path d="M2-7L-22-14M0-3L-25-6M0 2L-24 3M1 6L-16 11M3 8L-8 16" stroke="${ink.light}" stroke-width=".4"/>
${HORNS[suit](ink, edge)}
<path d="M3 2L34-3L29 13L9 10Z" fill="${BG}"/>
<path d="M-3 4L9 8C15 10 22 11 31 9L34 6L31 13C24 18 12 19 4 15L-4 10Z" fill="url(#h)" ${edge}/>
<path d="M4 15L2 20L8 16.500L9 22L13 17L17 20L18 16" fill="${ink.mid}" ${edge}/>
<path d="M12 9C18 5 22 8 28 5L35 2M28 5L34 8" stroke="${ink.light}" stroke-width=".8" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
<path d="M13 10.500l2.500-5.500l1.500 6M19 11l2-4l1 4M23 11l3-7l1 7M29 9.500l3-6v6" fill="${ink.light}" stroke="${BG}" stroke-width=".4"/>
<path d="M-5-7C-1-13 7-15 13-12L19-9C24-8 28-9 32-11C37-11 40-6 38 1C37-3 35-4 33-3C27-1 20 0 13 2L6 4L-4 6Z" fill="url(#h)" ${edge}/>
<path d="${[[-1, -4], [3, -2], [-1, 1], [3, 3], [7, 0], [11, -1.500], [1, -7], [19, -3], [23, -4], [27, -5], [2, 9], [6, 11], [10, 12.500], [15, 13.500], [20, 13], [25, 11.500], [16, -9], [21, -8], [26, -7.500]].map(([a, b]) => `M${a} ${b - 1.800}q2.600 1.800 0 3.600`).join('')}" stroke="${ink.deep}" stroke-width=".5" fill="none"/>
<path d="M-4-6C0-12 7-13.500 13-11M20-8C25-7 29-9 33-10M-2 5L9 9M10 10C18 13 25 12 31 10" stroke="${ink.light}" stroke-width=".6" fill="none" stroke-linecap="round"/>
<path d="M33-1.500C32 3 31 7 27.500 9C29 5 29 2 28.500-.5ZM23 0C22.500 3 21.500 6 19.500 7C20 4 19.500 2 19 .8ZM15 1.500L13.500 5L11.500 2.500Z" fill="${ink.light}" stroke="${BG}" stroke-width=".4"/>
<path d="M7-4.500L18-5C16-1 11-.5 7-4.500Z" fill="${ink.light}" stroke="${BG}" stroke-width=".7"/><path d="M13-5.300L12.400-1.500" stroke="${BG}" stroke-width="1.300" stroke-linecap="round"/>
<path d="M-2-13C6-12 14-9 22-4C14-5 8-6 3-7Z" fill="${ink.light}" ${edge}/>
<path d="M22-7.500l3-3.500l1 3.500l3.500-3l.5 3M34-9l3-4l0 5" fill="${ink.line}" stroke="${BG}" stroke-width=".4"/>
<path d="M33-7q2.500 0 3 2.500M19-5.500l9-1M-1 1C4-1 8 1 11 0M0-3l4 .5M21-2.500l4-.5M25-3.500l4-1" stroke="${ink.deep}" stroke-width=".65" fill="none" stroke-linecap="round"/>
<path d="M34 0C41 5 39 15 30 20M27 12C28 20 22 25 14 26" stroke="${ink.light}" stroke-width=".55" fill="none" stroke-linecap="round"/></g>`;
};

// Scrollwork for a corner, drawn for the top right and turned for the others.
const flourish = (turn, ink) =>
  `<g transform="${turn}"><path d="M62 7H85V30C83 25 78 25 78 29C78 32 82 32 82 29.500M85 22C80 22 77 19 78 15C79 11 84 12 83 16C82.500 18 80 17.500 80.500 15.500M62 7C67 9 67 14 71 15C75 16 77 13 75 10.500C73 9 71 11 72.500 12.500M71 15C70 19 73 22 76 21" stroke="${ink.line}" stroke-width=".8" fill="none" stroke-linecap="round"/>
<path d="M85 7C79 7 74 9 73 7.500C77 12 80 10 81 12C82 15 80 19 85 26C83 19 85 13 85 7Z" fill="${ink.mid}" stroke="${ink.line}" stroke-width=".4"/></g>`;

const frame = (ink) => `<rect x="4" y="4" width="84" height="124" fill="none" stroke="${ink.mid}" stroke-width="1.2"/><rect x="7" y="7" width="78" height="118" fill="none" stroke="${ink.mid}" stroke-width=".4"/>
${flourish('', ink)}${flourish('translate(92 132) scale(-1 -1)', ink)}${flourish('translate(0 132) scale(1 -1)', ink)}`;

// The filigree foot under each suit, where the spade and club have their stems.
const foot = (ink) => `<path d="M46 100C47 108 51 112 58 117C63 120 65 121 66 123H26C27 121 29 120 34 117C41 112 45 108 46 100Z" fill="${ink.mid}" stroke="${ink.line}" stroke-width=".7"/>
<path d="M46 104C46 110 38 112 38 117C38 120 42 120 42 117.500M46 104C46 110 54 112 54 117C54 120 50 120 50 117.500M31 121C33 117 37 118 36 121M61 121C59 117 55 118 56 121" stroke="${ink.light}" stroke-width=".6" fill="none" stroke-linecap="round"/>
<path d="M46 113l3 4.500l-3 4.500l-3-4.500Z" fill="${ink.light}"/>`;

// Each coil runs along the inside of its suit outline, in suit units (-1..1), then turns in towards the head.
const DRAGONS = {
  H: {
    coil: [[0, 0.98], [-0.55, 0.6], [-0.86, 0.2], [-0.86, -0.34], [-0.86, -0.88], [-0.16, -0.94], [0, -0.52], [0.16, -0.94], [0.86, -0.88], [0.86, -0.34], [0.86, 0.14], [0.54, 0.44], [0.14, 0.44], [-0.3, 0.44], [-0.5, 0.06], [-0.3, -0.18]],
    wing: [[-0.1, -0.3], [[0.95, -0.55], [0.9, -0.05], [0.62, 0.35], [0.28, 0.65], [0, 0.95]]],
    head: [-0.3, -0.18, -8],
  },
  S: {
    coil: [[0.02, 0.62], [-0.3, 0.86], [-0.86, 0.72], [-0.86, 0.26], [-0.86, -0.22], [-0.24, -0.46], [0, -0.92], [0.22, -0.48], [0.86, -0.18], [0.86, 0.28], [0.86, 0.72], [0.36, 0.84], [0.04, 0.48], [-0.24, 0.24], [-0.46, 0.2], [-0.38, -0.08]],
    wing: [[-0.15, -0.15], [[-0.98, 0.1], [-0.92, 0.48], [-0.62, 0.74], [-0.25, 0.72], [0, 0.45]]],
    head: [-0.38, -0.08, -14],
  },
  D: {
    coil: [[0.05, 1.02], [-0.25, 0.62], [-0.52, 0.3], [-0.78, 0], [-0.52, -0.3], [-0.24, -0.62], [0, -0.96], [0.24, -0.62], [0.52, -0.3], [0.78, 0], [0.54, 0.28], [0.28, 0.56], [0.02, 0.5], [-0.3, 0.42], [-0.44, 0.14], [-0.34, -0.1]],
    wing: [[-0.1, -0.2], [[0.75, 0], [0.5, 0.35], [0.24, 0.66], [0, 0.98], [-0.35, 0.45]]],
    head: [-0.34, -0.1, -10],
  },
  C: {
    coil: [[0.08, 0.7], [-0.25, 0.36], [-0.86, 0.72], [-0.78, 0.18], [-0.72, -0.14], [-0.3, -0.06], [-0.3, -0.36], [-0.5, -0.66], [-0.28, -0.92], [0, -0.9], [0.4, -0.9], [0.56, -0.52], [0.3, -0.3], [0.5, -0.12], [0.86, -0.1], [0.78, 0.28], [0.7, 0.68], [0.26, 0.6], [0.06, 0.32], [-0.14, 0.1], [-0.4, 0.14], [-0.36, -0.06]],
    wing: [[0, 0], [[-0.9, 0.1], [-0.6, 0.5], [-0.15, 0.55], [0.15, 0.92], [0.45, 0.5], [0.9, 0.2]]],
    head: [-0.36, -0.06, -16],
  },
};

const map = ([u, v]) => [46 + u * 33, 62 + v * 43];

export const dragonAce = (suit, shape) => {
  const ink = suit === 'H' || suit === 'D' ? INKS.red : INKS.black;
  const d = DRAGONS[suit];
  const [hu, hv, turn] = d.head;
  const [hx, hy] = map([hu, hv]);
  return `<defs><linearGradient id="h" x1="0" y1="0" x2=".3" y2="1"><stop offset="0" stop-color="${ink.light}"/><stop offset=".55" stop-color="${ink.line}"/><stop offset="1" stop-color="${ink.mid}"/></linearGradient></defs>
<rect width="92" height="132" fill="${BG}"/>${frame(ink)}
<path d="${shape}" transform="translate(46 62) scale(40 50)" fill="${ink.deep}" stroke="${ink.line}" stroke-width=".018"/>
${suit === 'H' || suit === 'D' ? '' : foot(ink)}
${wing(map(d.wing[0]), d.wing[1].map(map), ink)}
${body(d.coil.map(map), 17, ink)}
${head(hx, hy, turn, 0.82, ink, suit)}`;
};
