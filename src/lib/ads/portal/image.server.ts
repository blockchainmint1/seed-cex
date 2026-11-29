import { decode as decodePng, encode } from 'fast-png';
import { decode as decodeJpeg } from 'jpeg-js';
import { decode as decodeWebp } from '@stacksjs/ts-webp';
import { inflateSync } from 'node:zlib';
import { inspectSource } from '../source-image';
import { CREATIVE_MAX_BYTES, pngProblem } from '../creative-rules';
import type { AdSpot } from '../ad-rules';

/** Bounded pure-JS decoding, no native binaries, external fetch or source metadata retained. */
export function normalizeOnServer(bytes: Uint8Array, spot: AdSpot): Uint8Array {
  const info = inspectSource(bytes, spot);
  let decoded: {width:number; height:number; data:Uint8Array | Uint8ClampedArray; channels?:number};
  try {
    if (info.mime === 'image/png') {
      // Bound inflated scanlines before fast-png allocates its decompressed buffer.
      const parts:Uint8Array[]=[];let total=0,pos=8;
      const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
      while(pos+12<=bytes.length){const n=view.getUint32(pos);if(String.fromCharCode(...bytes.subarray(pos+4,pos+8))==='IDAT'){const part=bytes.subarray(pos+8,pos+8+n);parts.push(part);total+=part.length;}pos+=n+12;}
      const compressed=new Uint8Array(total);let offset=0;for(const part of parts){compressed.set(part,offset);offset+=part.length;}
      inflateSync(compressed,{maxOutputLength:info.width*info.height*4+2*(info.width+info.height)+1024});
      const png = decodePng(bytes, {checkCrc:true});
      if (!(png.data instanceof Uint8Array)) throw new Error('Use an 8-bit PNG.');
      decoded = {...png, data:png.data};
    } else if (info.mime === 'image/jpeg') decoded = decodeJpeg(bytes, {useTArray:true, formatAsRGBA:true, tolerantDecoding:false, maxResolutionInMP:1, maxMemoryUsageInMB:48});
    else decoded = decodeWebp(bytes, {format:'rgba'});
  } catch { throw new Error('This image could not be safely decoded. Export it as a static RGB PNG.'); }
  if (decoded.width !== info.width || decoded.height !== info.height) throw new Error('Image dimensions do not match its decoded contents.');
  const channels = decoded.channels ?? 4;
  if (![3,4].includes(channels) || decoded.data.length !== info.width * info.height * channels) throw new Error('Invalid RGB image contents.');
  const output = encode({width:info.width,height:info.height,data:decoded.data,channels,depth:8});
  if (output.length > CREATIVE_MAX_BYTES) throw new Error('The normalized PNG exceeds 2 MiB. Simplify or optimize the artwork.');
  const problem = pngProblem(output,spot); if (problem) throw new Error(problem);
  return output;
}