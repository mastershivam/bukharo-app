// The four aces: a white card with a ruled frame and corner scrollwork, and a large suit filled with engraved
// ornament (pinstripes, volutes and leaves, mirrored left to right). Original artwork for this app.
const W = '#ffffff';
const INKS = { black: '#131216', red: '#b90f2b' };

const n = (v) => +v.toFixed(2);
const pt = ([x, y]) => `${n(x)} ${n(y)}`;
const steps = (count) => Array.from({ length: count }, (_, i) => i / (count - 1));

// A filled stroke that swells and tapers along a curve. curve(t) gives a point; wide(t) the width there.
const ribbon = (curve, wide, fill, extra = '') => {
  const side = (k) =>
    steps(48).map((t) => {
      const [x, y] = curve(t);
      const [ax, ay] = curve(Math.max(0, t - 0.01));
      const [bx, by] = curve(Math.min(1, t + 0.01));
      const len = Math.hypot(bx - ax, by - ay) || 1;
      return [x - (k * (by - ay) * wide(t)) / 2 / len, y + (k * (bx - ax) * wide(t)) / 2 / len];
    });
  return `<path d="M${[...side(1), ...side(-1).reverse()].map(pt).join('L')}Z" fill="${fill}" ${extra}/>`;
};

const quad = (a, c, b) => (t) => [0, 1].map((k) => (1 - t) ** 2 * a[k] + 2 * (1 - t) * t * c[k] + t * t * b[k]);

// A scroll: a spiral that winds inwards from its tail to a bead, with a fine line cut along it.
const volute = (x, y, r, turn, spin, ink) => {
  const curve = (t) => {
    const a = turn + spin * t * Math.PI * 2.6;
    const q = r * (1 - 0.74 * t);
    return [x + q * Math.cos(a), y + q * Math.sin(a)];
  };
  return `${ribbon(curve, (t) => r * 0.42 * Math.sin(Math.PI * (0.08 + 0.87 * t)), W)}
${ribbon(curve, (t) => r * 0.07 * Math.sin(Math.PI * t), ink)}
<circle cx="${n(curve(1)[0])}" cy="${n(curve(1)[1])}" r="${n(r * 0.17)}" fill="${W}"/>`;
};

// A pointed leaf with a midrib and veins cut into it.
const leaf = (a, c, b, wide, ink) => {
  const spine = quad(a, c, b);
  const w = (t) => wide * Math.sin(Math.PI * Math.min(0.98, 0.12 + t * 0.88)) ** 0.8;
  const veins = [0.18, 0.34, 0.5, 0.66]
    .map((t) => {
      const p = spine(t);
      const q = spine(t + 0.16);
      const [dx, dy] = [q[0] - p[0], q[1] - p[1]];
      const len = Math.hypot(dx, dy) || 1;
      return [1, -1]
        .map((k) => `M${pt(p)}Q${pt([p[0] + dx * 0.7 - (k * dy * w(t) * 0.2) / len, p[1] + dy * 0.7 + (k * dx * w(t) * 0.2) / len])} ${pt([q[0] - (k * dy * w(t) * 0.4) / len, q[1] + (k * dx * w(t) * 0.4) / len])}`)
        .join('');
    })
    .join('');
  return `${ribbon(spine, w, W, `stroke="${ink}" stroke-width=".5"`)}<path d="${veins}M${pt(spine(0.06))}Q${pt(c)} ${pt(spine(0.9))}" stroke="${ink}" stroke-width=".45" fill="none" stroke-linecap="round"/>`;
};

// The centrepiece: a fluted spearhead pointing from its base to its tip.
const spear = ([x, y], length, wide, turn, ink) => `<g transform="translate(${n(x)} ${n(y)}) rotate(${turn})">
<path d="M0 ${-length}C${wide * 0.2} ${-length * 0.6} ${wide} ${-length * 0.4} ${wide} ${-length * 0.18}C${wide * 0.5} ${-length * 0.24} ${wide * 0.2} ${-length * 0.1} 0 0C${-wide * 0.2} ${-length * 0.1} ${-wide * 0.5} ${-length * 0.24} ${-wide} ${-length * 0.18}C${-wide} ${-length * 0.4} ${-wide * 0.2} ${-length * 0.6} 0 ${-length}Z" fill="${W}" stroke="${ink}" stroke-width=".7"/>
<path d="M0 ${-length * 0.88}V${-length * 0.08}M${wide * 0.16} ${-length * 0.66}L${wide * 0.62} ${-length * 0.25}M${-wide * 0.16} ${-length * 0.66}L${-wide * 0.62} ${-length * 0.25}M${wide * 0.12} ${-length * 0.5}L${wide * 0.36} ${-length * 0.24}M${-wide * 0.12} ${-length * 0.5}L${-wide * 0.36} ${-length * 0.24}" stroke="${ink}" stroke-width=".55" fill="none" stroke-linecap="round"/></g>`;

// Ornament for the right half of each suit (the left is its mirror image), in card units around the middle line.
const ORNAMENT = {
  S: (ink) => `${leaf([2, 60], [10, 56], [9, 42], 6, ink)}${leaf([3, 74], [16, 60], [23, 63], 7.500, ink)}
${volute(13, 79, 9.500, -1.9, 1, ink)}${volute(6, 68, 4.500, 1.4, -1, ink)}${leaf([2, 88], [12, 97], [22, 90], 5, ink)}${leaf([20, 74], [27, 78], [22, 86], 3.500, ink)}`,
  H: (ink) => `${volute(13, 55, 9.800, 1.9, -1, ink)}${volute(6, 70, 5, -1.4, 1, ink)}
${leaf([3, 68], [18, 74], [22, 62], 7, ink)}${leaf([2, 78], [12, 82], [15, 74], 5, ink)}${leaf([2, 52], [4, 40], [16, 41], 4.500, ink)}${leaf([2, 88], [6, 84], [10, 85], 3.500, ink)}`,
  D: (ink) => `${volute(9.500, 68, 7.500, 2.6, -1, ink)}${leaf([2, 57], [12, 56], [14, 49], 5.500, ink)}${leaf([2, 79], [12, 80], [14, 87], 5.500, ink)}
${leaf([8, 60], [18, 60], [24, 68], 4.500, ink)}${leaf([8, 76], [18, 76], [24, 68], 4.500, ink)}`,
  C: (ink) => `${volute(15.500, 76, 8.800, -2.4, 1, ink)}${volute(5, 49, 4.800, 0.6, 1, ink)}
${leaf([2, 72], [4, 62], [14, 62], 5, ink)}${leaf([4, 80], [10, 90], [20, 90], 4, ink)}${leaf([2, 60], [10, 52], [9, 44], 4, ink)}`,
};

const CENTRE = {
  S: (ink) => `${spear([46, 72], 38, 7.500, 0, ink)}${spear([46, 74], 20, 6, 180, ink)}`,
  H: (ink) => `${spear([46, 62], 36, 7.500, 180, ink)}${spear([46, 60], 15, 5, 0, ink)}`,
  D: (ink) => `${spear([46, 66], 34, 6.500, 0, ink)}${spear([46, 70], 34, 6.500, 180, ink)}<circle cx="46" cy="68" r="4" fill="${W}" stroke="${ink}" stroke-width=".8"/><circle cx="46" cy="68" r="1.600" fill="${ink}"/>`,
  C: (ink) => `${spear([46, 68], 30, 6.500, 0, ink)}${spear([46, 70], 22, 5.500, 180, ink)}<circle cx="46" cy="69" r="4.200" fill="${W}" stroke="${ink}" stroke-width=".8"/><circle cx="46" cy="69" r="1.700" fill="${ink}"/>`,
};

const flourish = (turn, ink) =>
  `<g transform="${turn}"><path d="M62 7H85V30C83 25 78 25 78 29C78 32 82 32 82 29.500M85 22C80 22 77 19 78 15C79 11 84 12 83 16C82.500 18 80 17.500 80.500 15.500M62 7C67 9 67 14 71 15C75 16 77 13 75 10.500C73 9 71 11 72.500 12.500M71 15C70 19 73 22 76 21" stroke="${ink}" stroke-width=".9" fill="none" stroke-linecap="round"/>
<path d="M85 7C79 7 74 9 73 7.500C77 12 80 10 81 12C82 15 80 19 85 26C83 19 85 13 85 7Z" fill="${ink}"/></g>`;

const frame = (ink) => `<rect x="4" y="4" width="84" height="124" fill="none" stroke="${ink}" stroke-width="1.100"/><rect x="7" y="7" width="78" height="118" fill="none" stroke="${ink}" stroke-width=".4"/>
${flourish('', ink)}${flourish('translate(92 132) scale(-1 -1)', ink)}${flourish('translate(0 132) scale(1 -1)', ink)}`;

// The foot under a spade or club.
const foot = (ink) => `<path d="M46 88C47.500 100 52 108 62 115H30C40 108 44.500 100 46 88Z" fill="${ink}"/>
<path d="M46 100L55 112.500H37ZM46 104.500L50.500 110.500H41.500Z" fill="none" stroke="${W}" stroke-width=".7"/>`;

export const aceArt = (suit, shape) => {
  const ink = suit === 'H' || suit === 'D' ? INKS.red : INKS.black;
  const stem = suit === 'S' || suit === 'C';
  const place = `transform="translate(46 ${stem ? 65 : 68}) scale(33 ${stem ? 40 : 45})"`;
  // pinstripes: the outline repeated inside itself
  const rings = [
    [0.91, 0.022],
    [0.84, 0.009],
  ]
    .map(([k, w]) => `<path d="${shape}" transform="scale(${k})" fill="none" stroke="${W}" stroke-width="${w}"/>`)
    .join('');
  const half = `<g transform="translate(46 0)">${ORNAMENT[suit](ink)}</g>`;
  return `<rect width="92" height="132" fill="${W}"/>${frame(ink)}
<g transform="translate(46 71) scale(.86) translate(-46 -68)">${stem ? foot(ink) : ''}
<clipPath id="in"><path d="${shape}" ${place}/></clipPath>
<path d="${shape}" ${place} fill="${ink}"/>
<g clip-path="url(#in)">${half}<g transform="translate(92 0) scale(-1 1)">${half}</g>${CENTRE[suit](ink)}</g>
<g ${place}>${rings}</g></g>`;
};
