// Rebuild the public Cast diagnostic with FFmpeg (drawtext, H.264 and AAC).
// Optional argument: path to a bold TTF font.
import { execFileSync } from 'node:child_process';

const font = process.argv[2] || '/System/Library/Fonts/Supplemental/Arial Bold.ttf';
const filters = [];
function label(text, size, x, y, color, when = '1') {
  filters.push(`drawtext=fontfile='${font}':text='${text}':fontsize=${size}:x=${x}:y=${y}:fontcolor=${color}:enable='${when}'`);
}
function box(x, y, w, h, color, when = '1') {
  filters.push(`drawbox=x=${x}:y=${y}:w=${w}:h=${h}:color=${color}:t=fill:enable='${when}'`);
}
const mint = '0x54E8B4';
label('M E T R O N O M E', 28, '(w-tw)/2', 104, mint);
label('Cast test', 72, '(w-tw)/2', 176, 'white');
for (let i = 0; i < 4; i++) {
  const x = 224 + i * 216;
  const lit = `between(mod(t,4),${i + 0.5},${i + 0.78})`;
  box(x, 308, 184, 164, '0x233141');
  box(x, 308, 184, 164, mint, lit);
  label(String(i + 1), 80, x + 70, 360, '0xBBC9DA');
  label(String(i + 1), 80, x + 70, 360, '0x0C1726', lit);
}
label('One click per flash', 36, '(w-tw)/2', 540, '0xBBC9DA');
box(224, 618, 832, 6, '0x233141');
for (let i = 0; i < 8; i++) box(224 + 104 * i, 618, 104, 6, mint, `gte(t,${i + 0.5})`);

// A quiet, decaying test pulse halfway through each second.
const pulse = 'if(between(mod(t,1),0.5,0.56),0.24*sin(2*PI*950*t)*exp(-85*(mod(t,1)-0.5)),0)';
execFileSync(process.env.FFMPEG || 'ffmpeg', [
  '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x0C1726:s=1280x720:r=24:d=8',
  '-f', 'lavfi', '-i', `aevalsrc='${pulse}':s=48000:d=8`, '-vf', filters.join(','),
  '-c:v', 'libx264', '-profile:v', 'main', '-level:v', '3.1', '-pix_fmt', 'yuv420p', '-crf', '19',
  '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', 'public/cast-check.mp4',
], { stdio: 'inherit' });
