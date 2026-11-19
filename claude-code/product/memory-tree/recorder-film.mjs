// The bundled lossless film is encoded from this 72-second RGB timeline at 2 fps.
export const recorderDuration = 72;
export const recorderFilmId = 'studio-light-v1';
export const recorderSubtitles = `WEBVTT

00:00:02.000 --> 00:00:05.000
摄影先看背景，把亮色放在左边。

00:00:27.000 --> 00:00:31.000
摄影练习：把同一块侧光从左移到右，再对照构图。

00:00:58.000 --> 00:01:02.000
等背景由蓝转红，再拍一张比较摄影用光。

00:01:09.000 --> 00:01:11.500
最后把灯光调暗，保留一张对照。
`;

export function recorderSamples() {
  const samples = [];
  for (let index = 0; index < recorderDuration * 2; index++) {
    const time = index / 2, xOffset = time < 27 ? 3 : 22;
    const background = time < 58 ? [14,45,188] : time < 69 ? [218,32,20] : [34,12,10];
    const pixels = Buffer.alloc(32*18*3);
    for (let y=0; y<18; y++) for (let x=0; x<32; x++) {
      const patch = time < 69 && x >= xOffset && x < xOffset + 6 && y >= 5 && y < 11;
      pixels.set(patch ? [238,201,18] : background,3*(32*y+x));
    }
    samples.push({time,rgb:pixels.toString('base64')});
  }
  return samples;
}
