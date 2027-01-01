// The four aces: a large suit emblem with its own pale dragon winding over it. Original artwork for this app.
// The surrounding SVG supplies the gradient "c" in the suit's colour.
const INK = '#1b1a1e';
const GREY = '#a9a5a1';
const PALE = '#eceae7';
const W = '#ffffff';

const n = (v) => +v.toFixed(1);
const pt = ([x, y]) => `${n(x)} ${n(y)}`;
const add = (p, d, k) => [p[0] + d[0] * k, p[1] + d[1] * k];

// A spine is a start point followed by three points per cubic segment. at(t) gives the point, direction and normal.
function spine([start, ...rest]) {
  const segs = Array.from({ length: rest.length / 3 }, (_, i) => rest.slice(i * 3, i * 3 + 3));
  const at = (t) => {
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
  return at;
}

const steps = (count, from = 0, to = 1) => Array.from({ length: count }, (_, i) => from + ((to - from) * i) / (count - 1));

// The body: a ribbon that thickens from tail to neck, with a crest on one side, a ringed belly on the other
// and a row of diamond scales down the middle.
function body(points, width, side = 1) {
  const at = spine(points);
  const half = (t) => 0.8 + (width / 2) * Math.min(1, t * 1.6) ** 0.8;
  const edge = (k, t) => {
    const { pos, nor } = at(t);
    return add(pos, nor, k * half(t));
  };
  const line = (k, ts) => ts.map((t) => pt(edge(k, t))).join('L');
  const ts = steps(70);

  const crest = steps(17, 0.1, 0.9)
    .map((t) => {
      const { pos, dir, nor } = at(t);
      const base = add(pos, nor, side * half(t) * 0.8);
      const tip = add(add(base, nor, side * half(t) * 1.15), dir, -half(t) * 1.1);
      return `M${pt(add(base, dir, -2.6))}Q${pt(add(base, nor, side * half(t)))} ${pt(tip)}Q${pt(add(base, nor, side * 1.5))} ${pt(add(base, dir, 2.8))}Z`;
    })
    .join('');
  const rings = steps(30, 0.08, 0.97)
    .map((t) => `M${pt(edge(-side * 0.98, t))}L${pt(edge(-side * 0.3, t + 0.012))}`)
    .join('');
  const scales = steps(11, 0.16, 0.9)
    .map((t) => {
      const { pos, dir, nor } = at(t);
      const c = add(pos, nor, side * half(t) * 0.22);
      const r = half(t) * 0.5;
      return `M${pt(add(c, dir, r * 1.35))}L${pt(add(c, nor, r * 0.85))}L${pt(add(c, dir, -r * 1.35))}L${pt(add(c, nor, -r * 0.85))}Z`;
    })
    .join('');

  // tail plume: three long curling locks
  const tail = at(0);
  const plume = [-1, 0, 1]
    .map((k) => {
      const end = add(add(tail.pos, tail.dir, -15 + Math.abs(k) * 4), tail.nor, k * 9);
      const mid = add(add(tail.pos, tail.dir, -6), tail.nor, k * 10);
      return `<path d="M${pt(add(tail.pos, tail.dir, 5))}Q${pt(mid)} ${pt(end)}Q${pt(add(tail.pos, tail.dir, -4))} ${pt(add(tail.pos, tail.dir, 5))}Z" fill="${k ? PALE : 'url(#c)'}" stroke="${INK}" stroke-width=".6"/>`;
    })
    .join('');

  return `${plume}<path d="${crest}" fill="${GREY}"/>
<path d="M${line(1, ts)}L${line(-1, [...ts].reverse())}Z" fill="url(#s)" stroke="${INK}" stroke-width=".9" stroke-linejoin="round"/>
<path d="M${line(-side, ts)}L${line(-side * 0.3, [...ts].reverse())}Z" fill="${W}"/>
<path d="${rings}" stroke="${GREY}" stroke-width=".8"/>
<path d="${scales}" fill="url(#c)"/>`;
}

// A leg with three hooked claws, growing from the body.
const leg = (x, y, turn, flip = 1) => `<g transform="translate(${x} ${y}) rotate(${turn}) scale(${flip} 1)">
<path d="M0-4C6-4 10 0 14 5L10 8C7 4 4 3 0 4Z" fill="url(#s)" stroke="${INK}" stroke-width=".8"/>
<path d="M10 5C15 3 19 5 20 9C17 7 15 8 13 9C17 10 18 13 17 16C15 12 12 11 10 11C11 13 10 16 7 17C9 13 8 10 9 7Z" fill="${INK}"/></g>`;

// The head in profile, drawn facing right with its neck at 0,0. flip = -1 turns it to face left.
const head = (x, y, turn, { flip = 1, antlers = false, open = true } = {}) => {
  const horns = antlers
    ? `<path d="M2-9C-2-18-9-21-16-22M-7-19L-7-27M-1-14L-12-14M7-10C6-19 1-25-4-29M4-20L9-27" stroke="${INK}" stroke-width="2" fill="none" stroke-linecap="round"/>`
    : `<path d="M3-9C-3-19-12-23-22-21C-13-18-8-13-6-6ZM9-10C7-19 1-26-8-29C-2-23-1-16 0-10Z" fill="${INK}" stroke="${W}" stroke-width=".7"/>`;
  return `<g transform="translate(${x} ${y}) rotate(${turn}) scale(${flip} 1)">
<path d="M4-6C-6-14-16-10-24-14C-19-7-14-7-12-5C-18-4-22-1-27 1C-19 1-15 2-13 3C-17 6-19 10-23 13C-14 11-6 12 4 7Z" fill="url(#c)" stroke="${W}" stroke-width=".8"/>
${horns}
${open ? `<path d="M2 4C8 8 14 13 25 11C23 16 14 18 7 15C2 13-1 9-2 5Z" fill="url(#s)" stroke="${INK}" stroke-width=".9"/><path d="M6 6C12 9 17 9 22 9C17 13 10 12 6 6Z" fill="#c8102e"/>` : ''}
<path d="M-2-7C2-12 10-13 15-9C19-6 24-7 28-6C32-4 32 1 28 2C21 3 16 4 12 5C7 8 1 8-3 5Z" fill="url(#s)" stroke="${INK}" stroke-width=".9" stroke-linejoin="round"/>
<path d="M12 4.500l2 4l2-4.200l2.500 3.600l2-4" fill="${W}" stroke="${INK}" stroke-width=".5" stroke-linejoin="round"/>
<path d="M5-6C9-9 13-8 15-5C11-4 8-4 5-6Z" fill="${INK}"/><circle cx="10.500" cy="-5.800" r="1.100" fill="${W}"/>
<path d="M26-3.500q2-1 3 .5" stroke="${INK}" stroke-width="1" fill="none" stroke-linecap="round"/>
<path d="M25 0C34 1 37 9 31 14C27 17 28 22 33 23M19 2C23 10 18 14 20 20" stroke="${INK}" stroke-width=".9" fill="none" stroke-linecap="round"/></g>`;
};

const emblem = (d) => `<g transform="translate(56 68) scale(34 46)"><path d="${d}" fill="url(#c)"/><path d="${d}" transform="scale(.9)" fill="none" stroke="${W}" stroke-width=".018"/></g>`;

const blossom = (x, y, r, fill) =>
  [0, 72, 144, 216, 288].map((a) => `<circle cx="${n(x + r * Math.cos((a * Math.PI) / 180))}" cy="${n(y + r * Math.sin((a * Math.PI) / 180))}" r="${n(r * 0.7)}" fill="${fill}"/>`).join('') +
  `<circle cx="${x}" cy="${y}" r="${n(r * 0.45)}" fill="${W}"/>`;

const cloud = (x, y, k = 1) => `<path transform="translate(${x} ${y}) scale(${k} ${Math.abs(k)})" d="M0 10C3 2 12 2 14 7C16-2 30-2 30 8C36 4 42 8 40 14C34 11 30 13 28 16C22 12 16 13 14 17C10 12 5 12 0 10Z" fill="${PALE}" stroke="${GREY}" stroke-width=".7"/>`;

const DRAGONS = {
  // Hearts: a wingless serpent with antlers, looping through the heart.
  H: () => `${cloud(2, 112)}${blossom(82, 14, 3, 'url(#c)')}${blossom(72, 7, 2, GREY)}${blossom(14, 66, 2.400, 'url(#c)')}
${body([[22, 118], [36, 138], [82, 130], [80, 108], [78, 86], [28, 100], [28, 76], [28, 54], [80, 74], [76, 50], [74, 38], [62, 32], [52, 36]], 17, 1)}
${leg(66, 97, -40)}${leg(35, 66, 150)}
${head(52, 36, 8, { flip: -1, antlers: true })}
<circle cx="19" cy="97" r="6" fill="${W}" stroke="${GREY}" stroke-width="1"/><circle cx="19" cy="97" r="3" fill="url(#c)"/>`,

  // Spades: wings spread wide behind a rearing neck.
  S: () => {
    const wing = `<path d="M52 72C44 50 30 40 4 38C12 44 15 50 13 57C21 55 25 59 24 66C32 63 37 68 37 76C43 73 49 76 51 84Z" fill="url(#s)" stroke="${INK}" stroke-width=".9" stroke-linejoin="round"/>
<path d="M50 74C42 58 30 48 14 44C24 52 28 56 24 66C34 62 40 68 37 76C43 73 47 75 51 80Z" fill="url(#c)"/>
<path d="M52 72C44 50 30 40 4 38M48 62L13 57M50 68L24 66M51 74L37 76" stroke="${INK}" stroke-width="1.100" fill="none" stroke-linecap="round"/><path d="M4 38l-1-6l6 5Z" fill="${INK}"/>`;
    const wings = `<g transform="translate(14.500 24) scale(.76)">${wing}<g transform="translate(104 0) scale(-1 1)">${wing}</g></g>`;
    return [wings, `${blossom(13, 106, 2.400, GREY)}${blossom(84, 118, 2.800, 'url(#c)')}
${body([[16, 110], [12, 138], [58, 136], [62, 112], [66, 92], [44, 90], [52, 72], [60, 56], [74, 46], [62, 32]], 18, -1)}
${leg(52, 100, 120)}${leg(60, 98, 60)}
${head(62, 32, -12, { flip: -1 })}`];
  },

  // Diamonds: rearing out of curling flames.
  D: () => {
    const flame = (x, y, k, fill) => `<path transform="translate(${x} ${y}) scale(${k} ${Math.abs(k)})" d="M0 0C-14-6-16-22-6-32C-8-24-4-20 0-20C-6-30 0-42 12-46C6-38 8-32 14-28C22-22 22-8 12-2C16-10 12-14 8-14C12-6 6 0 0 0Z" fill="${fill}" stroke="${W}" stroke-width=".8"/>`;
    return `${flame(20, 126, 1.1, 'url(#c)')}${flame(76, 130, -1, GREY)}${flame(22, 130, 0.7, PALE)}
${body([[80, 120], [60, 140], [28, 118], [48, 100], [70, 82], [92, 72], [80, 52], [72, 36], [52, 30], [48, 44]], 19, 1)}
${leg(46, 104, 130)}${leg(82, 68, 20)}
${head(48, 44, 20, { flip: -1 })}
${flame(24, 68, 0.55, GREY)}${flame(20, 72, 0.38, 'url(#c)')}`;
  },

  // Clubs: coiled round a pearl, looking back at it.
  C: () => `${cloud(52, 6, 0.9)}${cloud(40, 116, -0.9)}${blossom(84, 120, 2.600, 'url(#c)')}
${body([[44, 82], [40, 100], [70, 108], [76, 86], [84, 60], [54, 40], [32, 54], [6, 72], [16, 116], [48, 122], [76, 128], [94, 104], [82, 74], [76, 58], [68, 50], [56, 52]], 15, 1)}
${leg(22, 104, 110)}${leg(83, 104, 10)}
${head(56, 52, 28, { flip: -1, open: false })}
<circle cx="55" cy="84" r="9" fill="${W}" stroke="${INK}" stroke-width=".9"/><path d="M50 84a5 5 0 1 0 5-5a3.500 3.500 0 1 0 0 7" stroke="url(#c)" stroke-width="1.800" fill="none" stroke-linecap="round"/>`,
};

// Each dragon is mirrored and drawn a little smaller, which keeps its head clear of the rank in the top-left corner.
// A dragon may return [behind, dragon]; the first part (wings) is not mirrored.
export const dragonAce = (suit, shape) => {
  const art = DRAGONS[suit]();
  const [behind, dragon] = Array.isArray(art) ? art : ['', art];
  return `<defs><linearGradient id="s" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${W}"/><stop offset="1" stop-color="#c9c5c1"/></linearGradient></defs>
${emblem(shape)}${behind}<g transform="translate(98 6.800) scale(-.9 .9)">${dragon}</g>`;
};
