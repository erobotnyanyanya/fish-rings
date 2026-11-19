// RGB samples are decoded from the local video. Labels describe measurable pixels only.
export const frameWidth = 32;
export const frameHeight = 18;
type Frame = {time: number; rgb: string};
const palette = ['暗色','灰白','红色','绿色','蓝色','混合暖色','青色','紫色'] as const;

function color(r: number, g: number, b: number): number {
  const hi = Math.max(r,g,b), lo = Math.min(r,g,b);
  if (hi < 48) return 0;
  if (hi - lo < 32) return 1;
  if (r > hi * .76 && g > hi * .76) return 5;
  if (g > hi * .76 && b > hi * .76) return 6;
  if (r > hi * .76 && b > hi * .76) return 7;
  return hi === r ? 2 : hi === g ? 3 : 4;
}

type Patch = {color:typeof palette[number]; x:number; y:number; coverage:number};
function accentPatch(labels:number[],counts:number[],background:number):Patch|null {
  if(counts[background] < labels.length*.55)return null;
  const accent=counts.reduce((best,n,i)=>i!==background && (best<0||n>counts[best]) ? i : best,-1);
  const area=counts[accent];
  if(area<labels.length*.03||area>labels.length*.38)return null;
  let left=frameWidth, right=0, top=frameHeight, bottom=0, sx=0, sy=0;
  for(let i=0;i<labels.length;i++)if(labels[i]===accent){
    const x=i%frameWidth,y=Math.floor(i/frameWidth);
    left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);
    sx+=x+.5;sy+=y+.5;
  }
  // Several scattered patches of the same colour cannot attest a moving subject.
  if(area/(1+right-left)/(1+bottom-top)<.75)return null;
  return {color:palette[accent],coverage:Math.round(100*area/labels.length),
    x:Math.round(100*sx/area/frameWidth),y:Math.round(100*sy/area/frameHeight)};
}

export function observeFrames(frames: Frame[], duration: number) {
  if (!Number.isFinite(duration) || duration <= 0 || duration > 14400 ||
      !Array.isArray(frames) || !frames.length || frames.length > 12) throw Error('video_frames_invalid');
  let previous: Buffer | undefined, previousTime = -1;
  let previousPatch:Patch|null=null, previousBackground=-1;
  return frames.map(frame => {
    if (!frame || !Number.isFinite(frame.time) || frame.time < 0 || frame.time <= previousTime || frame.time > duration ||
        typeof frame.rgb !== 'string' || !/^[A-Za-z0-9+/]{2304}$/.test(frame.rgb)) throw Error('video_frames_invalid');
    const pixels = Buffer.from(frame.rgb,'base64'), counts = palette.map(() => 0), labels:number[]=[];
    let diff = 0, luminance = 0;
    for (let i = 0; i < pixels.length; i += 3) {
      const [r,g,b] = [pixels[i],pixels[i+1],pixels[i+2]];
      const label=color(r,g,b);counts[label]++;labels.push(label);
      luminance += .2126*r + .7152*g + .0722*b;
      if (previous) diff += Math.abs(r-previous[i])+Math.abs(g-previous[i+1])+Math.abs(b-previous[i+2]);
    }
    const change = previous ? Math.round(100 * diff / (pixels.length*255)) : null;
    const top = counts.indexOf(Math.max(...counts)), count = pixels.length/3;
    const patch=accentPatch(labels,counts,top);
    const displacement=patch && previousPatch && top===previousBackground && change!==null && change<20 && patch.color===previousPatch.color && Math.abs(patch.coverage-previousPatch.coverage)<=3
      ? {dx:patch.x-previousPatch.x,dy:patch.y-previousPatch.y} : null;
    previousPatch=patch;previousBackground=top;
    const result = {time:frame.time, comparedTo:previous ? previousTime : null, color:palette[top],
      coverage:Math.round(100*counts[top]/count), brightness:Math.round(luminance/count),
      patch,displacement,change, largeChange:change !== null && change >= 20};
    previous = pixels; previousTime = frame.time;
    return result;
  });
}
