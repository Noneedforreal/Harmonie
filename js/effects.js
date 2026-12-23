// Message effects. Some words fill the screen for a few seconds: "happy
// birthday" sends balloons up, "good morning" brings the sun up, "make a wish"
// sends shooting stars across the sky, and over 30 more, in English, French
// and Spanish. The message itself moves along. Emoji sent on their own come
// alive in the chat, and three or more of the same one make it rain.
// Everything here is drawn on this device from the message's words: nothing
// extra travels.
//
// To add an effect: a line in PHRASES (its name, an emoji for when motion is
// reduced, how the message moves, its words) and a function of the same name
// in EFFECTS (what it draws, with add() and spawn()).

const TAU = Math.PI * 2;
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = a => a[Math.floor(Math.random() * a.length)];
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const mix = (a, b, k) => a + (b - a) * k;
const out3 = x => 1 - (1 - x) ** 3;
const back = x => 1 + 2.7 * (x - 1) ** 3 + 1.7 * (x - 1) ** 2; // overshoots a little, then settles
const bump = (x, a, b) => (x <= a || x >= b ? 0 : Math.sin(Math.PI * (x - a) / (b - a)));
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

let H = { on: () => true, sounds: () => false };
export function setup(hooks) { H = { ...H, ...hooks }; }

/* ---------- which words do what ---------- */

// In the words, < is where a word starts and > where it ends. Unlike \b, they
// know accented letters ("santé", "à la vôtre"). Words this browser can't read
// never match, and the others still work.
const words = src => {
  try { return new RegExp(src.replaceAll('<', '(?:^|[^\\p{L}\\p{N}])').replaceAll('>', '(?![\\p{L}\\p{N}])'), 'u'); } catch { return /(?!)/; }
};

// Checked in this order: the first that matches wins. Each line: the name, an
// emoji shown instead when motion is reduced, how the message moves (BUB), its
// words, and for some, the longest message they count in.
const PHRASES = [
  ['emily', '✨', '', String.raw`<emily\s+is\s+the\s+best>`],
  ['birthday', '🎈', 'bounce', String.raw`<(happy|joyeux|bon|feliz)\s+(birthday|b-?day|anniversaire|anniv|cumpleaños|cumple)>|<hbd>|生日快乐|生日快樂|お誕生日おめでとう|생일\s*축하`],
  ['lunar', '🧧', 'zoom', String.raw`<(happy\s+(lunar|chinese)\s+new\s+year|(joyeux|bon)\s+nouvel\s+an\s+(chinois|lunaire)|feliz\s+a[ñn]o\s+nuevo\s+(chino|lunar)|gong\s+(hei|xi)\s+fat\s+choy|gong\s+xi\s+fa\s+cai|xin\s+nian\s+kuai\s+le|ch[úu]c\s+m[ừu]ng\s+n[ăa]m\s+m[ớo]i|happy\s+t[ếe]t)>|新年快乐|新年快樂|恭喜发财|恭喜發財|새해\s*복\s*많이`],
  ['newyear', '🎆', 'zoom', String.raw`<(happy\s+new\s+year|bonne\s+ann[ée]e|feliz\s+a[ñn]o\s+nuevo|(joyeux|bon)\s+nouvel\s+an)>`],
  ['christmas', '❄️', 'sway', String.raw`<(merry\s+(christmas|xmas)|happy\s+holidays|joyeux\s+no[ëe]l|feliz\s+navidad)>`],
  ['hanukkah', '🕎', 'glow', String.raw`<(happy|joyeux|joyeuse|feliz)\s+(hanukk?ah|chanukk?ah|hannukk?ah|hanouc?ca|hanouka|janucc?[áa])>|חנוכה\s+שמח`],
  ['diwali', '🪔', 'glow', String.raw`<(happy|joyeux|joyeuse|feliz|shubh)\s+(diwali|deepavali|dipavali|d[ée]pavali)>|शुभ\s+दीपावली|दिवाली\s+की\s+शुभकामनाएं`],
  ['eid', '🌙', 'glow', String.raw`<((eid|e[ïi]d|a[ïi]d)\s+(mubarak|moubarak|saeed|sa'eed)|happy\s+eid|feliz\s+eid|bonne\s+f[êe]te\s+de\s+l'a[ïi]d|ramad[aá]n\s+(mubarak|moubarak|kareem|karim))>|عيد\s+مبارك|عيد\s+سعيد|رمضان\s+(مبارك|كريم)`],
  ['valentine', '💘', 'pulse', String.raw`<(happy\s+valentine'?s?(\s+day)?|be\s+my\s+valentine|(joyeuse|bonne)\s+saint[-\s]valentin|feliz\s+(san\s+valent[íi]n|d[íi]a\s+de\s+(los\s+enamorados|san\s+valent[íi]n)))>`],
  ['easter', '🐣', 'bounce', String.raw`<(happy\s+easter|joyeuses\s+p[âa]ques|felices\s+pascuas|feliz\s+pascua|easter\s+egg\s+hunt)>`],
  ['halloween', '🎃', 'shiver', String.raw`<((happy|joyeux|joyeuse|feliz)\s+hall?oween|trick\s+or\s+treat|des\s+bonbons\s+ou\s+un\s+sort|truco\s+o\s+trato|dulce\s+o\s+truco)>`],
  ['autumn', '🍁', 'sway', String.raw`<(happy\s+(thanksgiving|turkey\s+day|fall|autumn)|(joyeuse|bonne)\s+action\s+de\s+gr[âa]ces?|feliz\s+(d[íi]a\s+de\s+)?acci[óo]n\s+de\s+gracias|feliz\s+oto[ñn]o|bon\s+automne)>`],
  ['spring', '🌸', 'sway', String.raw`<(happy\s+(spring|first\s+day\s+of\s+spring)|spring\s+is\s+here|cherry\s+blossoms?|bon\s+printemps|le\s+printemps\s+est\s+l[àa]|feliz\s+primavera|lleg[óo]\s+la\s+primavera)>`],
  ['graduation', '🎓', 'launch', String.raw`<(happy\s+graduation|graduation\s+day|class\s+of\s+20\d\d|congrat(s|ulations)\s+(grad|graduate|on\s+(your\s+)?graduat(ing|ion))|(i|you|we|she|he|they)\s+(just\s+)?graduated|(je\s+suis|tu\s+es|il\s+est|elle\s+est)\s+dipl[ôo]m[ée]e?|f[ée]licitations\s+pour\s+(ton|ta|votre)\s+dipl[ôo]me|feliz\s+graduaci[óo]n|me\s+gradu[ée])>`],
  ['confetti', '🎉', 'bounce', String.raw`<(congrats|congratulations|congratz|f[ée]licitations|felicidades|felicitaciones|well\s+done|bravo|mazel\s+tov|happy\s+(work\s+)?anniversary)>`],
  ['proud', '🏆', 'zoom', String.raw`<((so\s+)?proud\s+of\s+(you|u)|(you|we)\s+did\s+it\s*!|(you|we)\s+won\s*!|fi[èe]re?\s+de\s+toi|orgullos[oa]\s+de\s+ti|lo\s+(lograste|logramos)|happy\s+father'?s\s+day|bonne\s+f[êe]te\s+(des\s+p[èe]res|papa)|feliz\s+d[íi]a\s+del\s+padre)>`],
  ['love', '💖', 'pulse', String.raw`<(i\s+love\s+(you|u)|love\s+(you|u)|luv\s+(you|u)|ily|je\s+t'aime|te\s+quiero|te\s+amo)>`],
  ['missyou', '💌', 'float', String.raw`<((i\s+)?miss\s+(you|u|ya)|tu\s+me\s+manques|te\s+extra[ñn]o|te\s+echo\s+de\s+menos)>`],
  ['hug', '🤗', 'squeeze', String.raw`<(sending\s+(you\s+)?(hugs|a\s+hug)|big\s+hugs?|hugs+|get\s+well(\s+soon)?|feel\s+better\s+soon|hope\s+(you|u)\s+feel\s+better|gros\s+c[âa]lins?|bon\s+r[ée]tablissement|un\s+abrazo|abrazos+|que\s+te\s+mejores|mej[óo]rate)>`],
  ['luck', '🍀', 'wiggle', String.raw`<(good\s+luck|best\s+of\s+luck|fingers\s+crossed|break\s+a\s+leg|bonne\s+chance|buena\s+suerte|mucha\s+suerte)>`],
  ['thanks', '💐', 'pulse', String.raw`<(thank\s+(you|u)\s+(so|very)\s+much|thanks\s+(so|very)\s+much|thanks\s+a\s+(lot|million|bunch|ton)|thank\s+(you|u)\s+a\s+million|many\s+thanks|merci\s+beaucoup|merci\s+mille\s+fois|mille\s+mercis|muchas\s+gracias|mil\s+gracias|happy\s+mother'?s\s+day|bonne\s+f[êe]te\s+(des\s+m[èe]res|maman)|feliz\s+d[íi]a\s+de\s+la\s+madre)>`],
  ['morning', '🌅', 'rise', String.raw`<(good\s+morning|g'?morning|morning\s+sunshine|rise\s+and\s+shine|buenos\s+d[íi]as|buen\s+d[íi]a|bon\s+matin)>`],
  ['goodnight', '🌙', 'float', String.raw`<(good\s?night|nighty?\s+night|sweet\s+dreams|bonne\s+nuit|buenas\s+noches|dulces\s+sue[ñn]os|fais\s+de\s+beaux\s+r[êe]ves)>`],
  ['sleepy', '💤', 'float', String.raw`<(z{3,}|so\s+sleepy|nap\s+time|sleepy\s+time|time\s+for\s+a\s+nap|j'ai\s+sommeil|tengo\s+sue[ñn]o|hora\s+de\s+la\s+siesta)>`],
  ['wish', '🌠', 'float', String.raw`<(make\s+a\s+wish|shooting\s+stars?|fais\s+un\s+v(œ|oe)u|[ée]toiles?\s+filantes?|pide\s+un\s+deseo|estrellas?\s+fugaz|estrellas\s+fugaces)>`],
  ['snow', '☃️', 'shiver', String.raw`<(it'?s\s+snowing|snow\s+day|let\s+it\s+snow|first\s+snow|il\s+neige|est[áa]\s+nevando|primera\s+nevada)>`],
  ['rain', '🌧️', 'drop', String.raw`<(it'?s\s+raining|rainy\s+day|pouring\s+rain|il\s+pleut|est[áa]\s+lloviendo)>`],
  ['rainbow', '🌈', 'float', String.raw`<(rainbows?|happy\s+pride|love\s+is\s+love|arc[-\s]en[-\s]ciel|bonne\s+fiert[ée]|arco\s?[íi]ris|feliz\s+(d[íi]a\s+del\s+)?orgullo)>`, 160],
  ['party', '🪩', 'wiggle', String.raw`<(let'?s\s+(party|dance)|party\s+time|time\s+to\s+party|dance\s+party|on\s+fait\s+la\s+f[êe]te|c'est\s+la\s+f[êe]te|vamos\s+de\s+fiesta|a\s+bailar|a\s+la\s+fiesta)>`],
  ['cheers', '🥂', 'tilt', String.raw`<(cheers\s*!|sant[ée]\s*!|[àa]\s+la\s+(tienne|v[ôo]tre)|salud\s*!|bottoms\s+up|let'?s\s+toast|a\s+toast\s+to|kanpai|prost)>`, 160],
  ['letsgo', '🚀', 'launch', String.raw`<(let'?s\s+go{2,}|lets?go{2,}|le+s+go+|here\s+we\s+go+\s*!|to\s+the\s+moon|blast\s+off|lift\s*off|c'est\s+parti|vamo{2,}s|v[áa]monos\s*!|allez{2,})>`, 160],
  ['boom', '💥', 'shake', String.raw`<(boo+m|ka-?boo+m|boum+|mind\s+(is\s+)?blown|mind\s*=\s*blown)>`, 160],
  ['micdrop', '🎤', 'drop', String.raw`<(mic\s*drop|drop\s+the\s+mic)>`],
  ['slay', '👑', 'zoom', String.raw`<(slay+|slayed|yas+\s+queen+|so\s+iconic)>`, 160],
  ['magic', '🪄', 'zoom', String.raw`<(abracadabra|hocus\s+pocus|ta-?da+|(et\s+)?voil[àa]\s*!|et\s+voil[àa]|magia\s*!)>`, 160],
  ['laugh', '😂', 'wiggle', String.raw`<(a?(ha){4,}h?|(he){4,}|(ja){4,}|(je){4,}|lmf?a+o{2,}|lmfao|rofl+|mdr{3,}|ptdr{2,}|xd{2,})>`],
  ['yay', '🙌', 'bounce', String.raw`<(ya{2,}y+|yay+\s*!+|yi+pp?e+e|woo+-?hoo+|youpi+|hourra+|hurra+y?|hooray+|yupi+)>`, 160],
  ['welcome', '🎊', 'bounce', String.raw`<(welcome\s+(home|back|aboard|to\s+the\s+(team|family|group|club|world))|bienvenue|bienvenid[oa]s?|bon\s+retour)>`],
];
const LIST = PHRASES.map(([name, quiet, move, src, max]) => ({ name, quiet, move, max, re: words(src) }));
const BY = Object.fromEntries(LIST.map(x => [x.name, x]));
// Links don't count: "boom" in an address is not a boom.
const norm = t => String(t || '').toLowerCase().normalize('NFC').replace(/[’‘`]/g, "'").replace(/(?:https?:\/\/|www\.)\S+/g, ' ');

// The effect a message's words call for, or ''.
export function effectOf(text) {
  const t = norm(text);
  if (!t || t.length > 2000) return '';
  for (const x of LIST) if ((!x.max || t.length <= x.max) && x.re.test(t)) return x.name;
  return '';
}
// The secret: this message is a sign.
export const secret = text => effectOf(text) === 'emily';
// How many effects there are, for the settings.
export const count = LIST.length - 1;

// Three or more of the same emoji and nothing else: it rains that emoji.
let EMOJI = null;
try { EMOJI = /\p{Regional_Indicator}\p{Regional_Indicator}|\p{Extended_Pictographic}[\p{Emoji_Modifier}\ufe0f\u{e0020}-\u{e007f}]*(?:\u200d\p{Extended_Pictographic}[\p{Emoji_Modifier}\ufe0f]*)*/gu; } catch {}
export function rainOf(text) {
  const t = String(text || '').replace(/\s/g, '');
  if (!EMOJI || !t || t.length > 160) return '';
  const all = t.match(EMOJI);
  return all && all.length >= 3 && all.join('') === t && all.every(e => e === all[0]) ? all[0] : '';
}
const rains = m => (!m.file && !m.reply && !m.post ? rainOf(m.text) : '');

// How an emoji sent on its own moves (the first that matches).
const MOVES = [
  ['beat', /❤|🧡|💛|💚|💙|💜|🖤|🤍|🤎|💖|💗|💓|💕|💞|💘|💝|❣|♥|🩷|🩵|🩶/u],
  ['kiss', /😘|💋|😚|😙|😗|😽/u],
  ['love', /😍|🥰|😻|🤩/u],
  ['laugh', /😂|🤣|😆|😹|😅|😁|😄|😃|😀|😸/u],
  ['wave', /👋/u],
  ['flame', /🔥/u],
  ['gift', /🎁/u],
  ['party', /🎉|🥳|🎊|🎂|🪅|🎆|🎇/u],
  ['float', /🎈|👻|🦋|🕊|☁|🌈|🫧|🪁|🌙|🌛|🌜|🌚|🌝|🪐/u],
  ['trophy', /🏆|🥇|🏅|🎖/u],
  ['crown', /👑|💅/u],
  ['toss', /🎓/u],
  ['clap', /👏/u],
  ['muscle', /💪/u],
  ['pray', /🙏/u],
  ['hug', /🤗|🫂/u],
  ['down', /👎/u],
  ['pokeR', /👉/u], ['pokeL', /👈/u], ['pokeU', /👆|☝/u], ['pokeD', /👇/u],
  ['bump', /👍|🙌|👊|✊|🤝|✌|🫶|🤙|🤘|🤟|👌|🫰/u],
  ['sad', /😢|😭|🥺|😿|😞|😔|💔|😥|😓|☹|🙁|😟/u],
  ['angry', /😠|😡|🤬|👿|💢|😤/u],
  ['shock', /😮|😱|🤯|😲|😳|🙀|😨|😧|😦|🫢/u],
  ['cold', /🥶|❄|☃|⛄|🧊/u],
  ['hot', /🥵|🌶/u],
  ['sun', /☀|🌞|🔆/u],
  ['sleep', /😴|💤|🥱|😪|🛌/u],
  ['dead', /💀|☠/u],
  ['melt', /🫠/u],
  ['flip', /🙃/u],
  ['crazy', /🤪|😜|😝|🥴|😵|🤡|😛/u],
  ['eyes', /👀/u],
  ['think', /🤔|🧐/u],
  ['cool', /😎/u],
  ['shh', /🤫|🤐/u],
  ['facepalm', /🤦/u],
  ['shrug', /🤷/u],
  ['nod', /😊|🙂|☺|😇|🤓|😌|😉|🫡/u],
  ['rocket', /🚀|🛸|✈|🛫/u],
  ['money', /💸|💰|🤑|💵|💲|🪙|💎|💶|💷|💴/u],
  ['dance', /💃|🕺|🪩/u],
  ['bop', /🎵|🎶|🎸|🎤|🎧|🎹|🥁|🎷|🎺|🎻|🪗|🪕/u],
  ['drink', /🍻|🥂|🍺|🍷|🍸|🍹|🍾|🥃|🧉/u],
  ['warm', /☕|🍵|🧋|🫖/u],
  ['munch', /😋|🤤|🍕|🍔|🍟|🌮|🌯|🍩|🍪|🍦|🍫|🍰|🧁|🍣|🍜|🍿|🥐|🍓|🍉|🍎|🍌|🍒|🥑|🍝|🥨|🍗|🥞|🧇/u],
  ['flower', /🌸|🌹|🌷|🌻|💐|🌺|🌼|🪷|🌱|🍀|🌿|🍁|🍂|🌵|🌴/u],
  ['ball', /⚽|🏀|🏈|⚾|🎾|🏐|🏉|🥎|🏓|🎱/u],
  ['vroom', /🚗|🏎|🚕|🚙|🚓|🚑|🚲|🛴|🏍|🚌|🚚|🛵|🚒/u],
  ['twinkle', /🎄/u],
  ['glow', /🎃|🕯|🪔/u],
  ['zap', /⚡|🌩/u],
  ['bomb', /💣|💥|🧨/u],
  ['stamp', /💯|✅|✔|☑|🆗|🔝|🆒/u],
  ['ring', /📱|☎|📞|🔔|⏰|📣/u],
  ['bulb', /💡/u],
  ['splash', /💦|💧|🌊/u],
  ['hop', /🐶|🐱|🐰|🐻|🐼|🦊|🐸|🐵|🐹|🐨|🐯|🦁|🐮|🐷|🐧|🐥|🐣|🦄|🐴/u],
  ['robot', /🤖|👽|👾/u],
  ['spin', /⭐|🌟|✨|💫|🌍|🌎|🌏/u],
];
export function moveOf(text) {
  for (const [k, re] of MOVES) if (re.test(text || '')) return k;
  return 'pop';
}

/* ---------- when to play ---------- */

const played = new Set(); // message ids whose effect has played
const live = new Map(); // message id -> an animation in the chat that's still going

// Whether a message has something to play again.
export const has = (m, big) => !!m && !m.del && !m.file && !!(effectOf(m.text) || big || rains(m));

// m: a message. how: 'sent' (by you, now), 'got' (arrived while you look),
// 'opened' (unread when you opened the chat), 'again' (asked to replay).
export function message(m, big, how) {
  if (!H.on() || !m || m.del || (how !== 'again' && played.has(m.id))) return false;
  const name = m.file ? '' : effectOf(m.text), rain = name ? '' : rains(m);
  if (!name && !big && !rain) return false;
  played.add(m.id);
  if (name) { phrase(m.id, name); play(name); return true; }
  if (big) mark(m.id, moveOf(m.text));
  if (rain) pour(rain);
  return true;
}
// Opening a chat: the newest unread effect plays (or emoji rain), and the last
// unread emoji move.
export function opened(list, isBig) {
  if (!H.on()) return;
  const fresh = list.filter(m => !played.has(m.id) && !m.del);
  const eff = [...fresh].reverse().find(m => !m.file && effectOf(m.text));
  const rain = !eff && [...fresh].reverse().find(m => rains(m));
  const bigs = fresh.filter(m => isBig(m)).slice(-3);
  for (const m of fresh) played.add(m.id);
  setTimeout(() => {
    if (eff) { const name = effectOf(eff.text); phrase(eff.id, name); play(name); }
    else if (rain) pour(rains(rain));
    bigs.forEach((m, i) => setTimeout(() => mark(m.id, moveOf(m.text)), i * 250));
    H.repaint?.();
  }, 350);
}

/* ---------- emoji and messages that move, and the sign that lights up ---------- */

// Keyframes from [offset, transform, filter, opacity] (filter and opacity only where they change).
const F = list => list.map(([offset, transform, filter, opacity]) => ({ offset, transform, ...(filter != null && { filter }), ...(opacity != null && { opacity }) }));
const shake = (a, b, n, d, rot = 0, unit = '%') => Array.from({ length: n }, (_, i) => [a + (b - a) * i / (n - 1), `translateX(${i % 2 ? d : -d}${unit}) rotate(${i % 2 ? rot : -rot}deg)`]);
const GLOW = (c, r = 10) => `drop-shadow(0 0 ${r}px ${c})`;
const NOGLOW = c => `drop-shadow(0 0 0px ${c})`;
const RED = 'rgba(255,50,20,.9)', ICE = 'rgba(120,200,255,.95)', GOLD = 'rgba(255,196,50,.95)', ORANGE = 'rgba(255,140,30,.95)';

const KEYS = {
  beat: [[{ transform: 'scale(1)' }, { transform: 'scale(1.3)', offset: 0.14 }, { transform: 'scale(1)', offset: 0.3 }, { transform: 'scale(1.22)', offset: 0.44 }, { transform: 'scale(1)', offset: 0.64 }, { transform: 'scale(1)' }], { duration: 1100, iterations: 2 }],
  love: [[{ transform: 'scale(1) rotate(0)' }, { transform: 'scale(1.25) rotate(-8deg)', offset: 0.25 }, { transform: 'scale(1.1) rotate(6deg)', offset: 0.5 }, { transform: 'scale(1.2) rotate(-4deg)', offset: 0.75 }, { transform: 'scale(1) rotate(0)' }], { duration: 1500 }],
  laugh: [[{ transform: 'rotate(0) translateY(0)' }, { transform: 'rotate(-16deg) translateY(-8px)', offset: 0.12 }, { transform: 'rotate(14deg) translateY(0)', offset: 0.25 }, { transform: 'rotate(-14deg) translateY(-8px)', offset: 0.38 }, { transform: 'rotate(12deg) translateY(0)', offset: 0.5 }, { transform: 'rotate(-10deg) translateY(-5px)', offset: 0.62 }, { transform: 'rotate(8deg)', offset: 0.75 }, { transform: 'rotate(0) translateY(0)' }], { duration: 1500 }],
  wave: [[{ transform: 'rotate(0)' }, { transform: 'rotate(-22deg)', offset: 0.15 }, { transform: 'rotate(20deg)', offset: 0.32 }, { transform: 'rotate(-18deg)', offset: 0.5 }, { transform: 'rotate(16deg)', offset: 0.68 }, { transform: 'rotate(-8deg)', offset: 0.84 }, { transform: 'rotate(0)' }], { duration: 1600, origin: '70% 85%' }],
  flame: [[{ transform: 'scale(1, 1)', filter: 'brightness(1)' }, { transform: 'scale(1.08, 1.2) translateY(-5%)', filter: 'brightness(1.3)', offset: 0.3 }, { transform: 'scale(.95, 1)', filter: 'brightness(1)', offset: 0.6 }, { transform: 'scale(1.05, 1.12) translateY(-3%)', filter: 'brightness(1.2)', offset: 0.8 }, { transform: 'scale(1, 1)', filter: 'brightness(1)' }], { duration: 550, iterations: 4, origin: '50% 90%' }],
  party: [[{ transform: 'scale(.3) rotate(-30deg)', opacity: 0.3 }, { transform: 'scale(1.35) rotate(12deg)', opacity: 1, offset: 0.35 }, { transform: 'scale(.92) rotate(-6deg)', offset: 0.6 }, { transform: 'scale(1.06) rotate(3deg)', offset: 0.8 }, { transform: 'scale(1) rotate(0)' }], { duration: 900 }],
  bump: [[{ transform: 'translateY(0) scale(1)' }, { transform: 'translateY(-22%) scale(1.18)', offset: 0.22 }, { transform: 'translateY(0) scale(.94, 1.04)', offset: 0.42 }, { transform: 'translateY(-10%) scale(1.06)', offset: 0.62 }, { transform: 'translateY(0) scale(1)' }], { duration: 1000 }],
  sad: [[{ transform: 'translateY(0) rotate(0)' }, { transform: 'translateY(8%) rotate(-7deg)', offset: 0.3 }, { transform: 'translateY(5%) rotate(6deg)', offset: 0.6 }, { transform: 'translateY(0) rotate(0)' }], { duration: 1800 }],
  shock: [[{ transform: 'scale(1)' }, { transform: 'scale(1.5)', offset: 0.18 }, { transform: 'scale(1.35) rotate(-5deg)', offset: 0.36 }, { transform: 'scale(1.35) rotate(5deg)', offset: 0.5 }, { transform: 'scale(1.3) rotate(-3deg)', offset: 0.64 }, { transform: 'scale(1) rotate(0)' }], { duration: 1300 }],
  spin: [[{ transform: 'rotate(0) scale(1)' }, { transform: 'rotate(360deg) scale(1.35)', offset: 0.5 }, { transform: 'rotate(720deg) scale(1)' }], { duration: 1500, easing: 'cubic-bezier(.3,.1,.3,1)' }],
  cool: [[{ transform: 'translateX(-40%) rotate(-18deg)', opacity: 0 }, { transform: 'translateX(8%) rotate(6deg)', opacity: 1, offset: 0.45 }, { transform: 'translateX(0) rotate(0)', offset: 0.7 }, { transform: 'rotate(-6deg)', offset: 0.85 }, { transform: 'rotate(0)' }], { duration: 1100 }],
  think: [[{ transform: 'rotate(0)' }, { transform: 'rotate(-14deg)', offset: 0.25 }, { transform: 'rotate(-10deg) translateY(-4%)', offset: 0.6 }, { transform: 'rotate(0)' }], { duration: 2200, origin: '50% 100%' }],
  float: [[{ transform: 'translateY(0) rotate(0)' }, { transform: 'translateY(-18%) rotate(-6deg)', offset: 0.5 }, { transform: 'translateY(0) rotate(0)' }], { duration: 1600, iterations: 2 }],
  pop: [[{ transform: 'scale(.3)', opacity: 0.2 }, { transform: 'scale(1.28)', opacity: 1, offset: 0.4 }, { transform: 'scale(.92)', offset: 0.65 }, { transform: 'scale(1)' }], { duration: 750 }],
  neon: [[{ opacity: 0.12 }, { opacity: 1, offset: 0.08 }, { opacity: 0.25, offset: 0.13 }, { opacity: 1, offset: 0.2 }, { opacity: 0.45, offset: 0.26 }, { opacity: 1, offset: 0.34 }, { opacity: 1 }], { duration: 1500, easing: 'steps(1)' }],
  kiss: [F([[0, 'scale(1) rotate(0deg) translateX(0)'], [0.3, 'scale(1.3) rotate(-12deg) translateX(6%)'], [0.45, 'scale(1.15) rotate(-6deg) translateX(0)'], [0.6, 'scale(1.28) rotate(-12deg) translateX(6%)'], [1, 'scale(1) rotate(0deg) translateX(0)']]), { duration: 1300 }],
  gift: [F([[0, 'rotate(0deg) scale(1)'], [0.1, 'rotate(-12deg) scale(1)'], [0.2, 'rotate(12deg) scale(1)'], [0.3, 'rotate(-12deg) scale(1)'], [0.4, 'rotate(12deg) scale(1)'], [0.5, 'rotate(0deg) scale(1)'], [0.64, 'rotate(0deg) scale(1.4)'], [0.8, 'rotate(0deg) scale(.92)'], [1, 'rotate(0deg) scale(1)']]), { duration: 1500, easing: 'linear' }],
  trophy: [F([[0, 'translateY(0) scale(1)', NOGLOW(GOLD)], [0.35, 'translateY(-16%) scale(1.22)', GLOW(GOLD, 14)], [0.7, 'translateY(-12%) scale(1.18)', GLOW(GOLD, 10)], [1, 'translateY(0) scale(1)', NOGLOW(GOLD)]]), { duration: 1700 }],
  crown: [F([[0, 'scale(1) rotate(0deg)', NOGLOW(GOLD)], [0.1, 'scale(.9) rotate(-4deg)'], [0.2, 'scale(.9) rotate(-4deg)'], [0.3, 'scale(1.15) rotate(4deg)', GLOW(GOLD, 12)], [0.4, 'scale(1.15) rotate(-4deg)'], [0.5, 'scale(1.15) rotate(4deg)'], [0.6, 'scale(1.15) rotate(-4deg)'], [0.7, 'scale(1.15) rotate(4deg)', GLOW(GOLD, 12)], [1, 'scale(1) rotate(0deg)', NOGLOW(GOLD)]]), { duration: 1400 }],
  toss: [F([[0, 'translateY(0) rotate(0deg)'], [0.45, 'translateY(-90%) rotate(200deg)'], [0.82, 'translateY(0) rotate(360deg)'], [0.9, 'translateY(-6%) rotate(360deg)'], [1, 'translateY(0) rotate(360deg)']]), { duration: 1500, easing: 'linear' }],
  clap: [F([[0, 'scale(1)'], [0.12, 'scale(.82)'], [0.25, 'scale(1.12)'], [0.37, 'scale(.82)'], [0.5, 'scale(1.12)'], [0.62, 'scale(.82)'], [0.75, 'scale(1.12)'], [1, 'scale(1)']]), { duration: 1100, easing: 'linear' }],
  muscle: [F([[0, 'scale(1) rotate(0deg)'], [0.2, 'scale(1.3) rotate(-10deg)'], [0.35, 'scale(1.15) rotate(4deg)'], [0.5, 'scale(1.32) rotate(-10deg)'], [0.65, 'scale(1.15) rotate(4deg)'], [1, 'scale(1) rotate(0deg)']]), { duration: 1400 }],
  pray: [F([[0, 'translateY(0) scale(1)', NOGLOW(GOLD)], [0.35, 'translateY(6%) scale(.94)', GLOW(GOLD, 12)], [0.65, 'translateY(6%) scale(.94)', GLOW(GOLD, 12)], [1, 'translateY(0) scale(1)', NOGLOW(GOLD)]]), { duration: 2000 }],
  hug: [F([[0, 'scale(1, 1)'], [0.2, 'scale(1.25, .85)'], [0.4, 'scale(1, 1)'], [0.6, 'scale(1.25, .85)'], [0.8, 'scale(1, 1)'], [1, 'scale(1, 1)']]), { duration: 1400 }],
  down: [F([[0, 'translateY(0) rotate(0deg)'], [0.3, 'translateY(16%) rotate(-12deg)'], [0.6, 'translateY(16%) rotate(-12deg)'], [1, 'translateY(0) rotate(0deg)']]), { duration: 1500 }],
  pokeR: [F([[0, 'translateX(0)'], [0.15, 'translateX(25%)'], [0.3, 'translateX(0)'], [0.45, 'translateX(25%)'], [0.6, 'translateX(0)'], [1, 'translateX(0)']]), { duration: 1200 }],
  pokeL: [F([[0, 'translateX(0)'], [0.15, 'translateX(-25%)'], [0.3, 'translateX(0)'], [0.45, 'translateX(-25%)'], [0.6, 'translateX(0)'], [1, 'translateX(0)']]), { duration: 1200 }],
  pokeU: [F([[0, 'translateY(0)'], [0.15, 'translateY(-25%)'], [0.3, 'translateY(0)'], [0.45, 'translateY(-25%)'], [0.6, 'translateY(0)'], [1, 'translateY(0)']]), { duration: 1200 }],
  pokeD: [F([[0, 'translateY(0)'], [0.15, 'translateY(25%)'], [0.3, 'translateY(0)'], [0.45, 'translateY(25%)'], [0.6, 'translateY(0)'], [1, 'translateY(0)']]), { duration: 1200 }],
  angry: [F([[0, 'translateX(0) scale(1)', NOGLOW(RED)], [0.1, 'translateX(-7%) scale(1.15)', GLOW(RED)], [0.2, 'translateX(7%) scale(1.15)'], [0.3, 'translateX(-6%) scale(1.15)'], [0.4, 'translateX(6%) scale(1.12)'], [0.5, 'translateX(-4%) scale(1.1)'], [0.62, 'translateX(3%) scale(1.05)', GLOW(RED)], [1, 'translateX(0) scale(1)', NOGLOW(RED)]]), { duration: 1300 }],
  cold: [F([[0, 'translateX(0) rotate(0deg)', NOGLOW(ICE)], ...shake(0.06, 0.8, 14, 3, 2), [0.86, 'translateX(0) rotate(0deg)', GLOW(ICE)], [1, 'translateX(0) rotate(0deg)', NOGLOW(ICE)]]), { duration: 1500, easing: 'linear' }],
  hot: [F([[0, 'scale(1) rotate(0deg)', NOGLOW(RED)], [0.2, 'scale(1.15) rotate(-6deg)', GLOW(RED)], [0.4, 'scale(1.1) rotate(5deg)'], [0.6, 'scale(1.15) rotate(-4deg)'], [0.8, 'scale(1.05) rotate(2deg)', GLOW(RED)], [1, 'scale(1) rotate(0deg)', NOGLOW(RED)]]), { duration: 1600 }],
  sun: [F([[0, 'rotate(0deg) scale(1)', NOGLOW(GOLD)], [0.5, 'rotate(180deg) scale(1.2)', GLOW(GOLD, 16)], [1, 'rotate(360deg) scale(1)', NOGLOW(GOLD)]]), { duration: 2400 }],
  sleep: [F([[0, 'scale(1) rotate(0deg)'], [0.25, 'scale(1.06) rotate(-6deg)'], [0.5, 'scale(1) rotate(-8deg)'], [0.75, 'scale(1.06) rotate(-6deg)'], [1, 'scale(1) rotate(0deg)']]), { duration: 2600 }],
  dead: [F([[0, 'rotate(0deg)'], [0.3, 'rotate(-95deg)'], [0.38, 'rotate(-82deg)'], [0.44, 'rotate(-90deg)'], [0.75, 'rotate(-90deg)'], [1, 'rotate(0deg)']]), { duration: 2000, origin: '50% 85%' }],
  melt: [F([[0, 'translateY(0) scale(1, 1)'], [0.4, 'translateY(20%) scale(1.15, .55)'], [0.7, 'translateY(20%) scale(1.15, .55)'], [1, 'translateY(0) scale(1, 1)']]), { duration: 2200, origin: '50% 100%' }],
  flip: [F([[0, 'rotate(0deg)'], [0.35, 'rotate(180deg)'], [0.65, 'rotate(180deg)'], [1, 'rotate(360deg)']]), { duration: 2000 }],
  crazy: [F([[0, 'rotate(0deg) scale(1)'], [0.15, 'rotate(25deg) scale(1.2)'], [0.3, 'rotate(-30deg) scale(.9)'], [0.45, 'rotate(20deg) scale(1.15)'], [0.6, 'rotate(-15deg) scale(.95)'], [0.8, 'rotate(8deg) scale(1.05)'], [1, 'rotate(0deg) scale(1)']]), { duration: 1500 }],
  eyes: [F([[0, 'translateX(0)'], [0.15, 'translateX(-14%)'], [0.4, 'translateX(-14%)'], [0.55, 'translateX(14%)'], [0.8, 'translateX(14%)'], [1, 'translateX(0)']]), { duration: 1800 }],
  shh: [F([[0, 'scale(1)'], [0.3, 'scale(.78)'], [0.7, 'scale(.78)'], [1, 'scale(1)']]), { duration: 1800 }],
  facepalm: [F([[0, 'rotate(0deg) translateY(0)'], [0.3, 'rotate(16deg) translateY(6%)'], [0.7, 'rotate(16deg) translateY(6%)'], [1, 'rotate(0deg) translateY(0)']]), { duration: 2000, origin: '50% 100%' }],
  shrug: [F([[0, 'translateY(0)'], [0.2, 'translateY(-14%)'], [0.4, 'translateY(0)'], [0.6, 'translateY(-14%)'], [0.8, 'translateY(0)'], [1, 'translateY(0)']]), { duration: 1200 }],
  nod: [F([[0, 'translateY(0) rotate(0deg)'], [0.2, 'translateY(6%) rotate(3deg)'], [0.4, 'translateY(0) rotate(0deg)'], [0.6, 'translateY(6%) rotate(3deg)'], [0.8, 'translateY(0) rotate(0deg)'], [1, 'translateY(0) rotate(0deg)']]), { duration: 1300 }],
  rocket: [F([[0, 'translate(0, 0)', null, 1], [0.12, 'translate(-4%, 6%)'], [0.18, 'translate(3%, 4%)'], [0.24, 'translate(-2%, 6%)', null, 1], [0.44, 'translate(160%, -260%)', null, 0], [0.47, 'translate(-160%, 260%)', null, 0], [0.8, 'translate(4%, -6%)', null, 1], [1, 'translate(0, 0)', null, 1]]), { duration: 1800, easing: 'linear' }],
  money: [F([[0, 'rotateY(0deg) scale(1)'], [0.5, 'rotateY(540deg) scale(1.3)'], [0.8, 'rotateY(720deg) scale(.95)'], [1, 'rotateY(720deg) scale(1)']]), { duration: 1400 }],
  dance: [F([[0, 'translate(0, 0) rotate(0deg)'], [0.125, 'translate(-8%, -6%) rotate(-12deg)'], [0.25, 'translate(0, 0) rotate(0deg)'], [0.375, 'translate(8%, -6%) rotate(12deg)'], [0.5, 'translate(0, 0) rotate(0deg)'], [0.625, 'translate(-8%, -6%) rotate(-12deg)'], [0.75, 'translate(0, 0) rotate(0deg)'], [0.875, 'translate(8%, -6%) rotate(12deg)'], [1, 'translate(0, 0) rotate(0deg)']]), { duration: 1600, easing: 'linear' }],
  bop: [F([[0, 'translateY(0) rotate(0deg)'], [0.25, 'translateY(-10%) rotate(-8deg)'], [0.5, 'translateY(0) rotate(0deg)'], [0.75, 'translateY(-10%) rotate(8deg)'], [1, 'translateY(0) rotate(0deg)']]), { duration: 700, iterations: 3, easing: 'linear' }],
  drink: [F([[0, 'rotate(0deg)'], [0.2, 'rotate(-22deg)'], [0.32, 'rotate(10deg)'], [0.44, 'rotate(-6deg)'], [0.56, 'rotate(3deg)'], [0.7, 'rotate(0deg)'], [1, 'rotate(0deg)']]), { duration: 1200, origin: '50% 90%' }],
  warm: [F([[0, 'rotate(0deg) translateY(0)'], [0.3, 'rotate(-6deg) translateY(-6%)'], [0.6, 'rotate(4deg) translateY(-3%)'], [1, 'rotate(0deg) translateY(0)']]), { duration: 2000 }],
  munch: [F([[0, 'scale(1, 1) rotate(0deg)'], [0.15, 'scale(.88, 1.08) rotate(-5deg)'], [0.3, 'scale(1.08, .92) rotate(4deg)'], [0.45, 'scale(.88, 1.08) rotate(-5deg)'], [0.6, 'scale(1.08, .92) rotate(4deg)'], [0.75, 'scale(.94, 1.04) rotate(-2deg)'], [1, 'scale(1, 1) rotate(0deg)']]), { duration: 1300 }],
  flower: [F([[0, 'rotate(0deg)'], [0.25, 'rotate(-14deg)'], [0.5, 'rotate(10deg)'], [0.75, 'rotate(-6deg)'], [1, 'rotate(0deg)']]), { duration: 2200, origin: '50% 100%' }],
  ball: [F([[0, 'translateY(0) scale(1, 1) rotate(0deg)'], [0.18, 'translateY(-70%) scale(1, 1) rotate(120deg)'], [0.34, 'translateY(0) scale(1.15, .85) rotate(240deg)'], [0.48, 'translateY(-35%) scale(1, 1) rotate(300deg)'], [0.6, 'translateY(0) scale(1.08, .92) rotate(340deg)'], [0.7, 'translateY(-12%) scale(1, 1) rotate(355deg)'], [0.8, 'translateY(0) scale(1, 1) rotate(360deg)'], [1, 'translateY(0) scale(1, 1) rotate(360deg)']]), { duration: 1600, easing: 'linear' }],
  vroom: [F([[0, 'translateX(0) rotate(0deg)'], ...shake(0.05, 0.4, 8, 2, 1), [0.55, 'translateX(-10%) rotate(0deg)'], [0.7, 'translateX(12%) rotate(0deg)'], [1, 'translateX(0) rotate(0deg)']]), { duration: 1400 }],
  twinkle: [F([[0, 'scale(1)', 'brightness(1)'], [0.15, 'scale(1.08)', 'brightness(1.4)'], [0.3, 'scale(1)', 'brightness(1)'], [0.45, 'scale(1.08)', 'brightness(1.4)'], [0.6, 'scale(1)', 'brightness(1)'], [0.75, 'scale(1.08)', 'brightness(1.4)'], [1, 'scale(1)', 'brightness(1)']]), { duration: 1800 }],
  glow: [F([[0, 'scale(1)', NOGLOW(ORANGE)], [0.25, 'scale(1.1)', GLOW(ORANGE, 14)], [0.5, 'scale(1)', GLOW(ORANGE, 4)], [0.75, 'scale(1.1)', GLOW(ORANGE, 14)], [1, 'scale(1)', NOGLOW(ORANGE)]]), { duration: 1800 }],
  zap: [F([[0, 'translateX(0)', 'brightness(1)', 1], [0.1, 'translateX(-4%)', 'brightness(1.8)', 0.3], [0.2, 'translateX(4%)', 'brightness(1)', 1], [0.3, 'translateX(-2%)', 'brightness(1.8)', 0.4], [0.42, 'translateX(0)', 'brightness(1.2)', 1], [1, 'translateX(0)', 'brightness(1)', 1]]), { duration: 1200, easing: 'linear' }],
  bomb: [F([[0, 'translateX(0) rotate(0deg) scale(1)', null, 1], ...shake(0.04, 0.46, 10, 6, 4), [0.5, 'translateX(0) rotate(0deg) scale(1.1)', null, 1], [0.6, 'translateX(0) rotate(0deg) scale(1.9)', null, 0], [0.61, 'translateX(0) rotate(0deg) scale(.3)', null, 0], [0.85, 'translateX(0) rotate(0deg) scale(1.08)', null, 1], [1, 'translateX(0) rotate(0deg) scale(1)', null, 1]]), { duration: 1800, easing: 'linear' }],
  stamp: [F([[0, 'scale(3) rotate(-25deg)', null, 0], [0.28, 'scale(.88) rotate(0deg)', null, 1], [0.4, 'scale(1.08) rotate(0deg)'], [0.55, 'scale(1) rotate(0deg)'], [1, 'scale(1) rotate(0deg)']]), { duration: 1000 }],
  ring: [F([[0, 'rotate(0deg)'], ...Array.from({ length: 12 }, (_, i) => [0.04 + i * 0.03, `rotate(${i % 2 ? 14 : -14}deg)`]), [0.42, 'rotate(0deg)'], ...Array.from({ length: 12 }, (_, i) => [0.5 + i * 0.03, `rotate(${i % 2 ? 14 : -14}deg)`]), [0.88, 'rotate(0deg)'], [1, 'rotate(0deg)']]), { duration: 1800, easing: 'linear', origin: '50% 20%' }],
  bulb: [F([[0, 'scale(1)', NOGLOW(GOLD), 0.35], [0.1, 'scale(1)', null, 1], [0.16, 'scale(1)', null, 0.4], [0.24, 'scale(1.1)', GLOW(GOLD, 14), 1], [0.7, 'scale(1.06)', GLOW(GOLD, 12), 1], [1, 'scale(1)', NOGLOW(GOLD), 1]]), { duration: 1600, easing: 'linear' }],
  splash: [F([[0, 'translateX(0) rotate(0deg)'], [0.25, 'translateX(-8%) rotate(-8deg)'], [0.5, 'translateX(8%) rotate(8deg)'], [0.75, 'translateX(-4%) rotate(-4deg)'], [1, 'translateX(0) rotate(0deg)']]), { duration: 1600 }],
  hop: [F([[0, 'translateY(0) scale(1, 1)'], [0.1, 'translateY(0) scale(1.1, .9)'], [0.25, 'translateY(-28%) scale(.95, 1.05)'], [0.4, 'translateY(0) scale(1.1, .9)'], [0.55, 'translateY(-20%) scale(.95, 1.05)'], [0.7, 'translateY(0) scale(1.05, .95)'], [1, 'translateY(0) scale(1, 1)']]), { duration: 1300, origin: '50% 100%' }],
  robot: [F([[0, 'translate(0, 0) rotate(0deg)'], [0.2, 'translate(-8%, 0) rotate(-8deg)'], [0.4, 'translate(8%, 0) rotate(8deg)'], [0.6, 'translate(0, -8%) rotate(0deg)'], [0.8, 'translate(0, 0) rotate(0deg)'], [1, 'translate(0, 0) rotate(0deg)']]), { duration: 1600, easing: 'steps(10)' }],
};
// What flies out of an emoji as it moves.
const BURST = { party: 'confetti', gift: 'confetti', trophy: 'confetti', toss: 'confetti', love: 'hearts', kiss: 'hearts', hug: 'hearts', beat: 'hearts',
  spin: 'stars', clap: 'stars', stamp: 'stars', crown: 'stars', twinkle: 'stars', pray: 'stars', sleep: 'zzz', bop: 'notes', dance: 'notes', money: 'coins',
  rocket: 'smoke', vroom: 'smoke', drink: 'bubbles', flower: 'petals', warm: 'steam', angry: 'steam', bomb: 'sparks', zap: 'sparks', sad: 'tears', cold: 'flakes' };

// How a message with words that play an effect moves: gently, it's text.
const BUB = {
  bounce: [F([[0, 'translateY(0)'], [0.16, 'translateY(-12px)'], [0.32, 'translateY(0)'], [0.46, 'translateY(-6px)'], [0.6, 'translateY(0)'], [1, 'translateY(0)']]), { duration: 1300 }],
  pulse: [F([[0, 'scale(1)'], [0.12, 'scale(1.07)'], [0.24, 'scale(1)'], [0.36, 'scale(1.05)'], [0.5, 'scale(1)'], [1, 'scale(1)']]), { duration: 1300, iterations: 2 }],
  shake: [F([[0, 'translateX(0) rotate(0deg)'], ...shake(0.06, 0.62, 9, 7, 1.5, 'px'), [0.75, 'translateX(0) rotate(0deg)'], [1, 'translateX(0) rotate(0deg)']]), { duration: 1000, easing: 'linear' }],
  wiggle: [F([[0, 'rotate(0deg)'], [0.12, 'rotate(-3deg)'], [0.26, 'rotate(3deg)'], [0.4, 'rotate(-2.5deg)'], [0.54, 'rotate(2deg)'], [0.7, 'rotate(-1deg)'], [1, 'rotate(0deg)']]), { duration: 1300 }],
  sway: [F([[0, 'rotate(0deg)'], [0.25, 'rotate(-2.5deg)'], [0.55, 'rotate(2deg)'], [0.8, 'rotate(-1deg)'], [1, 'rotate(0deg)']]), { duration: 2400, origin: '50% 100%' }],
  float: [F([[0, 'translateY(0)'], [0.45, 'translateY(-9px)'], [1, 'translateY(0)']]), { duration: 2600 }],
  zoom: [F([[0, 'scale(1)'], [0.3, 'scale(1.1)'], [0.55, 'scale(.97)'], [0.75, 'scale(1.02)'], [1, 'scale(1)']]), { duration: 900 }],
  squeeze: [F([[0, 'scale(1, 1)'], [0.2, 'scale(1.05, .94)'], [0.4, 'scale(1, 1)'], [0.6, 'scale(1.05, .94)'], [0.8, 'scale(1, 1)'], [1, 'scale(1, 1)']]), { duration: 1500 }],
  drop: [F([[0, 'translateY(0)'], [0.2, 'translateY(-16px)'], [0.36, 'translateY(3px)'], [0.5, 'translateY(-4px)'], [0.64, 'translateY(0)'], [1, 'translateY(0)']]), { duration: 1100 }],
  tilt: [F([[0, 'rotate(0deg)'], [0.2, 'rotate(-4deg)'], [0.4, 'rotate(3deg)'], [0.6, 'rotate(-1.5deg)'], [1, 'rotate(0deg)']]), { duration: 1000 }],
  shiver: [F([[0, 'translateX(0) rotate(0deg)'], ...shake(0.05, 0.75, 16, 2, 0.5, 'px'), [0.85, 'translateX(0) rotate(0deg)'], [1, 'translateX(0) rotate(0deg)']]), { duration: 1300, easing: 'linear' }],
  rise: [F([[0, 'translateY(0)'], [0.35, 'translateY(-10px)'], [0.7, 'translateY(-2px)'], [1, 'translateY(0)']]), { duration: 2000 }],
  launch: [F([[0, 'translateY(0) scale(1, 1)'], [0.2, 'translateY(3px) scale(1.03, .95)'], [0.4, 'translateY(-16px) scale(.98, 1.03)'], [0.7, 'translateY(2px) scale(1, 1)'], [1, 'translateY(0) scale(1, 1)']]), { duration: 1200 }],
  glow: [F([[0, 'scale(1)', NOGLOW(GOLD)], [0.3, 'scale(1.03)', GLOW(GOLD, 14)], [0.7, 'scale(1.01)', GLOW(GOLD, 10)], [1, 'scale(1)', NOGLOW(GOLD)]]), { duration: 2600 }],
};

// bub: the whole message moves (BUB), not just the emoji in it (KEYS).
function mark(id, kind, bub = false) {
  const set = bub ? BUB : KEYS, k = set[kind] ? kind : bub ? '' : 'pop';
  if (!k) return;
  const o = set[k][1];
  live.set(id, { k, bub, start: performance.now(), total: o.duration * (o.iterations || 1) + 100 });
  H.repaint?.();
}
// A message with an effect's words: the sign lights up, or the message moves.
function phrase(id, name) {
  if (name === 'emily') mark(id, 'neon');
  else if (BY[name]?.move) mark(id, BY[name].move, true);
}

// After the chat is drawn again: the elements are new, so the animations
// carry on from where they were.
export function after(root) {
  if (!live.size || !root) return;
  const t = performance.now();
  for (const [id, a] of live) {
    const gone = t - a.start;
    if (gone > a.total) { live.delete(id); continue; }
    const bub = root.querySelector(`.msg[data-id="${window.CSS?.escape ? CSS.escape(id) : id}"] .bub`);
    const el = a.bub ? bub : bub?.querySelector('.txt');
    if (!el || el.dataset.fx === String(a.start)) continue;
    el.dataset.fx = a.start;
    const [frames, o] = (a.bub ? BUB : KEYS)[a.k];
    if (calm() && a.k !== 'neon') continue;
    if (o.origin) el.style.transformOrigin = o.origin;
    const an = el.animate(frames, { duration: o.duration, iterations: o.iterations || 1, easing: o.easing || 'ease-in-out' });
    an.currentTime = gone;
    if (gone < 120 && !a.bub && BURST[a.k]) setTimeout(() => burstAt(bub, BURST[a.k]), 80);
  }
}

/* ---------- the screen effects ---------- */

let cvs = null, g = null, W = 0, Hh = 0, dpr = 1, raf = 0, prev = 0, clock = 0;
let parts = [], born = [];
const spawns = [];

function ensure() {
  if (cvs?.isConnected) return;
  cvs = document.createElement('canvas');
  cvs.className = 'fx';
  cvs.setAttribute('aria-hidden', 'true');
  document.body.append(cvs);
  g = cvs.getContext('2d');
  size();
}
function size() {
  if (!cvs) return;
  dpr = Math.min(2, devicePixelRatio || 1);
  W = innerWidth; Hh = innerHeight;
  cvs.width = Math.round(W * dpr); cvs.height = Math.round(Hh * dpr);
}
addEventListener('resize', size);

// A thing on screen. It fades in for fin seconds and out for fout before its
// life ends; top: drawn over the rest. Returns it, to change it later.
const add = p => { const o = { age: 0, life: 6, x: 0, y: 0, vx: 0, vy: 0, r: 0, vr: 0, s: 10, ph: rnd(0, TAU), ...p }; born.push(o); return o; };
// n things, one every `every` seconds, starting `wait` seconds from now.
const spawn = (n, every, fn, wait = 0) => spawns.push({ n, every, fn, next: clock + wait });

function start() {
  ensure();
  if (raf) return;
  prev = performance.now();
  raf = requestAnimationFrame(frame);
}
function frame(t) {
  const dt = Math.min(0.05, (t - prev) / 1000);
  prev = t;
  clock += dt;
  for (let i = spawns.length - 1; i >= 0; i--) {
    const s = spawns[i];
    while (s.n > 0 && s.next <= clock) { s.fn(); s.n--; s.next += s.every; }
    if (s.n <= 0) spawns.splice(i, 1);
  }
  parts.push(...born);
  born = [];
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, Hh);
  let n = 0;
  const tops = [];
  for (const p of parts) {
    p.age += dt;
    if (p.age >= p.life || (p.up && p.y < -p.s * 2.2) || (p.down && p.y > Hh + p.s * 2)) { p.end?.(p); continue; }
    // Something that can't be drawn goes, and the rest carry on.
    try { step(p, dt); if (p.top) tops.push(p); else draw(p); } catch { continue; }
    parts[n++] = p;
  }
  parts.length = n;
  for (const p of tops) try { draw(p); } catch {}
  if (parts.length || born.length || spawns.length) raf = requestAnimationFrame(frame);
  else { raf = 0; g.clearRect(0, 0, W, Hh); cvs.remove(); cvs = null; }
}

function step(p, dt) {
  p.vx += (p.ax || 0) * dt;
  p.vy += (p.ay || 0) * dt;
  if (p.drag) { const k = Math.exp(-p.drag * dt); p.vx *= k; p.vy *= k; }
  p.x += p.vx * dt + (p.sway ? Math.cos(p.age * (p.swf || 1.5) + p.ph) * p.sway * dt : 0);
  p.y += p.vy * dt;
  p.r += p.vr * dt;
  if (p.tick) p.tick(p);
}

// Fades in and out at the ends of its life (or stays: fade false).
const alpha = p => (p.fade === false ? 1 : Math.max(0, Math.min(1, p.age / (p.fin || 0.2), (p.life - p.age) / (p.fout || 0.6))));

function draw(p) {
  const a = alpha(p);
  if (a <= 0) return;
  g.save();
  try {
    g.globalAlpha = a;
    DRAW[p.kind]?.(p, a);
  } finally { g.restore(); }
}

// A colour-tinted veil over the whole screen, at its darkest midway.
const swell = p => Math.min(1, Math.sin(Math.PI * clamp(p.age / p.life)) * 1.6);

const DRAW = {
  veil(p) {
    g.globalAlpha = swell(p) * p.dark;
    const grd = g.createLinearGradient(0, 0, 0, Hh);
    grd.addColorStop(0, p.top); grd.addColorStop(1, p.bottom);
    g.fillStyle = grd;
    g.fillRect(0, 0, W, Hh);
  },
  // A warm glow pressing in from the edges, beating.
  hugglow(p) {
    g.globalAlpha = swell(p) * (0.75 + 0.25 * Math.sin(p.age * 4.2));
    const r = Math.hypot(W, Hh) / 2, grd = g.createRadialGradient(W / 2, Hh / 2, r * 0.3, W / 2, Hh / 2, r);
    grd.addColorStop(0, 'rgba(255,170,190,0)'); grd.addColorStop(0.6, 'rgba(255,140,170,.35)'); grd.addColorStop(1, 'rgba(255,100,150,.75)');
    g.fillStyle = grd;
    g.fillRect(0, 0, W, Hh);
  },
  flash(p) {
    const k = clamp(p.age / p.life);
    g.globalAlpha = (1 - k) ** 2 * (p.o || 0.55);
    const R = Math.hypot(W, Hh) * (0.25 + 0.5 * out3(k)), grd = g.createRadialGradient(p.x, p.y, 0, p.x, p.y, R);
    grd.addColorStop(0, 'rgba(255,250,220,1)'); grd.addColorStop(0.3, 'rgba(255,190,90,.7)'); grd.addColorStop(1, 'rgba(255,120,40,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, W, Hh);
  },
  // The stage goes dark, with one light down to the floor.
  spot(p) {
    g.globalAlpha = swell(p) * 0.9;
    g.fillStyle = 'rgba(8,8,14,.78)';
    g.fillRect(0, 0, W, Hh);
    g.globalCompositeOperation = 'lighter';
    const grd = g.createLinearGradient(0, 0, 0, p.y);
    grd.addColorStop(0, 'rgba(255,245,210,.04)'); grd.addColorStop(1, 'rgba(255,245,210,.3)');
    g.fillStyle = grd;
    g.beginPath(); g.moveTo(p.x - W * 0.05, -10); g.lineTo(p.x + W * 0.05, -10); g.lineTo(p.x + p.s, p.y); g.lineTo(p.x - p.s, p.y); g.closePath(); g.fill();
    g.beginPath(); g.ellipse(p.x, p.y, p.s, p.s * 0.2, 0, 0, TAU); g.fill();
  },
  rays(p) {
    g.globalAlpha = swell(p) * (p.o || 0.5);
    g.translate(p.x, p.y);
    g.rotate(p.age * 0.35);
    const grd = g.createRadialGradient(0, 0, 0, 0, 0, p.s);
    grd.addColorStop(0, p.color); grd.addColorStop(1, 'rgba(255,210,80,0)');
    g.fillStyle = grd;
    for (let i = 0; i < 16; i++) { g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, p.s, i * TAU / 16, i * TAU / 16 + TAU / 32); g.closePath(); g.fill(); }
  },
  balloon(p) {
    const s = p.s;
    g.translate(p.x, p.y);
    g.rotate(Math.sin(p.age * 1.6 + p.ph) * 0.12);
    g.strokeStyle = 'rgba(70,72,82,.5)';
    g.lineWidth = 1.3;
    g.beginPath();
    g.moveTo(0, s * 0.56);
    const w = Math.sin(p.age * 3 + p.ph) * s * 0.12;
    g.bezierCurveTo(w + s * 0.14, s * 0.85, -w - s * 0.14, s * 1.15, w * 0.5, s * 1.5);
    g.stroke();
    g.fillStyle = p.color;
    g.beginPath(); g.moveTo(-s * 0.075, s * 0.585); g.lineTo(s * 0.075, s * 0.585); g.lineTo(0, s * 0.5); g.closePath(); g.fill();
    const grd = g.createRadialGradient(-s * 0.16, -s * 0.2, s * 0.04, 0, 0, s * 0.62);
    grd.addColorStop(0, p.light);
    grd.addColorStop(1, p.color);
    g.fillStyle = grd;
    g.beginPath(); g.ellipse(0, 0, s * 0.42, s * 0.52, 0, 0, TAU); g.fill();
    g.fillStyle = 'rgba(255,255,255,.5)';
    g.beginPath(); g.ellipse(-s * 0.17, -s * 0.24, s * 0.065, s * 0.13, -0.45, 0, TAU); g.fill();
  },
  conf(p) {
    g.translate(p.x, p.y);
    g.rotate(p.r);
    g.scale(1, Math.cos(p.age * p.flip + p.ph));
    g.fillStyle = p.color;
    if (p.round) { g.beginPath(); g.arc(0, 0, p.s * 0.4, 0, TAU); g.fill(); } else g.fillRect(-p.s / 2, -p.s * 0.28, p.s, p.s * 0.56);
  },
  heart(p) {
    g.translate(p.x, p.y);
    g.rotate(p.r + Math.sin(p.age * 2 + p.ph) * 0.15);
    const k = 1 + 0.07 * Math.sin(p.age * 9 + p.ph);
    g.scale(k, k);
    heart(p.s);
    g.fillStyle = p.color;
    g.fill();
    g.fillStyle = 'rgba(255,255,255,.35)';
    g.beginPath(); g.ellipse(-p.s * 0.22, -p.s * 0.2, p.s * 0.09, p.s * 0.06, -0.6, 0, TAU); g.fill();
  },
  // One big heart that beats, then bursts.
  bigheart(p) {
    const t = p.age, beat = t % 0.85;
    const k = back(clamp(t / 0.45)) * (1 + 0.1 * bump(beat, 0, 0.14) + 0.07 * bump(beat, 0.2, 0.34)) * (t > 2.2 ? 1 + (t - 2.2) * 2.2 : 1);
    g.translate(p.x, p.y);
    g.scale(k, k);
    g.shadowColor = 'rgba(255,40,90,.55)'; g.shadowBlur = 40;
    heart(p.s);
    const grd = g.createLinearGradient(0, -p.s * 0.5, 0, p.s * 0.35);
    grd.addColorStop(0, '#ff6b8b'); grd.addColorStop(1, '#e5383b');
    g.fillStyle = grd;
    g.fill();
    g.shadowBlur = 0;
    g.fillStyle = 'rgba(255,255,255,.35)';
    g.beginPath(); g.ellipse(-p.s * 0.24, -p.s * 0.24, p.s * 0.08, p.s * 0.05, -0.6, 0, TAU); g.fill();
  },
  spark(p) {
    g.globalCompositeOperation = 'lighter';
    const k = 1 - p.age / p.life;
    g.strokeStyle = p.color;
    g.lineWidth = p.s * k;
    g.lineCap = 'round';
    g.beginPath(); g.moveTo(p.x - p.vx * 0.045, p.y - p.vy * 0.045); g.lineTo(p.x, p.y); g.stroke();
  },
  rocket(p) {
    g.globalCompositeOperation = 'lighter';
    g.strokeStyle = p.color;
    g.lineWidth = 2.6;
    g.lineCap = 'round';
    g.beginPath(); g.moveTo(p.x - p.vx * 0.06, p.y - p.vy * 0.06); g.lineTo(p.x, p.y); g.stroke();
  },
  flake(p) {
    g.translate(p.x, p.y);
    if (p.big) {
      g.rotate(p.r);
      g.strokeStyle = 'rgba(120,160,210,.55)'; g.lineWidth = 3.4; g.lineCap = 'round';
      flake(p.s); g.stroke();
      g.strokeStyle = '#fff'; g.lineWidth = 1.6;
      flake(p.s); g.stroke();
    } else {
      g.fillStyle = 'rgba(110,150,200,.45)';
      g.beginPath(); g.arc(0, 0, p.s + 1, 0, TAU); g.fill();
      g.fillStyle = '#fff';
      g.beginPath(); g.arc(0, 0, p.s, 0, TAU); g.fill();
    }
  },
  // Snow piling up along the bottom.
  drift(p) {
    const h = p.h * out3(clamp(p.age / (p.life * 0.7)));
    g.fillStyle = '#fff';
    g.shadowColor = 'rgba(110,140,185,.55)'; g.shadowBlur = 12;
    g.beginPath(); g.moveTo(0, Hh);
    for (let x = 0; x <= W + 20; x += 20) g.lineTo(x, Hh - h * (0.75 + 0.25 * Math.sin(x * 0.013 + p.ph) * Math.cos(x * 0.007)));
    g.lineTo(W, Hh); g.closePath(); g.fill();
  },
  star(p, a) {
    g.globalAlpha = a * (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(p.age * p.tw + p.ph)));
    g.translate(p.x, p.y);
    g.rotate(p.r);
    sparkle(p.s);
    g.fillStyle = p.color;
    g.fill();
  },
  shoot(p) {
    g.translate(p.x, p.y);
    g.rotate(Math.atan2(p.vy, p.vx));
    const grd = g.createLinearGradient(-p.tail, 0, 0, 0);
    grd.addColorStop(0, 'rgba(255,255,255,0)'); grd.addColorStop(1, 'rgba(255,250,220,.95)');
    g.strokeStyle = grd; g.lineWidth = p.s; g.lineCap = 'round';
    g.beginPath(); g.moveTo(-p.tail, 0); g.lineTo(0, 0); g.stroke();
    g.fillStyle = '#fff'; g.shadowColor = 'rgba(255,240,180,.95)'; g.shadowBlur = 16;
    g.beginPath(); g.arc(0, 0, p.s * 1.2, 0, TAU); g.fill();
  },
  moon(p) {
    g.translate(p.x, p.y);
    g.save();
    g.beginPath(); g.arc(0, 0, p.s, 0, TAU); g.clip();
    g.beginPath(); g.arc(0, 0, p.s, 0, TAU); g.arc(p.s * 0.45, -p.s * 0.25, p.s * 0.92, 0, TAU, true);
    g.fillStyle = p.tint || '#ffe9a8';
    g.shadowColor = 'rgba(255,230,150,.9)'; g.shadowBlur = 22;
    g.fill();
    g.restore();
    if (p.star) { g.translate(p.s * 0.62, -p.s * 0.2); g.rotate(0.2); star5(p.s * 0.26); g.fillStyle = p.tint || '#ffe9a8'; g.fill(); }
  },
  sun(p) {
    const R = p.s;
    g.translate(p.x, p.y);
    g.save();
    g.rotate(p.age * 0.25);
    g.globalCompositeOperation = 'lighter';
    g.fillStyle = 'rgba(255,214,120,.22)';
    for (let i = 0; i < 12; i++) { g.rotate(TAU / 12); g.beginPath(); g.moveTo(-R * 0.16, 0); g.lineTo(R * 0.16, 0); g.lineTo(0, -R * 3.2); g.closePath(); g.fill(); }
    g.restore();
    const grd = g.createRadialGradient(0, 0, R * 0.1, 0, 0, R * 1.6);
    grd.addColorStop(0, 'rgba(255,250,220,1)'); grd.addColorStop(0.45, 'rgba(255,214,110,1)'); grd.addColorStop(0.62, 'rgba(255,170,80,.55)'); grd.addColorStop(1, 'rgba(255,150,60,0)');
    g.fillStyle = grd;
    g.beginPath(); g.arc(0, 0, R * 1.6, 0, TAU); g.fill();
  },
  bird(p) {
    g.translate(p.x, p.y);
    const f = Math.sin(p.age * 9 + p.ph) * 0.5, s = p.s;
    g.strokeStyle = 'rgba(60,45,70,.75)'; g.lineWidth = Math.max(1.5, s * 0.13); g.lineCap = 'round'; g.lineJoin = 'round';
    g.beginPath();
    g.moveTo(-s, -s * f); g.quadraticCurveTo(-s * 0.45, -s * (0.35 + f * 0.3), 0, 0);
    g.quadraticCurveTo(s * 0.45, -s * (0.35 + f * 0.3), s, -s * f);
    g.stroke();
  },
  emoji(p) {
    g.translate(p.x, p.y);
    g.rotate(p.r);
    let k = p.pop ? back(clamp(p.age / p.pop)) : 1;
    if (p.pulse) k *= 1 + 0.06 * Math.sin(p.age * 7);
    if (k <= 0) return;
    g.scale(k, k);
    g.drawImage(glyph(p.e, p.s * k * dpr), -p.s / 2, -p.s / 2, p.s, p.s);
  },
  word(p) {
    g.translate(p.x, p.y);
    g.rotate(p.r);
    let k = p.pop ? back(clamp(p.age / 0.35)) : 1;
    if (p.grow) k *= 0.6 + 0.7 * p.age / p.life;
    if (k <= 0) return;
    g.scale(k, k);
    g.font = `900 ${p.s}px Outfit, system-ui, sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    if (p.stroke) { g.lineWidth = p.s * 0.14; g.lineJoin = 'round'; g.strokeStyle = p.stroke; g.strokeText(p.t, 0, 0); }
    g.fillStyle = p.color;
    g.fillText(p.t, 0, 0);
  },
  // A flower on a stem that grows from the bottom, then opens.
  flower(p) {
    const grow = out3(clamp(p.age / 0.7)), bx = p.bx ?? p.x, top = Hh + 12 - (Hh + 12 - p.y) * grow, sw = Math.sin(p.age * 1.7 + p.ph) * p.s * 0.25;
    const hx = mix(bx, p.x, grow) + sw * grow;
    g.strokeStyle = '#3f9e55'; g.lineWidth = Math.max(2, p.s * 0.09); g.lineCap = 'round';
    g.beginPath(); g.moveTo(bx, Hh + 12); g.quadraticCurveTo(mix(bx, hx, 0.3) - sw, (Hh + top) / 2, hx, top); g.stroke();
    const k = back(clamp((p.age - 0.55) / 0.6));
    if (k <= 0) return;
    g.translate(hx, top);
    g.rotate(p.r + sw * 0.01);
    g.scale(k, k);
    const n = p.n || 6, s = p.s;
    g.fillStyle = p.color;
    for (let i = 0; i < n; i++) { g.rotate(TAU / n); g.beginPath(); g.ellipse(0, -s * 0.42, s * 0.24, s * 0.42, 0, 0, TAU); g.fill(); }
    g.fillStyle = p.mid || '#ffd23f';
    g.beginPath(); g.arc(0, 0, s * 0.22, 0, TAU); g.fill();
  },
  petal(p) {
    g.translate(p.x, p.y);
    g.rotate(p.r);
    g.scale(1, Math.cos(p.age * p.flip + p.ph));
    const s = p.s;
    g.beginPath(); g.moveTo(0, -s * 0.5);
    g.bezierCurveTo(s * 0.55, -s * 0.35, s * 0.35, s * 0.45, 0, s * 0.5);
    g.bezierCurveTo(-s * 0.35, s * 0.45, -s * 0.55, -s * 0.35, 0, -s * 0.5);
    g.fillStyle = p.color; g.fill();
    g.strokeStyle = 'rgba(220,80,120,.3)'; g.lineWidth = 1; g.stroke();
  },
  // A maple leaf, five lobes and a stem.
  leaf(p) {
    g.translate(p.x, p.y);
    g.rotate(p.r);
    g.scale(Math.cos(p.age * p.flip + p.ph), 1);
    const s = p.s, OUT = [0.56, 0.5, 0.36, 0.36, 0.5];
    g.beginPath();
    for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? s * 0.22 : s * OUT[i / 2]; g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); }
    g.closePath();
    g.fillStyle = p.color; g.fill();
    g.strokeStyle = 'rgba(90,40,10,.45)'; g.lineWidth = 1.2;
    g.beginPath(); g.moveTo(0, s * 0.62); g.lineTo(0, -s * 0.3); g.stroke();
  },
  clover(p) {
    g.translate(p.x, p.y);
    g.rotate(p.r);
    g.scale(0.65 + 0.35 * Math.cos(p.age * p.flip + p.ph), 1);
    const s = p.s;
    g.fillStyle = p.color;
    for (let i = 0; i < 4; i++) { g.save(); g.rotate(i * Math.PI / 2); g.translate(0, -s * 0.26); heart(s * 0.55); g.fill(); g.restore(); }
    g.strokeStyle = p.color; g.lineWidth = Math.max(1.5, s * 0.07); g.lineCap = 'round';
    g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(s * 0.12, s * 0.35, s * 0.05, s * 0.6); g.stroke();
  },
  // A painted egg: a stripe and dots.
  egg(p) {
    g.translate(p.x, p.y);
    g.rotate(p.r);
    const s = p.s, w = s * 0.38;
    g.beginPath(); g.ellipse(0, 0, w, s * 0.42, 0, 0, Math.PI); g.ellipse(0, 0, w, s * 0.55, 0, Math.PI, TAU); g.closePath();
    g.fillStyle = p.color; g.fill();
    g.save(); g.clip();
    g.strokeStyle = p.band; g.lineWidth = s * 0.09; g.lineJoin = 'round';
    g.beginPath(); for (let i = 0; i <= 8; i++) g.lineTo(-w + (i / 8) * 2 * w, (i % 2 ? -1 : 1) * s * 0.06); g.stroke();
    g.fillStyle = p.band;
    for (const [dx, dy] of [[-0.15, -0.3], [0.13, -0.32], [0, 0.24], [-0.2, 0.2], [0.2, 0.18]]) { g.beginPath(); g.arc(dx * s, dy * s, s * 0.04, 0, TAU); g.fill(); }
    g.restore();
    g.strokeStyle = 'rgba(0,0,0,.12)'; g.lineWidth = 1; g.stroke();
    g.fillStyle = 'rgba(255,255,255,.35)';
    g.beginPath(); g.ellipse(-w * 0.4, -s * 0.2, s * 0.05, s * 0.12, -0.4, 0, TAU); g.fill();
  },
  bat(p) {
    g.translate(p.x, p.y);
    const s = p.s, f = Math.sin(p.age * 14 + p.ph);
    g.fillStyle = '#1b1026';
    g.beginPath(); g.ellipse(0, 0, s * 0.12, s * 0.2, 0, 0, TAU); g.fill();
    g.beginPath(); g.moveTo(-s * 0.08, -s * 0.14); g.lineTo(-s * 0.06, -s * 0.28); g.lineTo(0, -s * 0.17); g.lineTo(s * 0.06, -s * 0.28); g.lineTo(s * 0.08, -s * 0.14); g.closePath(); g.fill();
    for (const side of [-1, 1]) {
      g.save(); g.scale(side, 1);
      const up = -s * 0.42 * f;
      g.beginPath(); g.moveTo(s * 0.08, -s * 0.05);
      g.quadraticCurveTo(s * 0.35, up - s * 0.15, s * 0.62, up);
      g.quadraticCurveTo(s * 0.52, up * 0.3 + s * 0.08, s * 0.42, s * 0.12 + up * 0.2);
      g.quadraticCurveTo(s * 0.32, s * 0.02, s * 0.24, s * 0.14);
      g.quadraticCurveTo(s * 0.16, s * 0.05, s * 0.08, s * 0.1);
      g.closePath(); g.fill(); g.restore();
    }
  },
  // A menorah: the helper candle lights first, then the eight.
  menorah(p) {
    const s = p.s, t = p.age, gold = '#e9c46a', top = -s * 0.34;
    g.translate(p.x, p.y + (1 - out3(clamp(t / 0.6))) * s * 0.3);
    g.fillStyle = gold; g.strokeStyle = gold; g.lineCap = 'round';
    g.beginPath(); g.ellipse(0, 0, s * 0.16, s * 0.025, 0, 0, TAU); g.fill();
    g.fillRect(-s * 0.018, -s * 0.47, s * 0.036, s * 0.47);
    g.lineWidth = s * 0.018;
    for (let i = 1; i <= 4; i++) { g.beginPath(); g.arc(0, top, i * s * 0.1, 0, Math.PI); g.stroke(); }
    const spots = [[0, -s * 0.47], ...[-4, -3, -2, -1, 1, 2, 3, 4].map(i => [i * s * 0.1, top])];
    spots.forEach(([x, y], j) => {
      const ch = s * 0.085, cw = s * 0.022;
      g.fillStyle = gold; g.fillRect(x - cw * 0.9, y - s * 0.012, cw * 1.8, s * 0.018);
      g.fillStyle = j % 2 ? '#cfe3ff' : '#ffffff'; g.fillRect(x - cw / 2, y - ch, cw, ch - s * 0.01);
      const lit = t - (0.7 + j * 0.24);
      if (lit > 0) flame(x, y - ch, s * 0.05 * out3(clamp(lit / 0.25)), t, j);
    });
  },
  // A clay lamp with its flame.
  diya(p) {
    const s = p.s, k = back(clamp(p.age / 0.5));
    if (k <= 0) return;
    g.translate(p.x, p.y);
    g.scale(k, k);
    g.fillStyle = '#b5532b';
    g.beginPath(); g.ellipse(0, -s * 0.08, s * 0.5, s * 0.34, 0, 0, Math.PI); g.closePath(); g.fill();
    g.beginPath(); g.moveTo(s * 0.36, -s * 0.08); g.lineTo(s * 0.72, -s * 0.22); g.lineTo(s * 0.46, s * 0.06); g.closePath(); g.fill();
    g.fillStyle = '#7a2e12';
    g.beginPath(); g.ellipse(0, -s * 0.08, s * 0.5, s * 0.08, 0, 0, TAU); g.fill();
    g.fillStyle = '#ffd166';
    for (const dx of [-0.3, -0.1, 0.1, 0.3]) { g.beginPath(); g.arc(dx * s, s * 0.08, s * 0.035, 0, TAU); g.fill(); }
    flame(s * 0.66, -s * 0.2, s * 0.38, p.age, p.ph);
  },
  // A lantern on a string from the top of the screen (p.y: the string).
  lantern(p) {
    const s = p.s;
    g.translate(p.x, 0);
    g.rotate(Math.sin(p.age * 1.8 + p.ph) * 0.12);
    g.strokeStyle = 'rgba(230,200,140,.7)'; g.lineWidth = 1.2;
    g.beginPath(); g.moveTo(0, 0); g.lineTo(0, p.y); g.stroke();
    g.translate(0, p.y);
    g.fillStyle = '#c99a2e';
    g.beginPath(); g.moveTo(-s * 0.18, s * 0.18); g.lineTo(0, 0); g.lineTo(s * 0.18, s * 0.18); g.closePath(); g.fill();
    glow(0, s * 0.48, s * 1.1, '255,200,90', 0.5);
    g.fillStyle = 'rgba(255,214,120,.95)';
    g.beginPath(); g.moveTo(-s * 0.22, s * 0.18); g.lineTo(s * 0.22, s * 0.18); g.lineTo(s * 0.3, s * 0.45); g.lineTo(s * 0.22, s * 0.78); g.lineTo(-s * 0.22, s * 0.78); g.lineTo(-s * 0.3, s * 0.45); g.closePath(); g.fill();
    g.strokeStyle = '#a3781f'; g.lineWidth = Math.max(1, s * 0.035); g.stroke();
    g.beginPath(); g.moveTo(0, s * 0.18); g.lineTo(0, s * 0.78); g.moveTo(-s * 0.3, s * 0.45); g.lineTo(s * 0.3, s * 0.45); g.stroke();
    g.fillStyle = '#c99a2e';
    g.beginPath(); g.moveTo(-s * 0.22, s * 0.78); g.lineTo(s * 0.22, s * 0.78); g.lineTo(0, s * 0.95); g.closePath(); g.fill();
  },
  // A round red lantern with a tassel (p.y: the string).
  redlantern(p) {
    const s = p.s, sw = Math.sin(p.age * 1.6 + p.ph) * 0.1;
    g.translate(p.x, 0);
    g.rotate(sw);
    g.strokeStyle = 'rgba(120,20,20,.6)'; g.lineWidth = 1.4;
    g.beginPath(); g.moveTo(0, 0); g.lineTo(0, p.y); g.stroke();
    g.translate(0, p.y);
    glow(0, s * 0.55, s * 1.2, '255,80,40', 0.35);
    g.fillStyle = '#e8b931'; g.fillRect(-s * 0.2, 0, s * 0.4, s * 0.1);
    const grd = g.createRadialGradient(-s * 0.1, s * 0.45, s * 0.05, 0, s * 0.55, s * 0.55);
    grd.addColorStop(0, '#ff6a4d'); grd.addColorStop(1, '#c1121f');
    g.fillStyle = grd;
    g.beginPath(); g.ellipse(0, s * 0.55, s * 0.48, s * 0.45, 0, 0, TAU); g.fill();
    g.strokeStyle = 'rgba(120,10,10,.45)'; g.lineWidth = 1.2;
    for (const k of [0.6, 0.25]) { g.beginPath(); g.ellipse(0, s * 0.55, s * 0.48 * k, s * 0.45, 0, 0, TAU); g.stroke(); }
    g.fillStyle = '#e8b931'; g.fillRect(-s * 0.2, s * 0.97, s * 0.4, s * 0.1);
    g.strokeStyle = '#e8b931'; g.lineWidth = 1.5;
    for (let i = -2; i <= 2; i++) { g.beginPath(); g.moveTo(i * s * 0.03, s * 1.07); g.lineTo(i * s * 0.04 - sw * s * 0.4, s * 1.42); g.stroke(); }
  },
  // A gold coin turning (plain: no square hole).
  coin(p) {
    g.translate(p.x, p.y);
    g.rotate(p.r);
    g.scale(Math.cos(p.age * p.flip + p.ph), 1);
    const s = p.s;
    g.beginPath(); g.arc(0, 0, s * 0.5, 0, TAU);
    if (!p.plain) g.rect(s * 0.14, -s * 0.14, -s * 0.28, s * 0.28);
    g.fillStyle = '#f2c14e'; g.fill('evenodd');
    g.strokeStyle = '#c8961e'; g.lineWidth = Math.max(1, s * 0.07); g.stroke();
  },
  drop(p) {
    g.strokeStyle = 'rgba(200,220,255,.75)'; g.lineWidth = p.s; g.lineCap = 'round';
    g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03); g.stroke();
  },
  ring(p, a) {
    const k = clamp(p.age / p.life), r = p.s * out3(k) + 1;
    g.globalAlpha = a * (1 - k);
    g.strokeStyle = p.color; g.lineWidth = p.w * (1 - k) + 0.5;
    g.beginPath(); g.ellipse(p.x, p.y, r, r * (p.flat || 1), 0, 0, TAU); g.stroke();
  },
  dot(p) {
    g.fillStyle = p.color;
    g.beginPath(); g.arc(p.x, p.y, p.s, 0, TAU); g.fill();
  },
  bubble(p) {
    g.strokeStyle = p.color || 'rgba(230,180,60,.9)'; g.lineWidth = 1.4;
    g.beginPath(); g.arc(p.x, p.y, p.s, 0, TAU); g.stroke();
    g.fillStyle = 'rgba(255,255,255,.7)';
    g.beginPath(); g.arc(p.x - p.s * 0.35, p.y - p.s * 0.35, p.s * 0.25, 0, TAU); g.fill();
  },
  puff(p) {
    const r = p.s * (0.4 + 0.9 * out3(clamp(p.age / p.life)));
    const grd = g.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
    grd.addColorStop(0, p.color); grd.addColorStop(1, p.edge);
    g.fillStyle = grd;
    g.beginPath(); g.arc(p.x, p.y, r, 0, TAU); g.fill();
  },
  // A graduation cap with its tassel.
  cap(p) {
    g.translate(p.x, p.y);
    g.rotate(p.r);
    const s = p.s;
    g.fillStyle = '#20232a';
    g.beginPath(); g.moveTo(-s * 0.3, 0); g.lineTo(-s * 0.28, s * 0.28); g.quadraticCurveTo(0, s * 0.4, s * 0.28, s * 0.28); g.lineTo(s * 0.3, 0); g.closePath(); g.fill();
    g.fillStyle = '#2b2f38';
    g.beginPath(); g.moveTo(0, -s * 0.22); g.lineTo(s * 0.62, 0); g.lineTo(0, s * 0.2); g.lineTo(-s * 0.62, 0); g.closePath(); g.fill();
    g.strokeStyle = '#4a505c'; g.lineWidth = 1; g.stroke();
    g.fillStyle = '#f2c14e';
    g.beginPath(); g.arc(0, 0, s * 0.04, 0, TAU); g.fill();
    const sw = Math.sin(p.age * 6 + p.ph) * s * 0.03;
    g.strokeStyle = '#f2c14e'; g.lineWidth = Math.max(1.5, s * 0.03);
    g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(s * 0.35, -s * 0.02, s * 0.42 + sw, s * 0.3); g.stroke();
    g.fillRect(s * 0.42 + sw - s * 0.035, s * 0.3, s * 0.07, s * 0.14);
  },
  crown(p) {
    g.translate(p.x, p.y);
    g.rotate(p.r);
    const s = p.s, grd = g.createLinearGradient(0, -s * 0.5, 0, s * 0.3);
    grd.addColorStop(0, '#ffe58a'); grd.addColorStop(1, '#e0a106');
    g.fillStyle = grd;
    g.beginPath(); g.moveTo(-s * 0.5, s * 0.3); g.lineTo(-s * 0.56, -s * 0.28); g.lineTo(-s * 0.26, 0); g.lineTo(0, -s * 0.5); g.lineTo(s * 0.26, 0); g.lineTo(s * 0.56, -s * 0.28); g.lineTo(s * 0.5, s * 0.3); g.closePath(); g.fill();
    g.fillStyle = '#e0a106'; g.fillRect(-s * 0.5, s * 0.2, s, s * 0.12);
    for (const [x, c] of [[-0.28, '#ff4d6d'], [0, '#4cc9f0'], [0.28, '#3ddc97']]) { g.fillStyle = c; g.beginPath(); g.arc(x * s, s * 0.08, s * 0.065, 0, TAU); g.fill(); }
    g.fillStyle = '#fff3c4';
    for (const [x, y] of [[-0.56, -0.3], [0, -0.52], [0.56, -0.3]]) { g.beginPath(); g.arc(x * s, y * s, s * 0.05, 0, TAU); g.fill(); }
  },
  rainbow(p) {
    const sweep = Math.PI * out3(clamp(p.age / 1.4)), band = p.s * 0.07;
    g.lineWidth = band + 0.6;
    RAINBOW.forEach((c, i) => { g.strokeStyle = c; g.beginPath(); g.arc(p.x, p.y, p.s - (i + 0.5) * band, Math.PI, Math.PI + sweep); g.stroke(); });
  },
  cloud(p) {
    const k = p.pop ? back(clamp(p.age / p.pop)) : 1;
    if (k <= 0) return;
    g.translate(p.x, p.y);
    g.scale(k, k);
    const s = p.s;
    g.fillStyle = '#fff'; g.shadowColor = 'rgba(80,110,150,.35)'; g.shadowBlur = 14;
    g.beginPath();
    for (const [dx, dy, r] of [[-0.45, 0.05, 0.28], [-0.15, -0.12, 0.36], [0.2, -0.05, 0.32], [0.48, 0.08, 0.24], [0, 0.12, 0.3]]) { g.moveTo(dx * s + r * s, dy * s); g.arc(dx * s, dy * s, r * s, 0, TAU); }
    g.fill();
  },
  // A mirror ball, its tiles catching the light as it turns.
  disco(p) {
    const s = p.s;
    g.strokeStyle = 'rgba(200,200,210,.8)'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(p.x, 0); g.lineTo(p.x, p.y - s); g.stroke();
    g.save();
    g.translate(p.x, p.y);
    g.beginPath(); g.arc(0, 0, s, 0, TAU); g.clip();
    g.fillStyle = '#7d818e'; g.fillRect(-s, -s, 2 * s, 2 * s);
    for (let i = 0; i < 8; i++) {
      const a0 = -Math.PI / 2 + (i / 8) * Math.PI, a1 = a0 + Math.PI / 8, y0 = Math.sin(a0) * s, y1 = Math.sin(a1) * s, rr = Math.cos((a0 + a1) / 2) * s;
      const m = Math.max(4, Math.round(16 * Math.cos((a0 + a1) / 2)));
      for (let j = 0; j < m; j++) {
        const b0 = (j / m) * TAU + p.age * 1.2;
        if (Math.cos(b0 + Math.PI / m) < 0) continue;
        const x0 = Math.sin(b0) * rr, x1 = Math.sin(b0 + TAU / m) * rr, lum = Math.round(140 + 115 * Math.abs(Math.sin(b0 * 3 + i * 1.7 + p.age * 4)));
        g.fillStyle = `rgb(${lum},${lum},${Math.min(255, lum + 20)})`;
        g.fillRect(Math.min(x0, x1) + 0.5, y0 + 0.5, Math.abs(x1 - x0) - 1, y1 - y0 - 1);
      }
    }
    g.restore();
    glow(p.x - s * 0.35, p.y - s * 0.35, s * 0.5, '255,255,255', 0.7);
  },
  // A coloured light from the mirror ball, sweeping.
  beam(p) {
    const b = p.ball;
    if (!b) return;
    g.globalCompositeOperation = 'lighter';
    g.globalAlpha *= 0.32;
    g.translate(b.x, b.y);
    g.rotate(p.a0 + Math.sin(p.age * p.spd + p.ph) * 0.9);
    const L = Math.hypot(W, Hh), grd = g.createLinearGradient(0, 0, L, 0);
    grd.addColorStop(0, p.color); grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.beginPath(); g.moveTo(0, 0); g.lineTo(L, -L * 0.07); g.lineTo(L, L * 0.07); g.closePath(); g.fill();
  },
  // A paper plane (p.hd: where it's heading).
  plane(p) {
    g.translate(p.x, p.y);
    g.rotate(p.hd || 0);
    const s = p.s;
    g.lineWidth = 1.2; g.lineJoin = 'round'; g.strokeStyle = 'rgba(60,70,90,.55)';
    g.fillStyle = '#ffffff';
    g.beginPath(); g.moveTo(s * 0.6, 0); g.lineTo(-s * 0.5, -s * 0.38); g.lineTo(-s * 0.25, 0); g.closePath(); g.fill(); g.stroke();
    g.fillStyle = '#dfe6f0';
    g.beginPath(); g.moveTo(s * 0.6, 0); g.lineTo(-s * 0.25, 0); g.lineTo(-s * 0.42, s * 0.22); g.closePath(); g.fill(); g.stroke();
  },
  // Little flags on a string across the top.
  bunting(p) {
    const k = back(clamp(p.age / 0.8)), y0 = mix(-Hh * 0.2, 0, k) + p.top, sag = Hh * 0.07 * (1 + 0.05 * Math.sin(p.age * 2.2 + p.ph));
    const pt = u => [mix(-10, W + 10, u), y0 + sag * 4 * u * (1 - u)];
    g.strokeStyle = 'rgba(80,70,60,.6)'; g.lineWidth = 1.5;
    g.beginPath();
    for (let i = 0; i <= 40; i++) { const [x, y] = pt(i / 40); if (i) g.lineTo(x, y); else g.moveTo(x, y); }
    g.stroke();
    for (let i = 0; i < p.n; i++) {
      const [x0, ya] = pt((i + 0.15) / p.n), [x1, yb] = pt((i + 0.85) / p.n), sw = Math.sin(p.age * 3 + i + p.ph) * 0.08;
      g.fillStyle = p.colors[i % p.colors.length];
      g.beginPath(); g.moveTo(x0, ya); g.lineTo(x1, yb); g.lineTo((x0 + x1) / 2 + sw * (x1 - x0), (ya + yb) / 2 + (x1 - x0) * 1.1); g.closePath(); g.fill();
    }
  },
};

function heart(s) {
  g.beginPath();
  g.moveTo(0, s * 0.32);
  g.bezierCurveTo(-s * 0.1, s * 0.24, -s * 0.52, -0.02 * s, -s * 0.5, -s * 0.2);
  g.bezierCurveTo(-s * 0.48, -s * 0.46, -s * 0.16, -s * 0.54, 0, -s * 0.3);
  g.bezierCurveTo(s * 0.16, -s * 0.54, s * 0.48, -s * 0.46, s * 0.5, -s * 0.2);
  g.bezierCurveTo(s * 0.52, -0.02 * s, s * 0.1, s * 0.24, 0, s * 0.32);
  g.closePath();
}
function sparkle(s) {
  g.beginPath();
  g.moveTo(0, -s);
  g.quadraticCurveTo(s * 0.18, -s * 0.18, s, 0);
  g.quadraticCurveTo(s * 0.18, s * 0.18, 0, s);
  g.quadraticCurveTo(-s * 0.18, s * 0.18, -s, 0);
  g.quadraticCurveTo(-s * 0.18, -s * 0.18, 0, -s);
  g.closePath();
}
function star5(r) {
  g.beginPath();
  for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.45 : r; g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); }
  g.closePath();
}
function flake(s) {
  g.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = i * TAU / 6, c = Math.cos(a), d = Math.sin(a);
    g.moveTo(0, 0); g.lineTo(c * s, d * s);
    const bx = c * s * 0.6, by = d * s * 0.6, a1 = a + 0.6, a2 = a - 0.6;
    g.moveTo(bx, by); g.lineTo(bx + Math.cos(a1) * s * 0.28, by + Math.sin(a1) * s * 0.28);
    g.moveTo(bx, by); g.lineTo(bx + Math.cos(a2) * s * 0.28, by + Math.sin(a2) * s * 0.28);
  }
}
// A soft light, added to what's under it. rgb: "255,200,90".
function glow(x, y, r, rgb, a) {
  const grd = g.createRadialGradient(x, y, 0, x, y, r);
  grd.addColorStop(0, `rgba(${rgb},${a})`); grd.addColorStop(1, `rgba(${rgb},0)`);
  g.save();
  g.globalCompositeOperation = 'lighter';
  g.fillStyle = grd;
  g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
  g.restore();
}
// A candle's flame, h tall, flickering: round at the bottom, pointed at the top.
function flame(x, y, h, t, ph) {
  if (h <= 0) return;
  glow(x, y - h * 0.5, h * 2.4, '255,190,90', 0.55);
  g.save();
  g.translate(x, y);
  g.scale(1, 1 + 0.12 * Math.sin(t * 17 + ph * 2.3) + 0.07 * Math.sin(t * 31 + ph));
  const grd = g.createLinearGradient(0, -h, 0, 0);
  grd.addColorStop(0, '#fff6d5'); grd.addColorStop(0.5, '#ffd166'); grd.addColorStop(1, '#ff7b25');
  g.fillStyle = grd;
  g.beginPath(); g.moveTo(0, -h);
  g.bezierCurveTo(h * 0.15, -h * 0.6, h * 0.45, -h * 0.35, h * 0.3, -h * 0.1);
  g.bezierCurveTo(h * 0.2, h * 0.08, -h * 0.2, h * 0.08, -h * 0.3, -h * 0.1);
  g.bezierCurveTo(-h * 0.45, -h * 0.35, -h * 0.15, -h * 0.6, 0, -h);
  g.fill();
  g.restore();
}

// An emoji drawn once at about the size it's shown, then reused.
const glyphs = new Map();
function glyph(e, px) {
  const n = px > 150 ? 256 : px > 72 ? 128 : 64, key = n + e;
  let c = glyphs.get(key);
  if (c) return c;
  if (glyphs.size > 300) glyphs.clear();
  c = document.createElement('canvas');
  c.width = c.height = n;
  const x = c.getContext('2d');
  x.font = `${Math.round(n * 0.79)}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillText(e, n / 2, n * 0.56);
  glyphs.set(key, c);
  return c;
}

const BALLOONS = ['#ff4d6d', '#ff8c42', '#ffc93c', '#3ddc97', '#1fd1b2', '#4cc9f0', '#4361ee', '#9b5de5', '#f15bb5'];
const CONF = ['#ff4d6d', '#ff9f1c', '#ffd23f', '#3ddc97', '#1fd1b2', '#4cc9f0', '#4361ee', '#9b5de5', '#f15bb5', '#ffffff'];
const HEARTS = ['#ff2e63', '#ff5c8a', '#ff8fab', '#e5383b', '#f72585', '#ff4d6d'];
const GOLDS = ['#ffd23f', '#f2c14e', '#ffb703', '#ffe08a'];
const PETALS = ['#ffafcc', '#ff8fab', '#fb6f92', '#ffc2d1'];
const LEAVES = ['#d9480f', '#f08c00', '#e8590c', '#c92a2a', '#fab005', '#a0522d'];
const MAGIC = ['#ffd23f', '#ff8fd8', '#8fe3ff', '#c77dff', '#7cf5c6'];
const RAINBOW = ['#ff4d4d', '#ff9f1c', '#ffd23f', '#3ddc97', '#4cc9f0', '#4361ee', '#9b5de5'];
const lighter = hex => {
  const n = parseInt(hex.slice(1), 16), m = c => Math.round(c + (255 - c) * 0.55);
  return `rgb(${m(n >> 16)},${m((n >> 8) & 255)},${m(n & 255)})`;
};

// Confetti from both bottom corners, up and in, then fluttering down.
function cannons(n, colors = CONF, wait = 0) {
  spawn(n, 0.004, () => {
    const left = Math.random() < 0.5, a = rnd(-1.38, -0.92), v = Hh * rnd(1.25, 2.05);
    add({ kind: 'conf', x: left ? -6 : W + 6, y: Hh * 0.92, vx: (left ? 1 : -1) * Math.cos(a) * v, vy: Math.sin(a) * v,
      ay: Hh * 1.05, drag: 1.7, r: rnd(0, TAU), vr: rnd(-9, 9), flip: rnd(6, 14), s: rnd(7, 12), round: Math.random() < 0.18,
      color: pick(colors), life: rnd(3.2, 4.4), fout: 0.8, down: true });
  }, wait);
}
// A burst of confetti from one point, up and out.
function popper(x, y, colors = CONF) {
  for (let i = 0; i < 46; i++) {
    const a = -Math.PI / 2 + rnd(-1.1, 1.1), v = Hh * rnd(0.45, 0.95);
    add({ kind: 'conf', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, ay: Hh * 1.05, drag: 1.9, r: rnd(0, TAU), vr: rnd(-9, 9), flip: rnd(6, 14),
      s: rnd(6, 10), round: Math.random() < 0.2, color: pick(colors), life: rnd(2, 2.8), fout: 0.7, down: true });
  }
}
function firework(x, y, hue) {
  const n = 70, ring = Math.random() < 0.5;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + rnd(-0.05, 0.05), v = Hh * (ring ? rnd(0.3, 0.34) : rnd(0.08, 0.38));
    add({ kind: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, ay: Hh * 0.22, drag: 1.3, s: rnd(2, 3.4),
      color: `hsl(${(hue + rnd(-25, 25) + 360) % 360},100%,${rnd(60, 78)}%)`, life: rnd(1.1, 1.8), fin: 0.01, fout: 0.7 });
  }
  if (Math.random() < 0.6) for (let i = 0; i < 18; i++) {
    const a = rnd(0, TAU), v = Hh * rnd(0.04, 0.12);
    add({ kind: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, ay: Hh * 0.1, drag: 1, s: 2, color: '#fff8e0', life: rnd(1.4, 2), fin: 0.01 });
  }
}
function cracker(x, y) {
  for (let i = 0; i < 26; i++) {
    const a = rnd(0, TAU), v = Hh * rnd(0.06, 0.2);
    add({ kind: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, ay: Hh * 0.12, drag: 1.5, s: rnd(1.8, 3), color: pick(['#ff3b30', '#ffd23f', '#ff8a3d', '#fff1c1']), life: rnd(0.5, 0.9), fin: 0.01, fout: 0.4 });
  }
  add({ kind: 'ring', x, y, s: rnd(30, 50), w: 3, color: 'rgba(255,210,80,.9)', life: 0.4, fade: false });
}
function dust(x, y) {
  for (let i = 0; i < 14; i++) {
    const d = i % 2 ? 1 : -1;
    add({ kind: 'puff', x: x + d * rnd(0, 20), y: y - rnd(0, 8), vx: d * rnd(60, 220), vy: -rnd(10, 60), drag: 2.2, s: rnd(14, 30),
      color: 'rgba(210,200,185,.65)', edge: 'rgba(210,200,185,0)', life: rnd(0.9, 1.5), fin: 0.02, fout: 0.8 });
  }
}
// Falls to the bottom of the screen, bounces a little and stays there.
const bounce = p => {
  const floor = Hh - p.s * 0.42;
  if (p.y < floor || p.vy <= 0) return;
  p.y = floor; p.vy *= -0.42; p.vx *= 0.6; p.vr *= 0.5;
  if (p.vy > -70) { p.vy = 0; p.ay = 0; p.vx = 0; p.vr = 0; }
};
// A raindrop that hits the ground and splashes.
const splash = p => {
  if (p.y < p.floor) return;
  p.life = 0;
  add({ kind: 'ring', x: p.x, y: p.floor, s: rnd(8, 16), flat: 0.3, w: 1.4, color: 'rgba(225,238,255,.85)', life: 0.45, fade: false });
  if (Math.random() < 0.5) for (let i = 0; i < 2; i++) add({ kind: 'dot', x: p.x, y: p.floor, vx: rnd(-50, 50), vy: -rnd(50, 110), ay: 500, s: rnd(0.8, 1.6), color: 'rgba(225,238,255,.9)', life: 0.4, fin: 0.01, fout: 0.2 });
};
const twinkles = (n, every, colors, wait = 0, area = [0.03, 0.97, 0.04, 0.8]) => spawn(n, every, () => add({ kind: 'star', x: rnd(area[0], area[1]) * W, y: rnd(area[2], area[3]) * Hh,
  s: rnd(3, 8), tw: rnd(4, 8), r: rnd(0, 0.6), color: pick(colors), life: rnd(1.4, 2.6), fin: 0.3, fout: 0.8 }), wait);

const EFFECTS = {
  birthday() {
    cannons(70);
    spawn(26, 0.085, () => {
      const c = pick(BALLOONS);
      add({ kind: 'balloon', x: rnd(0.04, 0.96) * W, y: Hh + rnd(50, 140), vy: -Hh * rnd(0.3, 0.42), s: rnd(48, 76), color: c, light: lighter(c),
        sway: rnd(14, 32), swf: rnd(1.1, 2), life: 9, fade: false, up: true });
    }, 0.15);
    spawn(8, 0.25, () => add({ kind: 'emoji', e: pick(['🎂', '🎁', '🎉', '🥳', '🎂']), x: rnd(0.08, 0.92) * W, y: Hh + 40, vy: -Hh * rnd(0.34, 0.44),
      s: rnd(34, 50), sway: 22, swf: 1.5, vr: rnd(-0.5, 0.5), life: 9, fade: false, up: true }), 0.5);
  },
  // Not for words: Posts plays it for a day of your streak. Sparks fly from
  // the middle, and embers rise from the bottom.
  streak() {
    const x = W / 2, y = Hh * 0.4, FIRE = ['#ff4d1f', '#ff8a3d', '#ffb347', '#ffd23f', '#fff1c1'];
    for (let i = 0; i < 48; i++) {
      const a = rnd(0, TAU), v = Hh * rnd(0.08, 0.3);
      add({ kind: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - Hh * 0.06, ay: Hh * 0.16, drag: 1.4, s: rnd(2, 3.6), color: pick(FIRE), life: rnd(0.8, 1.5), fin: 0.01, fout: 0.6 });
    }
    spawn(34, 0.05, () => add({ kind: 'spark', x: rnd(0.06, 0.94) * W, y: Hh + 8, vx: rnd(-16, 16), vy: -Hh * rnd(0.2, 0.36), drag: 0.15, s: rnd(2.2, 4.4),
      color: pick(FIRE), life: rnd(1.6, 2.6), fin: 0.1, fout: 0.9 }), 0.1);
  },
  confetti() {
    cannons(150);
    spawn(60, 0.02, () => add({ kind: 'conf', x: rnd(0, W), y: -12, vx: rnd(-40, 40), vy: Hh * rnd(0.12, 0.3), ay: Hh * 0.18, drag: 0.6,
      r: rnd(0, TAU), vr: rnd(-7, 7), flip: rnd(5, 12), s: rnd(7, 12), color: pick(CONF), life: 5, down: true }), 0.5);
  },
  love() {
    spawn(30, 0.075, () => add({ kind: 'heart', x: rnd(0.05, 0.95) * W, y: Hh + 30, vy: -Hh * rnd(0.26, 0.42), s: rnd(22, 50),
      color: pick(HEARTS), sway: rnd(18, 40), swf: rnd(1.2, 2.2), r: rnd(-0.3, 0.3), life: 7, up: true, fout: 1 }));
  },
  newyear() {
    add({ kind: 'veil', top: 'rgb(8,10,32)', bottom: 'rgb(30,20,60)', dark: 0.62, life: 5.6, fade: false });
    spawn(9, 0.42, () => {
      const hue = rnd(0, 360);
      add({ kind: 'rocket', x: rnd(0.15, 0.85) * W, y: Hh + 10, vx: rnd(-40, 40), vy: -Hh * rnd(1.05, 1.32), ay: Hh * 0.95, color: `hsl(${hue},100%,70%)`, life: 2.2, fade: false,
        tick: p => { if (p.vy > -Hh * 0.12) { p.life = 0; firework(p.x, p.y, hue); } } });
    }, 0.2);
  },
  christmas() {
    // A wintry sky, so white snow shows on a white screen too.
    add({ kind: 'veil', top: 'rgb(36,70,120)', bottom: 'rgb(120,160,210)', dark: 0.42, life: 6, fade: false });
    spawn(130, 0.026, () => add({ kind: 'flake', x: rnd(-0.05, 1.05) * W, y: -10, vy: Hh * rnd(0.2, 0.34), sway: rnd(12, 30), swf: rnd(0.8, 1.8),
      s: rnd(2.5, 6), life: 5.6, down: true, fout: 1 }));
    spawn(14, 0.22, () => add({ kind: 'flake', big: true, x: rnd(0.05, 0.95) * W, y: -24, vy: Hh * rnd(0.2, 0.3), sway: 20, swf: 1, vr: rnd(-1, 1),
      s: rnd(11, 19), life: 5.6, down: true, fout: 1 }), 0.2);
  },
  goodnight() {
    add({ kind: 'veil', top: 'rgb(10,14,40)', bottom: 'rgb(36,30,80)', dark: 0.55, life: 4.6, fade: false });
    add({ kind: 'moon', x: W * 0.78, y: Hh * 0.2, vy: -8, s: Math.min(W, Hh) * 0.08, life: 4.4, fin: 0.8, fout: 1.2 });
    spawn(46, 0.03, () => add({ kind: 'star', x: rnd(0.03, 0.97) * W, y: rnd(0.04, 0.75) * Hh, s: rnd(3, 9), tw: rnd(3, 7), r: rnd(0, 0.6),
      color: pick(['#fff6c8', '#ffffff', '#ffe08a']), life: rnd(2.6, 4), fin: 0.5, fout: 1 }), 0.15);
  },
  emily() {
    yeah();
    cannons(110, ['#ff4fd8', '#ffd23f', '#ffffff', '#b388ff', '#ff8fab']);
    spawn(26, 0.05, () => add({ kind: 'star', x: rnd(0.08, 0.92) * W, y: rnd(0.1, 0.7) * Hh, s: rnd(6, 16), tw: rnd(4, 8), r: rnd(0, 0.8),
      color: pick(['#ffd23f', '#ff4fd8', '#ffffff']), life: rnd(1.4, 2.4), fin: 0.15, fout: 0.8 }), 0.1);
  },
  // The sun comes up, and birds fly across.
  morning() {
    const M = Math.min(W, Hh);
    add({ kind: 'veil', top: 'rgb(255,222,160)', bottom: 'rgb(255,150,110)', dark: 0.4, life: 5, fade: false });
    add({ kind: 'sun', x: W / 2, y: Hh * 1.25, s: M * 0.13, life: 4.8, fin: 0.3, fout: 1.2, tick: p => { p.y = Hh * (1.25 - 0.83 * out3(clamp(p.age / 2.2))); } });
    spawn(5, 0.3, () => {
      const d = Math.random() < 0.5 ? 1 : -1;
      add({ kind: 'bird', x: d > 0 ? -30 : W + 30, y: Hh * rnd(0.1, 0.32), vx: d * W * rnd(0.2, 0.3), vy: -rnd(4, 14), s: rnd(9, 15), life: 4.4, fin: 0.3, fout: 0.8 });
    }, 0.9);
  },
  // A bouquet grows from the bottom.
  thanks() {
    const M = Math.min(W, Hh), FL = ['#ff8fab', '#ffd166', '#f15bb5', '#c77dff', '#ff9f1c', '#4cc9f0', '#fb6f92'];
    let i = 0;
    spawn(9, 0.09, () => {
      const j = i++ - 4;
      add({ kind: 'flower', bx: W / 2 + j * 4, x: W / 2 + j * M * 0.085, y: Hh * 0.6 + Math.abs(j) ** 1.6 * M * 0.025 - (j % 2 ? M * 0.05 : 0),
        s: M * rnd(0.1, 0.13), color: FL[(j + 4) % FL.length], n: pick([5, 6]), r: rnd(0, 1), life: 5, fin: 0.01, fout: 1 });
    });
    spawn(26, 0.1, () => add({ kind: 'petal', x: rnd(0.2, 0.8) * W, y: Hh * rnd(0.45, 0.6), vx: rnd(-60, 60), vy: -rnd(20, 80), ay: 40, sway: 20, swf: 2,
      r: rnd(0, TAU), vr: rnd(-2, 2), flip: rnd(3, 6), s: rnd(10, 16), color: pick(PETALS), life: 3, fin: 0.3, fout: 1 }), 1.1);
  },
  laugh() {
    spawn(14, 0.09, () => add({ kind: 'emoji', e: pick(['😂', '🤣', '😆', '😹']), x: rnd(0.08, 0.92) * W, y: Hh + 40, vx: rnd(-40, 40), vy: -Hh * rnd(0.9, 1.25),
      ay: Hh * 1.2, vr: rnd(-3, 3), s: rnd(40, 70), life: 3.2, fout: 0.5, down: true }));
    spawn(10, 0.16, () => add({ kind: 'word', t: pick(['HA', 'HA!', 'HAHA']), x: rnd(0.1, 0.9) * W, y: rnd(0.15, 0.7) * Hh, r: rnd(-0.35, 0.35), s: rnd(28, 54),
      color: pick(['#ffd23f', '#ff9f1c', '#ff4d6d', '#4cc9f0', '#9b5de5']), stroke: '#fff', pop: true, life: 1.1, fin: 0.05, fout: 0.35 }), 0.15);
  },
  // Lights down, a mirror ball, coloured lights sweeping.
  party() {
    const M = Math.min(W, Hh), C = ['rgba(255,60,190,1)', 'rgba(60,200,255,1)', 'rgba(255,220,60,1)', 'rgba(120,255,140,1)', 'rgba(170,90,255,1)'];
    add({ kind: 'veil', top: 'rgb(16,8,36)', bottom: 'rgb(40,10,60)', dark: 0.72, life: 5.6, fade: false });
    const beams = C.concat(C[0]).map((c, i) => add({ kind: 'beam', a0: Math.PI / 2 + (i - 2.5) * 0.42, spd: rnd(0.9, 1.6), color: c, life: 5.2, fin: 1, fout: 0.8 }));
    const ball = add({ kind: 'disco', x: W / 2, y: -M * 0.1, s: M * 0.085, life: 5.4, fin: 0.2, fout: 0.8, tick: p => { p.y = mix(-p.s * 1.2, Hh * 0.2, back(clamp(p.age / 0.9))); } });
    for (const b of beams) b.ball = ball;
    spawn(40, 0.1, () => add({ kind: 'star', x: rnd(0.03, 0.97) * W, y: rnd(0.25, 0.95) * Hh, s: rnd(3, 8), tw: rnd(6, 12), r: rnd(0, 0.7),
      color: pick(['#ffffff', '#ff8fd8', '#8fe3ff', '#fff38f']), life: rnd(0.8, 1.6), fin: 0.1, fout: 0.5 }), 0.8);
    spawn(14, 0.28, () => add({ kind: 'word', t: pick(['♪', '♫', '♬']), x: rnd(0.08, 0.92) * W, y: Hh * rnd(0.6, 0.9), vy: -rnd(30, 60), sway: 25, s: rnd(26, 40),
      color: pick(['#ff8fd8', '#8fe3ff', '#fff38f', '#a0ffa8']), life: 2.2, fin: 0.3, fout: 0.8 }), 1);
  },
  // A rocket takes off, trailing smoke and fire.
  letsgo() {
    const M = Math.min(W, Hh), x0 = W * 0.16, y0 = Hh * 0.9, x1 = W * 1.2, y1 = -Hh * 0.25, hd = Math.atan2(y1 - y0, x1 - x0);
    add({ kind: 'emoji', e: '🚀', x: x0, y: y0, r: hd + Math.PI / 4, s: M * 0.22, life: 2.6, fin: 0.05, fout: 0.2, top: true,
      tick: p => {
        const u = clamp((p.age - 0.5) / 1.6), q = u * u;
        p.x = mix(x0, x1, q) + (p.age < 0.6 ? Math.sin(p.age * 70) * 2.5 : 0); p.y = mix(y0, y1, q);
        const bx = p.x - Math.cos(hd) * p.s * 0.42, by = p.y - Math.sin(hd) * p.s * 0.42;
        add({ kind: 'puff', x: bx + rnd(-6, 6), y: by + rnd(-6, 6), vx: rnd(-30, 30), vy: rnd(-10, 30), drag: 1.5, s: rnd(14, 26) * (u > 0 ? 1.4 : 0.8),
          color: 'rgba(225,225,232,.85)', edge: 'rgba(225,225,232,0)', life: rnd(0.9, 1.5), fin: 0.03, fout: 0.8 });
        if (u > 0) add({ kind: 'spark', x: bx, y: by, vx: -Math.cos(hd) * 200 + rnd(-60, 60), vy: -Math.sin(hd) * 200 + rnd(-60, 60), drag: 2, s: rnd(2, 3.5),
          color: pick(['#ffd23f', '#ff8a3d', '#ff4d1f']), life: rnd(0.3, 0.6), fin: 0.01, fout: 0.3 });
      } });
  },
  // Bunting drops in along the top, and confetti.
  welcome() {
    const C = ['#ff4d6d', '#ffd23f', '#3ddc97', '#4cc9f0', '#9b5de5', '#ff9f1c'];
    add({ kind: 'bunting', top: Hh * 0.05, n: Math.max(7, Math.round(W / 46)), colors: C, life: 5, fin: 0.01, fout: 0.8 });
    spawn(1, 0, () => add({ kind: 'bunting', top: Hh * 0.13, n: Math.max(6, Math.round(W / 56)), colors: [...C].reverse(), life: 4.7, fin: 0.01, fout: 0.8 }), 0.3);
    cannons(80, CONF, 0.5);
  },
  // Four-leaf clovers drift down, and gold sparkles.
  luck() {
    spawn(28, 0.08, () => add({ kind: 'clover', x: rnd(0.03, 0.97) * W, y: -30, vy: Hh * rnd(0.16, 0.26), sway: rnd(20, 40), swf: rnd(1, 2), r: rnd(0, TAU), vr: rnd(-1.6, 1.6),
      flip: rnd(2, 4), s: rnd(24, 44), color: pick(['#2b9348', '#55a630', '#80b918', '#38b000']), life: 6, down: true, fout: 1 }));
    twinkles(26, 0.09, GOLDS, 0.3);
  },
  // A warm glow presses in from the edges, and hearts gather in the middle.
  hug() {
    const M = Math.min(W, Hh);
    add({ kind: 'hugglow', life: 3.6, fade: false });
    add({ kind: 'emoji', e: '🤗', x: W / 2, y: Hh * 0.45, s: M * 0.28, pop: 0.5, pulse: true, life: 3.2, fin: 0.1, fout: 0.6, top: true });
    spawn(24, 0.08, () => {
      const a = rnd(0, TAU), R = Math.hypot(W, Hh) * 0.55;
      add({ kind: 'heart', x: W / 2 + Math.cos(a) * R, y: Hh * 0.45 + Math.sin(a) * R, vx: -Math.cos(a) * R * 0.45, vy: -Math.sin(a) * R * 0.45, drag: 0.6,
        s: rnd(14, 28), color: pick(HEARTS), life: 2.4, fin: 0.3, fout: 0.8 });
    }, 0.2);
  },
  halloween() {
    const M = Math.min(W, Hh);
    add({ kind: 'veil', top: 'rgb(28,10,44)', bottom: 'rgb(80,30,12)', dark: 0.66, life: 5.6, fade: false });
    add({ kind: 'moon', x: W * 0.8, y: Hh * 0.17, s: M * 0.08, tint: '#ffcf70', life: 5.2, fin: 0.8, fout: 1.2 });
    spawn(12, 0.28, () => {
      const d = Math.random() < 0.5 ? 1 : -1;
      add({ kind: 'bat', x: d > 0 ? -40 : W + 40, y: Hh * rnd(0.1, 0.55), vx: d * W * rnd(0.28, 0.45), vy: rnd(-20, 20), s: rnd(26, 46), life: 4.5, fin: 0.1,
        tick: p => { p.y += Math.sin(p.age * 5 + p.ph) * 0.8; } });
    }, 0.2);
    spawn(5, 0.5, () => add({ kind: 'emoji', e: '👻', x: rnd(0.1, 0.9) * W, y: Hh + 40, vy: -Hh * rnd(0.18, 0.26), sway: 30, swf: 1.4, s: rnd(40, 60), life: 5, up: true, fout: 1 }), 0.4);
    spawn(5, 0.3, () => { const s = rnd(44, 64); add({ kind: 'emoji', e: '🎃', x: rnd(0.08, 0.92) * W, y: Hh - s * 0.6, s, pop: 0.4, life: 4, fin: 0.05, fout: 0.8 }); }, 0.8);
  },
  // A big heart beats, then bursts into little ones.
  valentine() {
    const M = Math.min(W, Hh);
    add({ kind: 'veil', top: 'rgb(255,190,210)', bottom: 'rgb(255,120,160)', dark: 0.35, life: 4.4, fade: false });
    add({ kind: 'bigheart', x: W / 2, y: Hh * 0.45, s: M * 0.42, life: 2.5, fin: 0.01, fout: 0.25, top: true,
      tick: p => {
        if (p.done || p.age < 2.2) return;
        p.done = true;
        for (let i = 0; i < 46; i++) {
          const a = rnd(0, TAU), v = rnd(0.3, 1.1) * M;
          add({ kind: 'heart', x: p.x, y: p.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, drag: 1.6, ay: 90, s: rnd(12, 30), r: rnd(-0.4, 0.4), color: pick(HEARTS), life: rnd(1.6, 2.4), fout: 0.8 });
        }
      } });
    spawn(16, 0.12, () => add({ kind: 'heart', x: rnd(0.05, 0.95) * W, y: Hh + 30, vy: -Hh * rnd(0.26, 0.4), s: rnd(14, 26), color: pick(HEARTS), sway: 20, swf: 1.6, life: 4.4, up: true, fout: 1 }), 0.3);
  },
  // Painted eggs drop and bounce, and chicks pop up.
  easter() {
    const EGG = [['#ffadad', '#ffffff'], ['#ffd6a5', '#ff9f1c'], ['#fdffb6', '#4cc9f0'], ['#caffbf', '#f15bb5'], ['#9bf6ff', '#ffffff'], ['#bdb2ff', '#ffd23f'], ['#ffc6ff', '#3ddc97']];
    spawn(16, 0.12, () => {
      const [c, b] = pick(EGG), s = rnd(34, 56);
      add({ kind: 'egg', x: rnd(0.06, 0.94) * W, y: -s, vx: rnd(-30, 30), vy: rnd(0, 80), ay: Hh * 1.5, r: rnd(-0.5, 0.5), vr: rnd(-2, 2), s, color: c, band: b, life: 4.8, fin: 0.05, fout: 0.8, tick: bounce });
    });
    spawn(4, 0.4, () => { const s = rnd(46, 64); add({ kind: 'emoji', e: pick(['🐣', '🐰', '🌷']), x: rnd(0.1, 0.9) * W, y: Hh - s * 0.6, s, pop: 0.45, life: 3.6, fin: 0.05, fout: 0.8 }); }, 1);
  },
  // A menorah, its candles lit one by one.
  hanukkah() {
    const M = Math.min(W, Hh);
    add({ kind: 'veil', top: 'rgb(10,22,60)', bottom: 'rgb(30,60,120)', dark: 0.62, life: 6, fade: false });
    add({ kind: 'menorah', x: W / 2, y: Hh * 0.8, s: Math.min(W * 0.86, M * 0.9), life: 5.8, fin: 0.3, fout: 1 });
    twinkles(40, 0.08, ['#ffffff', '#cfe3ff', '#8fb8ff', '#ffe9a8'], 2.2, [0.04, 0.96, 0.05, 0.5]);
  },
  // A row of lamps lights up, with fountains of sparks and golden fireworks.
  diwali() {
    add({ kind: 'veil', top: 'rgb(40,10,40)', bottom: 'rgb(110,40,20)', dark: 0.64, life: 6, fade: false });
    const n = Math.max(4, Math.round(W / 110));
    let i = 0;
    spawn(n, 0.15, () => add({ kind: 'diya', x: W * (i++ + 0.5) / n, y: Hh - 28, s: Math.min(64, (W / n) * 0.6), life: 5.6, fin: 0.05, fout: 1 }), 0.2);
    for (const fx of [0.22, 0.5, 0.78]) spawn(70, 0.03, () => {
      const a = -Math.PI / 2 + rnd(-0.35, 0.35), v = Hh * rnd(0.45, 0.8);
      add({ kind: 'spark', x: W * fx, y: Hh - 70, vx: Math.cos(a) * v, vy: Math.sin(a) * v, ay: Hh * 0.9, drag: 0.5, s: rnd(1.6, 2.8),
        color: pick(['#ffd166', '#ffb347', '#fff1c1', '#ff8a3d']), life: rnd(0.9, 1.4), fin: 0.01, fout: 0.5 });
    }, 0.6 + fx);
    spawn(5, 0.5, () => firework(rnd(0.15, 0.85) * W, rnd(0.12, 0.4) * Hh, rnd(30, 50)), 1.2);
  },
  // A crescent moon and a star, lanterns coming down, stars.
  eid() {
    const M = Math.min(W, Hh);
    add({ kind: 'veil', top: 'rgb(8,24,48)', bottom: 'rgb(16,60,72)', dark: 0.64, life: 6, fade: false });
    add({ kind: 'moon', x: W * 0.74, y: Hh * 0.2, s: M * 0.1, star: true, life: 5.6, fin: 0.8, fout: 1.2 });
    const n = Math.max(3, Math.round(W / 130));
    let i = 0;
    spawn(n, 0.18, () => add({ kind: 'lantern', x: W * (i++ + 0.5) / n + rnd(-12, 12), y: 0, len: Hh * rnd(0.12, 0.3), s: rnd(46, 70), life: 5.6, fin: 0.2, fout: 1,
      tick: p => { p.y = p.len * back(clamp(p.age / 1.1)); } }), 0.2);
    twinkles(40, 0.06, ['#ffffff', '#ffe9a8', '#f2c14e'], 0.5);
  },
  // Red lanterns, gold coins, firecrackers.
  lunar() {
    add({ kind: 'veil', top: 'rgb(120,10,20)', bottom: 'rgb(200,40,30)', dark: 0.42, life: 5.6, fade: false });
    const n = Math.max(3, Math.round(W / 140));
    let i = 0;
    spawn(n, 0.16, () => add({ kind: 'redlantern', x: W * (i++ + 0.5) / n, y: 0, len: Hh * rnd(0.08, 0.22), s: rnd(50, 74), life: 5.4, fin: 0.2, fout: 1,
      tick: p => { p.y = p.len * back(clamp(p.age / 1.1)); } }), 0.1);
    spawn(40, 0.06, () => add({ kind: 'coin', x: rnd(0.03, 0.97) * W, y: -20, vy: Hh * rnd(0.3, 0.5), ay: Hh * 0.2, r: rnd(0, TAU), vr: rnd(-2, 2), flip: rnd(4, 9), s: rnd(14, 24), life: 4.5, down: true, fout: 0.8 }), 0.6);
    spawn(8, 0.3, () => cracker(rnd(0.1, 0.9) * W, rnd(0.35, 0.75) * Hh), 0.9);
  },
  // Heavy snow that piles up along the bottom.
  snow() {
    add({ kind: 'veil', top: 'rgb(70,90,120)', bottom: 'rgb(150,170,200)', dark: 0.45, life: 6.4, fade: false });
    spawn(220, 0.02, () => add({ kind: 'flake', x: rnd(-0.05, 1.05) * W, y: -10, vy: Hh * rnd(0.16, 0.3), sway: rnd(12, 34), swf: rnd(0.8, 1.8), s: rnd(2, 5.5), life: 6, down: true, fout: 1 }));
    spawn(10, 0.35, () => add({ kind: 'flake', big: true, x: rnd(0.05, 0.95) * W, y: -24, vy: Hh * rnd(0.18, 0.28), sway: 20, swf: 1, vr: rnd(-1, 1), s: rnd(11, 19), life: 6, down: true, fout: 1 }), 0.3);
    add({ kind: 'drift', h: Hh * 0.1, life: 6.2, fin: 0.5, fout: 1 });
  },
  // Rain, splashing at the bottom.
  rain() {
    add({ kind: 'veil', top: 'rgb(60,70,85)', bottom: 'rgb(110,120,135)', dark: 0.5, life: 5.4, fade: false });
    spawn(260, 0.016, () => {
      const vy = Hh * rnd(1.3, 1.8);
      add({ kind: 'drop', x: rnd(-0.1, 1.1) * W, y: -20, vx: -vy * 0.12, vy, s: rnd(1, 2.2), life: 2, fade: false, floor: Hh * rnd(0.86, 1), tick: splash });
    });
  },
  // A bottle pops, gold spray and bubbles, then a toast.
  cheers() {
    const M = Math.min(W, Hh), bx = W / 2, by = Hh * 0.8, s = M * 0.26;
    add({ kind: 'emoji', e: '🍾', x: bx, y: by, s, pop: 0.35, life: 3, fin: 0.01, fout: 0.6, top: true, tick: p => { p.r = p.age < 0.85 ? Math.sin(p.age * 38) * 0.09 : 0; } });
    spawn(90, 0.01, () => {
      const a = -Math.PI / 2 + 0.45 + rnd(-0.32, 0.32), v = Hh * rnd(0.6, 1.15);
      add({ kind: 'dot', x: bx + s * 0.28, y: by - s * 0.34, vx: Math.cos(a) * v, vy: Math.sin(a) * v, ay: Hh * 1.1, drag: 0.7, s: rnd(1.5, 3.5), color: pick(['#ffe8a3', '#ffd23f', '#f2c14e', '#e0a106']), life: rnd(1, 1.6), fout: 0.5 });
    }, 0.85);
    spawn(46, 0.05, () => add({ kind: 'bubble', x: rnd(0.05, 0.95) * W, y: Hh + 10, vy: -Hh * rnd(0.16, 0.3), sway: rnd(8, 20), swf: rnd(2, 4), s: rnd(3, 9), life: 4, up: true, fout: 0.8 }), 0.9);
    spawn(1, 0, () => add({ kind: 'emoji', e: '🥂', x: W / 2, y: Hh * 0.34, s: M * 0.3, pop: 0.45, life: 2.2, fin: 0.01, fout: 0.6, top: true }), 1.1);
  },
  // Caps thrown in the air, and confetti.
  graduation() {
    spawn(14, 0.06, () => add({ kind: 'cap', x: rnd(0.15, 0.85) * W, y: Hh + 30, vx: rnd(-60, 60), vy: -Hh * rnd(1.05, 1.35), ay: Hh * 1.05, r: rnd(-0.5, 0.5), vr: rnd(-5, 5), s: rnd(44, 66), life: 3.6, down: true, fout: 0.6 }), 0.1);
    cannons(90, ['#f2c14e', '#ffd23f', '#4361ee', '#ff4d6d', '#3ddc97', '#9b5de5'], 0.5);
  },
  // Autumn leaves falling.
  autumn() {
    add({ kind: 'veil', top: 'rgb(255,200,140)', bottom: 'rgb(200,90,40)', dark: 0.3, life: 6, fade: false });
    spawn(46, 0.09, () => add({ kind: 'leaf', x: rnd(-0.05, 1.05) * W, y: -30, vx: rnd(10, 40), vy: Hh * rnd(0.12, 0.22), sway: rnd(30, 60), swf: rnd(1, 2), r: rnd(0, TAU), vr: rnd(-2, 2),
      flip: rnd(2, 5), s: rnd(26, 44), color: pick(LEAVES), life: 6.5, down: true, fout: 1 }));
  },
  // Blossom drifting across, and flowers opening along the bottom.
  spring() {
    add({ kind: 'veil', top: 'rgb(255,225,238)', bottom: 'rgb(200,240,210)', dark: 0.32, life: 6, fade: false });
    spawn(70, 0.06, () => add({ kind: 'petal', x: rnd(-0.2, 0.9) * W, y: -20, vx: W * rnd(0.05, 0.15), vy: Hh * rnd(0.1, 0.18), sway: rnd(20, 40), swf: rnd(1, 2.4), r: rnd(0, TAU), vr: rnd(-2, 2),
      flip: rnd(3, 6), s: rnd(10, 18), color: pick(PETALS), life: 7, down: true, fout: 1 }));
    const n = Math.max(5, Math.round(W / 70));
    let i = 0;
    spawn(n, 0.12, () => { const x = W * (i++ + 0.5) / n + rnd(-10, 10); add({ kind: 'flower', bx: x + rnd(-6, 6), x, y: Hh - rnd(60, 150), s: rnd(26, 40),
      color: pick(['#ff8fab', '#ffd166', '#c77dff', '#fb6f92', '#4cc9f0']), r: rnd(0, 1), n: pick([5, 6]), life: 5.4, fin: 0.01, fout: 1 }); }, 0.3);
  },
  // Shooting stars across a night sky.
  wish() {
    add({ kind: 'veil', top: 'rgb(6,8,30)', bottom: 'rgb(30,24,70)', dark: 0.66, life: 5.4, fade: false });
    spawn(50, 0.03, () => add({ kind: 'star', x: rnd(0.02, 0.98) * W, y: rnd(0.02, 0.9) * Hh, s: rnd(1.5, 4.5), tw: rnd(3, 7), r: rnd(0, 0.6), color: pick(['#ffffff', '#fff6c8', '#cfe3ff']), life: rnd(3.5, 5), fin: 0.6, fout: 1 }), 0.1);
    spawn(5, 0.55, () => {
      const v = Math.max(W, Hh) * rnd(0.9, 1.3), a = rnd(0.35, 0.6);
      add({ kind: 'shoot', x: rnd(0.1, 0.6) * W, y: rnd(-0.05, 0.3) * Hh, vx: Math.cos(a) * v, vy: Math.sin(a) * v, s: rnd(2, 3.2), tail: rnd(90, 160), life: 1.1, fin: 0.05, fout: 0.4,
        tick: p => { if (Math.random() < 0.5) add({ kind: 'star', x: p.x, y: p.y, s: rnd(1.5, 3.5), tw: 9, color: '#fff6c8', life: rnd(0.4, 0.8), fin: 0.02, fout: 0.4, vy: 20 }); } });
    }, 0.5);
  },
  // A rainbow draws itself between two clouds.
  rainbow() {
    const R = Math.min(W * 0.45, Hh * 0.4), cx = W / 2, cy = Hh * 0.6;
    add({ kind: 'rainbow', x: cx, y: cy, s: R, life: 4.6, fin: 0.01, fout: 1 });
    for (const d of [-1, 1]) add({ kind: 'cloud', x: cx + d * R * 0.76, y: cy, s: R * 0.5, pop: 0.5, life: 4.6, fin: 0.01, fout: 1 });
    spawn(30, 0.07, () => add({ kind: 'star', x: cx + rnd(-1, 1) * R, y: cy - rnd(0.2, 1.15) * R, s: rnd(3, 7), tw: rnd(6, 10), r: rnd(0, 0.6), color: pick(RAINBOW), life: rnd(0.9, 1.6), fin: 0.1, fout: 0.6 }), 0.8);
  },
  // A flash, a shockwave, sparks and smoke.
  boom() {
    const x = W / 2, y = Hh * 0.45, M = Math.min(W, Hh);
    add({ kind: 'flash', x, y, life: 0.7, fade: false, o: 0.55 });
    add({ kind: 'ring', x, y, s: Math.hypot(W, Hh) * 0.6, w: 18, color: 'rgba(255,200,120,.9)', life: 0.9, fade: false });
    add({ kind: 'ring', x, y, s: Math.hypot(W, Hh) * 0.4, w: 10, color: 'rgba(255,255,255,.9)', life: 0.7, fade: false });
    for (let i = 0; i < 70; i++) {
      const a = rnd(0, TAU), v = M * rnd(0.4, 1.6);
      add({ kind: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, ay: Hh * 0.4, drag: 1.6, s: rnd(2, 4.5), color: pick(['#ffd23f', '#ff8a3d', '#ff4d1f', '#fff1c1']), life: rnd(0.6, 1.3), fin: 0.01, fout: 0.5 });
    }
    for (let i = 0; i < 14; i++) {
      const a = rnd(0, TAU), v = M * rnd(0.1, 0.35);
      add({ kind: 'puff', x: x + Math.cos(a) * 10, y: y + Math.sin(a) * 10, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 20, drag: 1.4, s: rnd(40, 80), color: 'rgba(90,80,80,.5)', edge: 'rgba(90,80,80,0)', life: rnd(1.4, 2.2), fin: 0.05, fout: 1 });
    }
    add({ kind: 'word', t: 'BOOM!', x, y, r: -0.12, s: M * 0.2, color: '#ffd23f', stroke: '#3a1d0a', pop: true, life: 1.5, fin: 0.01, fout: 0.4, top: true,
      tick: p => { p.x = x + Math.sin(p.age * 70) * 6 * Math.max(0, 1 - p.age * 2); } });
  },
  // The lights go down, and a microphone drops into the spotlight.
  micdrop() {
    const M = Math.min(W, Hh), x = W / 2, floor = Hh * 0.82;
    add({ kind: 'spot', x, y: floor + M * 0.06, s: M * 0.24, life: 3.6, fade: false });
    add({ kind: 'emoji', e: '🎤', x, y: -M * 0.2, s: M * 0.24, r: -0.4, ay: Hh * 2.6, vr: 2.2, life: 3.4, fin: 0.01, fout: 0.6, top: true,
      tick: p => {
        if (p.y < floor || p.vy <= 0) return;
        if (!p.hit) { p.hit = true; dust(x, floor + p.s * 0.4); }
        p.y = floor; p.vy *= -0.3; p.vr *= -0.4;
        if (p.vy > -50) { p.vy = 0; p.ay = 0; p.vr = 0; }
      } });
  },
  // A crown comes down in a glow, and glitter falls.
  slay() {
    const M = Math.min(W, Hh);
    add({ kind: 'rays', x: W / 2, y: Hh * 0.32, s: M * 0.55, color: 'rgba(255,214,90,.85)', o: 0.45, life: 3.4, fade: false });
    add({ kind: 'crown', x: W / 2, y: -M * 0.2, s: M * 0.34, r: -0.25, life: 3.6, fin: 0.01, fout: 0.6, top: true,
      tick: p => { const k = back(clamp(p.age / 0.8)); p.y = mix(-M * 0.2, Hh * 0.32, k); p.r = -0.25 * (1 - k) + Math.sin(p.age * 2) * 0.04; } });
    spawn(70, 0.04, () => add({ kind: 'star', x: rnd(0.02, 0.98) * W, y: -10, vy: Hh * rnd(0.15, 0.3), sway: 15, s: rnd(3, 7), tw: rnd(8, 14), r: rnd(0, 0.7),
      color: pick(['#ffd23f', '#ff8fd8', '#f2c14e', '#ff4fd8']), life: 4, down: true, fin: 0.1, fout: 0.8 }), 0.3);
  },
  // A wand sweeps across, leaving sparkles, and ends in a burst of stars.
  magic() {
    const M = Math.min(W, Hh);
    add({ kind: 'emoji', e: '🪄', s: M * 0.16, x: W * 0.12, y: Hh * 0.68, life: 2.2, fin: 0.1, fout: 0.4, top: true,
      tick: p => {
        const u = clamp(p.age / 1.6), q = u * u * (3 - 2 * u);
        p.x = W * (0.12 + 0.76 * q); p.y = Hh * (0.68 - 0.38 * Math.sin(q * Math.PI)); p.r = -0.3 + q * 0.6;
        if (u < 1) {
          for (let i = 0; i < 2; i++) add({ kind: 'star', x: p.x + rnd(-8, 8), y: p.y + rnd(-8, 8), vx: rnd(-30, 30), vy: rnd(-10, 50), s: rnd(2.5, 7), tw: rnd(8, 14), r: rnd(0, 0.7), color: pick(MAGIC), life: rnd(0.7, 1.4), fin: 0.02, fout: 0.6 });
        } else if (!p.done) {
          p.done = true;
          for (let i = 0; i < 40; i++) { const a = rnd(0, TAU), v = rnd(80, 320); add({ kind: 'star', x: p.x, y: p.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, drag: 2, s: rnd(4, 10), tw: 10, color: pick(MAGIC), life: rnd(0.8, 1.4), fin: 0.02, fout: 0.6 }); }
        }
      } });
  },
  // A paper plane loops the loop, leaving hearts.
  missyou() {
    const M = Math.min(W, Hh);
    add({ kind: 'plane', s: M * 0.16, x: -W * 0.1, y: Hh * 0.52, life: 3.8, fin: 0.05, fout: 0.3, top: true,
      tick: p => {
        const u = clamp(p.age / 3.4), R = M * 0.16, cy = Hh * 0.52;
        let x, y;
        if (u < 0.38) { const v = u / 0.38; x = mix(-0.1 * W, 0.5 * W, v); y = cy + Math.sin(v * TAU) * Hh * 0.04; }
        else if (u < 0.68) { const th = Math.PI / 2 - TAU * (u - 0.38) / 0.3; x = 0.5 * W + R * Math.cos(th); y = cy - R + R * Math.sin(th); }
        else { const v = (u - 0.68) / 0.32; x = mix(0.5 * W, 1.15 * W, v); y = cy - Math.sin(v * Math.PI) * Hh * 0.06; }
        if (x !== p.x || y !== p.y) p.hd = Math.atan2(y - p.y, x - p.x);
        p.x = x; p.y = y;
        if (Math.random() < 0.35) add({ kind: 'heart', x, y, vy: -rnd(10, 40), vx: rnd(-10, 10), s: rnd(8, 16), color: pick(HEARTS), life: rnd(1, 1.6), fin: 0.05, fout: 0.8 });
      } });
  },
  // Z, z, z, floating up.
  sleepy() {
    add({ kind: 'veil', top: 'rgb(30,30,70)', bottom: 'rgb(70,60,120)', dark: 0.4, life: 4.6, fade: false });
    spawn(9, 0.4, () => add({ kind: 'word', t: 'Z', x: W * rnd(0.55, 0.75), y: Hh * 0.75, vx: -rnd(5, 20), vy: -Hh * rnd(0.12, 0.18), sway: rnd(20, 40), swf: rnd(1.2, 2), r: rnd(-0.3, 0.3),
      s: rnd(30, 70), color: pick(['#cdb4ff', '#a2d2ff', '#ffffff']), stroke: 'rgba(40,30,90,.5)', grow: true, life: 3.2, fin: 0.3, fout: 1 }), 0.1);
  },
  // Three confetti poppers, and hands up.
  yay() {
    [[0.2, 0], [0.5, 0.25], [0.8, 0.5]].forEach(([fx, d]) => spawn(1, 0, () => popper(W * fx, Hh * 0.62), d));
    spawn(10, 0.12, () => add({ kind: 'emoji', e: pick(['🙌', '🎉', '✨', '🥳', '😄']), x: rnd(0.1, 0.9) * W, y: Hh + 30, vx: rnd(-30, 30), vy: -Hh * rnd(0.8, 1.1), ay: Hh * 1.1, vr: rnd(-2, 2), s: rnd(36, 56), life: 3, down: true, fout: 0.5 }), 0.1);
  },
  // A trophy in a ring of light, and gold confetti.
  proud() {
    const M = Math.min(W, Hh);
    add({ kind: 'rays', x: W / 2, y: Hh * 0.42, s: M * 0.6, color: 'rgba(255,214,90,.9)', o: 0.5, life: 3.8, fade: false });
    add({ kind: 'emoji', e: '🏆', x: W / 2, y: Hh * 0.42, s: M * 0.32, pop: 0.6, life: 3.6, fin: 0.01, fout: 0.6, top: true, tick: p => { p.r = Math.sin(p.age * 3) * 0.05; } });
    cannons(80, ['#f2c14e', '#ffd23f', '#ff9f1c', '#e0a106', '#4361ee', '#ff4d6d'], 0.4);
  },
};

// Three or more of the same emoji: it rains them, and they pile up at the bottom.
function pour(e) {
  if (document.hidden) return;
  if (calm()) return quiet(e);
  start();
  const M = Math.min(W, Hh);
  spawn(46, 0.05, () => {
    const s = rnd(0.07, 0.13) * M + 14;
    add({ kind: 'emoji', e, x: rnd(0.03, 0.97) * W, y: -s, vx: rnd(-20, 20), vy: rnd(40, 160), ay: Hh * rnd(0.7, 1.1), r: rnd(-0.6, 0.6), vr: rnd(-2.5, 2.5), s, life: 4.2, fin: 0.05, fout: 0.6, tick: bounce });
  });
}

// A few bits around an emoji in the chat.
function burstAt(el, kind) {
  if (!el?.isConnected || calm()) return;
  const r = el.getBoundingClientRect();
  if (!r.width) return;
  start();
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  if (kind === 'zzz') {
    let i = 0;
    spawn(3, 0.35, () => { add({ kind: 'word', t: 'z', x: x + r.width * 0.3 + i * 8, y: y - 10 - i * 6, vx: 15, vy: -rnd(30, 50), sway: 10, s: 14 + i * 6, color: '#8e7dff', grow: true, life: 1.8, fin: 0.2, fout: 0.6 }); i++; });
    return;
  }
  const n = { confetti: 22, coins: 10, bubbles: 12, notes: 6, smoke: 8, petals: 12, steam: 5, sparks: 24, tears: 8, flakes: 12 }[kind] || 9;
  for (let i = 0; i < n; i++) {
    const a = rnd(0, TAU), v = rnd(90, 220);
    switch (kind) {
      case 'confetti': add({ kind: 'conf', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 120, ay: 420, drag: 1.6, r: rnd(0, TAU), vr: rnd(-9, 9), flip: rnd(6, 12), s: rnd(5, 8), color: pick(CONF), life: 1.6, fout: 0.6 }); break;
      case 'hearts': add({ kind: 'heart', x: x + rnd(-14, 14), y, vx: rnd(-30, 30), vy: -rnd(70, 140), s: rnd(10, 18), color: pick(HEARTS), sway: 14, life: 1.6, fout: 0.7 }); break;
      case 'notes': add({ kind: 'word', t: pick(['♪', '♫', '♬']), x: x + rnd(-20, 20), y, vx: rnd(-40, 40), vy: -rnd(60, 120), sway: 20, s: rnd(16, 24), color: pick(['#9b5de5', '#4361ee', '#f15bb5', '#1fd1b2']), life: 1.5, fin: 0.1, fout: 0.6 }); break;
      case 'coins': add({ kind: 'coin', plain: true, x, y, vx: Math.cos(a) * v * 0.7, vy: -rnd(160, 300), ay: 700, flip: rnd(6, 12), s: rnd(10, 16), life: 1.3, fout: 0.4 }); break;
      case 'bubbles': add({ kind: 'bubble', x: x + rnd(-16, 16), y, vy: -rnd(40, 110), sway: 12, swf: 3, s: rnd(2.5, 6), life: 1.6, fout: 0.6 }); break;
      case 'smoke': add({ kind: 'puff', x: x + rnd(-10, 10), y: y + r.height * 0.3, vx: rnd(-40, 40), vy: rnd(20, 60), drag: 1.5, s: rnd(10, 18), color: 'rgba(200,200,210,.7)', edge: 'rgba(200,200,210,0)', life: rnd(0.8, 1.3), fout: 0.6 }); break;
      case 'petals': add({ kind: 'petal', x, y, vx: Math.cos(a) * v * 0.6, vy: Math.sin(a) * v * 0.6 - 60, ay: 160, drag: 1.2, r: rnd(0, TAU), vr: rnd(-4, 4), flip: rnd(4, 8), s: rnd(7, 11), color: pick(PETALS), life: 1.8, fout: 0.7 }); break;
      case 'steam': add({ kind: 'puff', x: x + rnd(-12, 12), y: y - r.height * 0.35, vx: rnd(-8, 8), vy: -rnd(30, 60), s: rnd(8, 14), color: 'rgba(215,215,222,.75)', edge: 'rgba(215,215,222,0)', life: rnd(1, 1.6), fin: 0.2, fout: 0.8 }); break;
      case 'sparks': add({ kind: 'spark', x, y, vx: Math.cos(a) * v * 1.4, vy: Math.sin(a) * v * 1.4, ay: 300, drag: 2, s: rnd(1.6, 3), color: pick(['#ffd23f', '#ff8a3d', '#ff4d1f']), life: rnd(0.5, 0.9), fin: 0.01, fout: 0.4 }); break;
      case 'tears': add({ kind: 'dot', x: x + (i % 2 ? 1 : -1) * r.width * 0.25, y: y - 4, vx: (i % 2 ? 1 : -1) * rnd(40, 90), vy: -rnd(60, 120), ay: 520, s: rnd(2, 3.5), color: '#5aa9ff', life: 1, fout: 0.4 }); break;
      case 'flakes': add({ kind: 'flake', x: x + rnd(-20, 20), y, vx: Math.cos(a) * v * 0.4, vy: -rnd(20, 80), ay: 60, s: rnd(1.6, 3), life: 1.6, fout: 0.6 }); break;
      default: add({ kind: 'star', x: x + rnd(-30, 30), y: y + rnd(-30, 30), s: rnd(4, 8), tw: 8, color: pick(['#ffd23f', '#ff9f1c', '#f15bb5']), life: 1.1, fin: 0.1, fout: 0.5 });
    }
  }
}

// The screen effect for a word, now. Reduced motion: its emoji, still.
export function play(name) {
  if (!EFFECTS[name] || document.hidden) return;
  if (calm()) return name === 'emily' ? yeah(true) : quiet(BY[name]?.quiet || (name === 'streak' ? '🔥' : ''));
  start();
  EFFECTS[name]();
}
function quiet(e) {
  if (!e) return;
  const el = document.createElement('div');
  el.className = 'fx-calm';
  el.setAttribute('aria-hidden', 'true');
  el.textContent = e;
  document.body.append(el);
  setTimeout(() => el.remove(), 1800);
}

/* ---------- the secret ---------- */

function yeah(still) {
  const el = document.createElement('div');
  el.className = 'fx-yeah' + (still ? ' still' : '');
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = '<span>YEAH!</span>';
  document.body.append(el);
  setTimeout(() => el.remove(), 2300);
  // Out loud too, when harmonie's sounds are on and the browser allows it.
  try {
    if (H.sounds() && 'speechSynthesis' in window && navigator.userActivation?.hasBeenActive !== false) {
      const u = new SpeechSynthesisUtterance('Yeah!');
      u.pitch = 1.35; u.rate = 1.05;
      speechSynthesis.cancel();
      speechSynthesis.speak(u);
    }
  } catch {}
}
