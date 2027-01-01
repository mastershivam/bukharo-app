// Draws the J, Q, K and JK card artwork into public/art/. Original figures, made for this app.
// Run after editing: node scripts/court-art.js
import { mkdirSync, writeFileSync } from 'node:fs';

const W = '#ffffff';
const SKIN = '#fbf1ea';
const SKIN_SHADE = '#e4cfc4';
const HAIR = '#1b1a1e';
const GREY = '#b9b5b1';
const PALE = '#eceae7';
const RED = '#c8102e';

const SUITS = {
  H: 'M0 .95C-.85 .35-1 -.1-1-.4C-1-.75-.75-.95-.48-.95C-.25-.95-.08-.8 0-.6C.08-.8.25-.95.48-.95C.75-.95 1-.75 1-.4C1-.1.85.35 0 .95Z',
  D: 'M0-1C.25-.6.55-.3.85 0C.55.3.25.6 0 1C-.25.6-.55.3-.85 0C-.55-.3-.25-.6 0-1Z',
  S: 'M0-1C.25-.65 1-.3 1 .2C1 .68.4.8.1.45C.12.7.2.85.35 1H-.35C-.2.85-.12.7-.1.45C-.4.8-1 .68-1 .2C-1-.3-.25-.65 0-1Z',
  C: 'M.12.3C.35.75 1 .65 1 .1C1-.35.6-.55.25-.38C.65-.6.5-1 0-1S-.65-.6-.25-.38C-.6-.55-1-.35-1 .1C-1 .65-.35.75-.12.3C-.12.7-.2.85-.35 1H.35C.2.85.12.7.12.3Z',
};

// The suit shape behind the figure: pale, so the figure stands out and the suit reads even on a tiny card.
const backdrop = (d, tint) => `<path d="${d}" transform="translate(58 60) scale(33 44)" fill="${tint}"/>`;

const diamond = (x, y, r, fill) => `<path d="M${x} ${y - r}L${x + r * 0.7} ${y}L${x} ${y + r}L${x - r * 0.7} ${y}Z" fill="${fill}"/>`;

// Robe: one long flowing shape, lit from the left.
const robe = `<path d="M54 59C68 60 78 70 80 88C82 104 88 118 92 132H14C22 118 24 98 30 82C35 68 43 61 54 59Z" fill="url(#c)"/>
<path d="M62 61C74 67 79 76 80 90C82 106 88 120 92 132H66C70 108 70 82 62 61Z" fill="#000" opacity=".28"/>`;

const neck = `<path d="M49.500 48H58.500L59.500 64Q54 68 48.500 64Z" fill="${SKIN_SHADE}"/>`;

// A long oval face with lowered eyes, fine brows and small red lips.
const face = `<path d="M43 37C43 28 48 25 54 25S65 28 65 37C65 47 59 57 54 57S43 47 43 37Z" fill="${SKIN}"/>
<path d="M58 26C63 28 65 32 65 37C65 46 60 55 55 57C60 49 62 38 58 26Z" fill="${SKIN_SHADE}"/>
<path d="M45.500 36.500Q48.500 34.500 52 36M57 36Q60 34.500 62.500 36.500" stroke="${HAIR}" stroke-width=".9" fill="none" stroke-linecap="round"/>
<path d="M46.500 40Q49 42.200 51.800 40M57.200 40Q59.800 42.200 62 40" stroke="${HAIR}" stroke-width="1.500" fill="none" stroke-linecap="round"/>
<path d="M55 39.500L55.800 46.500L53.500 47.200" stroke="${GREY}" stroke-width=".9" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
<path d="M51.300 50.500Q53 49.200 54.500 50.200Q56 49.200 57.700 50.500Q54.500 54.200 51.300 50.500Z" fill="${RED}"/>`;

const hand = (x, y, turn) => `<path transform="translate(${x} ${y}) rotate(${turn})" d="M-7 3C-6-3-1-6 5-5C8-4.500 7-2 4-2C8-1.500 8 1 4 1.500C7 2.500 6 5 2 5C-1 7-5 7-7 3Z" fill="${SKIN}" stroke="${SKIN_SHADE}" stroke-width=".8"/>`;

const jack = () => `${robe}
<path d="M54 63L68 132H40Z" fill="${W}"/>${diamond(54, 88, 6, 'url(#c)')}${diamond(54, 103, 6, 'url(#c)')}${diamond(54, 118, 6, 'url(#c)')}
<path d="M40 61L54 74L68 61L66 72L54 83L42 72Z" fill="${PALE}"/>
${neck}<path d="M43 34C39 44 40 54 47 58C43 50 43 42 45 36ZM65 34C71 44 69 55 61 58C65 50 66 42 63 36Z" fill="${HAIR}"/>${face}
<path d="M63 23C66 10 78 3 91 3C88 8 89 9 84 11C87 12 85 14 80 15C82 17 79 19 74 19C72 22 68 25 64 26Z" fill="${PALE}"/><path d="M63 26Q72 12 90 3.500" stroke="${GREY}" stroke-width="1" fill="none"/>
<path d="M38 33C35 20 47 14 59 17C71 20 74 29 68 35C60 28 48 28 38 33Z" fill="url(#c)"/><path d="M38 33C48 28 60 28 68 35" stroke="${HAIR}" stroke-width="2.600" fill="none" stroke-linecap="round"/>
<path d="M12 128L84 52" stroke="${HAIR}" stroke-width="1.800" stroke-linecap="round"/>
<path d="M78 58C77 50 82 44 90 43C89 51 85 57 78 58Z" fill="${HAIR}"/>
${hand(33, 106, -45)}`;

const queen = () => `<path d="M54 60L24 47C27 34 33 25 41 21L54 40L67 21C76 25 84 34 86 47Z" fill="${W}" stroke="${GREY}" stroke-width=".8"/>
<path d="M54 58L30 36M54 58L41 24M54 58L67 24M54 58L80 36" stroke="${GREY}" stroke-width=".8"/>
${robe}
<path d="M41 66Q54 92 67 66L62 60H46Z" fill="${SKIN}"/>
<path d="M41 66Q54 92 67 66" stroke="${W}" stroke-width="3" fill="none"/>
<path d="M46 66Q54 76 62 66" stroke="${HAIR}" stroke-width=".9" fill="none"/>${diamond(54, 74, 3.500, 'url(#c)')}
${diamond(54, 96, 5, W)}${diamond(54, 110, 5, W)}${diamond(54, 124, 5, W)}
${neck}<path d="M40 43C35 24 43 17 54 17S73 24 68 43C67 49 70 53 73 55C66 58 61 52 62 45H46C47 52 42 58 35 55C39 53 41 49 40 43Z" fill="${HAIR}"/>${face}
<path d="M43 36C44 28 48 24 54 24S64 28 65 36C60 31 57 29 54 25C51 29 48 31 43 36Z" fill="${HAIR}"/>
<path d="M44 20L41 7L48.500 13L54 3L59.500 13L67 7L64 20Q54 16 44 20Z" fill="url(#c)"/><circle cx="41" cy="7" r="2" fill="${HAIR}"/><circle cx="54" cy="3.500" r="2.200" fill="${HAIR}"/><circle cx="67" cy="7" r="2" fill="${HAIR}"/>
<circle cx="43" cy="48" r="1.800" fill="url(#c)"/><circle cx="65" cy="48" r="1.800" fill="url(#c)"/>
<path d="M29 128Q31 108 27 88" stroke="${HAIR}" stroke-width="1.400" fill="none"/><path d="M29 112C22 112 18 108 17 102C24 102 28 106 29 112Z" fill="${HAIR}"/>
<circle cx="27" cy="82" r="9" fill="url(#c)" stroke="${W}" stroke-width="1.200"/><path d="M22 82C22 77 30 76 32 81C33 86 26 88 25 84C24.500 81 28 80 29 83" stroke="${W}" stroke-width="1.100" fill="none" stroke-linecap="round"/>
${hand(33, 106, -20)}`;

const king = () => `${robe}
<path d="M30 82C36 66 46 60 54 60S74 66 79 82C72 74 64 74 54 78C45 74 37 74 30 82Z" fill="${W}" stroke="${GREY}" stroke-width=".8"/>
<path d="M36 74l1.500 3M44 71l1 3M66 71l-1 3M73 74l-1.500 3" stroke="${HAIR}" stroke-width="1.600" stroke-linecap="round"/>
<path d="M48 104h12l4 28H44Z" fill="${W}"/>${diamond(54, 116, 7, 'url(#c)')}
${neck}<path d="M44 30C38 36 40 50 36 56C43 58 47 52 46 44ZM64 30C70 36 68 50 74 56C66 59 61 52 62 44Z" fill="${GREY}"/>${face}
<path d="M43 43C44 56 45 66 39 76C47 77 50 74 52 72C51 82 54 92 62 98C61 90 66 88 66 82C70 84 74 82 76 78C68 74 66 60 65 43C62 50 59 50 54.500 48C49 50 46 50 43 43Z" fill="${PALE}" stroke="${GREY}" stroke-width=".8"/>
<path d="M48 58C48 66 46 70 43 73M55 60C55 74 56 84 60 91M61 57C62 68 65 76 71 78" stroke="${GREY}" stroke-width="1" fill="none" stroke-linecap="round"/>
<path d="M54.500 47.500C51 45.500 47 48 44 54C49 53 52 52 54.500 50C57 52 60 53 65 54C62 48 58 45.500 54.500 47.500Z" fill="${W}" stroke="${GREY}" stroke-width=".7"/>
<path d="M52 52.500Q54.500 55 57 52.500Z" fill="${RED}"/>
<path d="M42 30L39 8L47 17L54 4L61 17L69 8L66 30Z" fill="url(#c)"/><path d="M42 24Q54 20 66 24L66 30Q54 26 42 30Z" fill="${HAIR}"/>${diamond(54, 25.500, 3.500, W)}
<circle cx="39" cy="8" r="2.200" fill="${HAIR}"/><circle cx="54" cy="4.500" r="2.400" fill="${HAIR}"/><circle cx="69" cy="8" r="2.200" fill="${HAIR}"/>
<path d="M24 58L28 66V106H20V66Z" fill="${PALE}" stroke="${HAIR}" stroke-width=".9"/><path d="M24 62V106" stroke="${GREY}" stroke-width="1"/>
<path d="M13 106H35M24 106V122" stroke="${HAIR}" stroke-width="3.200" stroke-linecap="round"/><circle cx="24" cy="124" r="3" fill="${HAIR}"/>
${hand(25, 114, 0)}`;

// The joker: a classic two-headed jester in red, blue, yellow and black, with JOKER spelled down the side.
const BLUE = '#1565b0';
const YELLOW = '#f4c430';
const INK = '#111111';
const line = `stroke="${INK}" stroke-width="1" stroke-linejoin="round" stroke-linecap="round"`;
const bell = (x, y, r = 3) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${YELLOW}" ${line}/>`;

const jesterHalf = `<path d="M19 72L73 60V54L62 50H32L19 58Z" fill="${BLUE}" ${line}/>
<path d="M19 64L29 58L37 65L46 59L55 64L64 55L73 58" stroke="${YELLOW}" stroke-width="3" fill="none"/>
<path d="M31 48L61 48L70 55L60 55L63 66L52 59L46 70L40 60L29 69L32 57L22 56Z" fill="${RED}" ${line}/>
<path d="M36 49L46 61L56 49Z" fill="${YELLOW}" ${line}/>
<path d="M36 31C34 24 28 22 23 26C21 28 21 30 22 33C25 27 30 30 34 36Z" fill="${RED}" ${line}/>
<path d="M56 31C58 24 64 22 69 26C71 28 71 30 70 33C67 27 62 30 58 36Z" fill="${BLUE}" ${line}/>
<path d="M36 31C35 18 39 10 50 8C55 8 58 10 59 13C52 12 52 20 56 31Z" fill="${YELLOW}" ${line}/>
${bell(22, 34)}${bell(70, 34)}${bell(59, 13)}
<path d="M36 35C36 30 40 28 46 28S56 30 56 35C56 45 51 52 46 52S36 45 36 35Z" fill="${W}" ${line}/>
<path d="M34 29Q46 24 58 29L57 35Q46 30 35 35Z" fill="${RED}" ${line}/>
<path d="M39 37.500Q41.500 35.500 44 37.500M48 37.500Q50.500 35.500 53 37.500M46 38V43.500H44" ${line} fill="none"/>
<path d="M40 45Q46 47 52 45Q50 50 46 50S42 50 40 45Z" fill="${RED}" ${line}/>
<path d="M27 70L30 50" stroke="${INK}" stroke-width="3.600" stroke-linecap="round"/><path d="M27 70L30 50" stroke="${YELLOW}" stroke-width="1.600" stroke-linecap="round"/>
<path d="M27 46C23 44 22 41 23 38C26 40 29 41 31 44ZM33 46C36 44 38 41 36 38C35 41 32 42 30 44Z" fill="${BLUE}" ${line}/>
<circle cx="30" cy="49" r="4.500" fill="${W}" ${line}/><path d="M28 48h1M31 48h1M28 51Q30 53 32 51" ${line} fill="none"/>
<circle cx="28" cy="62" r="4.200" fill="${W}" ${line}/>`;

const word = [...'JOKER']
  .map((ch, i) => `<text x="9" y="${22 + i * 18}" font-family="Georgia, 'Times New Roman', serif" font-size="18" font-weight="700" text-anchor="middle" fill="${INK}">${ch}</text>`)
  .join('');

// Bottom half and second word are the top turned upside down, as on a printed card.
const turned = (body) => `${body}<g transform="rotate(180 46 66)">${body}</g>`;
const joker = () => `<rect width="92" height="132" fill="${W}"/>${turned(jesterHalf)}
<path d="M19 72L73 60" ${line}/><rect x="19" y="6" width="54" height="120" fill="none" stroke="${INK}" stroke-width="1.200"/>${turned(word)}`;

const svg = (color, deep, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 92 132">
<defs><linearGradient id="c" x1="0" y1="0" x2=".6" y2="1"><stop offset="0" stop-color="${color}"/><stop offset="1" stop-color="${deep}"/></linearGradient></defs>
${body}
</svg>
`;

const out = new URL('../public/art/', import.meta.url);
mkdirSync(out, { recursive: true });
for (const [s, d] of Object.entries(SUITS)) {
  const red = s === 'H' || s === 'D';
  const [color, deep, tint] = red ? ['#dc1836', '#7a0a1e', '#f6d9dc'] : ['#4a4852', '#141317', '#dedcda'];
  for (const [rank, figure] of [['J', jack], ['Q', queen], ['K', king]])
    writeFileSync(new URL(`${rank}${s}.svg`, out), svg(color, deep, backdrop(d, tint) + figure()));
}
writeFileSync(new URL('JK.svg', out), svg(RED, '#7a0a1e', joker()));
