// Deliberately finite demo fixtures. Never consulted by either real converter.
export const examples = [
  ['ahla bik ya bro tahki berrasmi?', 'أهلا بيك يا برو، تحكي بالرسمي؟'],
  ['hedhi ahla 7aja', 'هاذي أحلى حاجة'],
  ['3lech ma jitich lbere7', 'علاش ما جيتش البارح؟'],
  ['n7eb nemchi na9ra ama manjjmtch', 'نحب نمشي نقرا أمّا ما نجّمتش'],
  ['chna3mel b 84 diamonds', 'شنعمل بأربعة وثمانين diamonds؟'],
  ['ya m3kky ma t7ebch tal3eb?', 'يا ماكّي، ما تحبّش تلعب؟'],
  ['merci ya gooba 3al live', 'merci يا ڨوبا عالـ live']
];

export function cue() {
  const rate = 22050, frames = rate * 0.6;
  const data = Buffer.alloc(44 + frames * 2);
  data.write('RIFF');
  data.writeUInt32LE(data.length - 8, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24);
  data.writeUInt32LE(rate * 2, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) {
    const t = i / rate, note = t < 0.22 ? 587 : 880, elapsed = t < 0.22 ? t : t - 0.22;
    const volume = Math.min(1, elapsed * 120) * Math.exp(-elapsed * 13);
    data.writeInt16LE(Math.round(10000 * volume * Math.sin(2 * Math.PI * note * t)), 44 + i * 2);
  }
  return data;
}
