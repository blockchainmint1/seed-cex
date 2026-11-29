import { expect,test } from 'bun:test';
import { encode,decode } from 'fast-png';
import { encode as jpeg } from 'jpeg-js';
import { encode as webp } from '@stacksjs/ts-webp';
import { inspectSource } from '../source-image';
import { normalizeOnServer } from './image.server';
import { CREATIVE_SPECS } from '../creative-rules';

const rgb=(w:number,h:number)=>{const data=new Uint8Array(w*h*3);for(let i=0;i<data.length;i+=3){data[i]=15;data[i+1]=70;data[i+2]=46;}return data;};
const rgba=(w:number,h:number)=>{const data=new Uint8Array(w*h*4);for(let i=0;i<data.length;i+=4){data[i]=15;data[i+1]=70;data[i+2]=46;data[i+3]=255;}return data;};
for(const [spot,spec] of Object.entries(CREATIVE_SPECS))test(`${spot} server decodes and re-encodes exact RGB PNG`,()=>{const input=encode({width:spec.width,height:spec.height,data:rgb(spec.width,spec.height),channels:3});const output=normalizeOnServer(input,spot as keyof typeof CREATIVE_SPECS);expect(decode(output).width).toBe(spec.width);expect(decode(output).height).toBe(spec.height);expect(output.length).toBeLessThanOrEqual(2097152);});
test('JPG is decoded and stored as static PNG',()=>{const input=jpeg({width:600,height:600,data:rgba(600,600)},85).data;expect(inspectSource(input,'coin_side').mime).toBe('image/jpeg');expect(decode(normalizeOnServer(input,'coin_side')).height).toBe(600);});
test('lossless WebP is decoded and stored as static PNG',()=>{const input=webp({width:600,height:600,data:rgba(600,600)},{lossless:true});expect(inspectSource(input,'coin_side').mime).toBe('image/webp');expect(decode(normalizeOnServer(input,'coin_side')).height).toBe(600);});
test('over 2097152 bytes and wrong dimensions are refused before decode',()=>{expect(()=>normalizeOnServer(new Uint8Array(2097153),'coin_side')).toThrow('2 MiB');expect(()=>normalizeOnServer(encode({width:601,height:600,data:rgb(601,600),channels:3}),'coin_side')).toThrow('601 × 600');});
test('bad PNG CRC and malformed compressed payload are rejected',()=>{const b=encode({width:600,height:600,data:rgb(600,600),channels:3});b[40]=(b[40]??0)^1;expect(()=>normalizeOnServer(b,'coin_side')).toThrow('Malformed');});
test('SVG, scripts, pixels and unknown formats are refused',()=>{for(const s of ['<svg/>','<script>alert(1)</script>','GIF89a'])expect(()=>inspectSource(new TextEncoder().encode(s),'coin_side')).toThrow();expect(()=>inspectSource(encode({width:1,height:1,data:rgb(1,1),channels:3}),'coin_side')).toThrow('1 × 1');});
test('animated WebP flags are rejected, not silently flattened',()=>{const b=webp({width:600,height:600,data:rgba(600,600)},{lossless:true});const header=new Uint8Array(18);header.set(new TextEncoder().encode('VP8X'));new DataView(header.buffer).setUint32(4,10,true);header[8]=2;const full=new Uint8Array(b.length+18);full.set(b.subarray(0,12));full.set(header,12);full.set(b.subarray(12),30);new DataView(full.buffer).setUint32(4,full.length-8,true);expect(()=>inspectSource(full,'coin_side')).toThrow('Animated');});
test('animated PNG is rejected before browser or server decoding',()=>{
  const b=encode({width:600,height:600,data:rgb(600,600),channels:3});const chunk=new Uint8Array(20);new DataView(chunk.buffer).setUint32(0,8);chunk.set(new TextEncoder().encode('acTL'),4);new DataView(chunk.buffer).setUint32(8,2);
  let crc=0xffffffff;for(const x of chunk.subarray(4,16)){crc^=x;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}new DataView(chunk.buffer).setUint32(16,(crc^0xffffffff)>>>0);
  const animated=new Uint8Array(b.length+20);animated.set(b.subarray(0,33));animated.set(chunk,33);animated.set(b.subarray(33),53);expect(()=>inspectSource(animated,'coin_side')).toThrow('Animated');expect(()=>normalizeOnServer(animated,'coin_side')).toThrow('Animated');
});
test('normalized PNG output also enforces the exact 2097152-byte cap',()=>{
  const data=new Uint8Array(1200*675*4);let seed=1234567;
  for(let i=0;i<data.length;i++){seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;data[i]=seed&255;}
  const input=jpeg({width:1200,height:675,data},95).data;
  expect(input.length).toBeLessThanOrEqual(2097152);
  expect(()=>normalizeOnServer(input,'home_spotlight')).toThrow('normalized PNG exceeds 2 MiB');
});