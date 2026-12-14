// CapRocket FFmpeg export. Supports original image clips, editable smooth zoom,
// color edge glow on clips, and glowing editable captions.
// Works with old projects: zoom and glow are optional.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ffmpegPath = require('ffmpeg-static').replace('app.asar', 'app.asar.unpacked');
const ffprobePath = require('ffprobe-static').path.replace('app.asar', 'app.asar.unpacked');
const DEFAULT_FONT = 'C:/Windows/Fonts/arial.ttf';
const num = (n) => Number(n).toFixed(6);

function filterPath(p) {
  return "'" + String(p).replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "'\\''") + "'";
}
function isStillMedia(m) {
  return m?.type === 'image' || /\.(png|jpe?g|webp|bmp|tiff?|gif)$/i.test(m?.path || '');
}
function clamp(n, min, max) {
  return Math.max(min, Math.min(max, Number(n) || 0));
}
function colorHex(s) {
  return /^#[\da-f]{6}$/i.test(s || '') ? s.slice(1) : '00ff88';
}
function clipZoom(clip) {
  const z = clip.zoom || {};
  return {
    start: z.enabled === false ? 1 : clamp(z.start ?? clip.zoom_start ?? clip.zoomStart ?? 1, 1, 1.5),
    end: z.enabled === false ? 1 : clamp(z.end ?? clip.zoom_end ?? clip.zoomEnd ?? 1, 1, 1.5),
    easing: z.easing === 'linear' ? 'linear' : 'cosine',
  };
}
function clipGlow(clip) {
  const g = clip.glow || {};
  return {
    enabled: !!g.enabled,
    color: colorHex(g.color),
    strength: clamp(g.strength ?? 0.5, 0, 1) * clamp(g.opacity ?? 1, 0, 1),
    blur: clamp(g.blur ?? 16, 0, 60),
  };
}

function probe(file) {
  return new Promise((resolve, reject) => {
    const args = ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file];
    const p = spawn(ffprobePath, args, { windowsHide: true });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
    p.on('close', (code) => {
      if (code !== 0) return reject(new Error(err || `ffprobe exited with ${code}`));
      const info = JSON.parse(out);
      const streams = info.streams || [];
      const v = streams.find((s) => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic));
      const a = streams.find((s) => s.codec_type === 'audio');
      resolve({
        duration: parseFloat(info.format && info.format.duration) || 0,
        hasVideo: !!v,
        hasAudio: !!a,
        width: v ? v.width : 0,
        height: v ? v.height : 0,
        frameRate: v ? String(v.r_frame_rate || '0/1').split('/').reduce((a,b)=>Number(a)/Number(b)) : 0,
        frames: v?.nb_frames ? Number(v.nb_frames) : null,
      });
    });
    p.on('error', reject);
  });
}

// Fractional zoom is evaluated once per rendered frame, centered, and
// cosine-eased to match the Money Atlas smooth-perspective motion timing.
function zoomFilter(clip, frames, width, height, fps) {
  const z = clipZoom(clip);
  if (z.start === 1 && z.end === 1) return 'null';
  const denominator = Math.max(1, Math.round((clip.zoom?.duration || frames / fps) * fps) - 1);
  const progress = z.easing === 'linear'
    ? `(min(on,${denominator})/${denominator})`
    : `(0.5-0.5*cos(PI*min(on,${denominator})/${denominator}))`;
  const value = `(${num(z.start)}+(${num(z.end - z.start)})*${progress})`;
  const cx=clamp(clip.zoom?.centerX ?? .5,0,1), cy=clamp(clip.zoom?.centerY ?? .5,0,1);
  const left=`(W*((${value})-1)*${cx})`, right=`(W*((${value})-1)*${1-cx})`;
  const top=`(H*((${value})-1)*${cy})`, bottom=`(H*((${value})-1)*${1-cy})`;
  return `perspective=x0='-${left}':y0='-${top}':x1='W+${right}':y1='-${top}':x2='-${left}':y2='H+${bottom}':x3='W+${right}':y3='H+${bottom}':sense=destination:eval=frame:interpolation=cubic`;
}

// Soft, colored inner edge halo. This is an edge glow, not a full-frame bloom.
function clipGlowFilters(clip, width, height) {
  const g = clipGlow(clip);
  if (!g.enabled || g.strength <= 0 || g.blur <= 0) return [];
  const thicknesses = [1.3, 0.7, 0.3].map((v) => Math.max(1, Math.round(g.blur * v)));
  const alphas = [0.07, 0.11, 0.18].map((v) => (v * g.strength).toFixed(3));
  return thicknesses.map((thickness, i) =>
    `drawbox=x=0:y=0:w=${width}:h=${height}:color=0x${g.color}@${alphas[i]}:t=${thickness}`
  );
}

function drawTextFilter(textClip, txtFile, W, H, glowLayer) {
  const color = colorHex(textClip.color || '#ffffff');
  const g = clipGlow(textClip);
  const fontSize = Math.max(1, Math.round(Number(textClip.size) || 48));
  const x = num(textClip.x ?? 0.5), y = num(textClip.y ?? 0.85);
  const start = num(textClip.start), end = num(textClip.start + textClip.duration);
  const fonts = {Arial:'arial',Calibri:'calibri',Verdana:'verdana',Georgia:'georgia','Times New Roman':'times'};
  const base = fonts[textClip.fontFamily] || 'arial';
  const suffix = textClip.bold && textClip.italic ? (['arial','times'].includes(base)?'bi':'z') : textClip.bold ? (['arial','times'].includes(base)?'bd':'b') : textClip.italic ? 'i' : '';
  const candidate = `C:/Windows/Fonts/${base}${suffix}.ttf`;
  const font = textClip.font || (fs.existsSync(candidate) ? candidate : DEFAULT_FONT);
  const fadeIn=Math.max(0,Number(textClip.fadeIn)||0), fadeOut=Math.max(0,Number(textClip.fadeOut)||0);
  const alpha=`min(1,min(${fadeIn ? `(t-(${start}))/${num(fadeIn)}` : '1'},${fadeOut ? `((${end})-t)/${num(fadeOut)}` : '1'}))`;
  const common = `fontfile=${filterPath(font)}:textfile=${filterPath(txtFile)}:` +
    `expansion=none:fontsize=${fontSize}:x=(w*${x})-text_w/2:y=(h*${y})-text_h/2:` +
    `alpha='max(0,${alpha})':enable='gte(t,${start})*lt(t,${end})'`;
  if (glowLayer && g.enabled && g.strength > 0 && g.blur > 0) {
    const outer = glowLayer === 'outer';
    const borderWidth = Math.max(1, Math.round(g.blur * (outer ? 0.75 : 0.33)));
    const opacity = (g.strength * (outer ? 0.14 : 0.30)).toFixed(3);
    return `drawtext=${common}:fontcolor=0x${g.color}@0.01:` +
      `borderw=${borderWidth}:bordercolor=0x${g.color}@${opacity}`;
  }
  return `drawtext=${common}:fontcolor=0x${color}:borderw=${clamp(textClip.outline ?? 2,0,20)}:bordercolor=black`;
}

// project: { width, height, fps, media[], videoClips[], textClips[], audioClips[] }
function buildExportArgs(project, outFile, tmpDir) {
  const W = Math.round(project.width), H = Math.round(project.height), fps = Math.round(project.fps);
  if (!(W > 0 && H > 0 && fps > 0)) throw new Error('Invalid resolution or FPS.');
  const mediaById = Object.fromEntries(project.media.map((m) => [m.id, m]));
  const inputs = [];
  const filters = [];
  const clips = project.videoClips.filter((c) => mediaById[c.mediaId]);
  if (clips.length === 0) throw new Error('The video track is empty.');

  clips.forEach((clip, i) => {
    const m = mediaById[clip.mediaId];
    const duration = clip.out - clip.in;
    if (!(duration > 0)) throw new Error(`Invalid duration in video clip ${i + 1}`);
    const frames = Math.max(1, Math.round(duration * fps));
    const still = isStillMedia(m);
    if (still) {
      // Loop the original image until the editable clip ends.
      // Decode and scale the PNG once; repeat the cached canvas in the filter.
      inputs.push('-threads', '2', '-i', m.path);
    } else {
      inputs.push('-i', m.path);
    }

    const baseScale = (still ? clip.fit !== 'contain' : clip.fit === 'cover')
      ? `scale=${W}:${H}:flags=lanczos:force_original_aspect_ratio=increase,crop=${W}:${H}`
      : `scale=${W}:${H}:force_original_aspect_ratio=decrease,` +
        `pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black`;
    const chain = [
      still ? `[${i}:v]${baseScale},loop=loop=-1:size=1:start=0,setpts=N/(${fps}*TB),trim=start=${num(clip.in)}:end=${num(clip.out)}` : `[${i}:v]trim=start=${num(clip.in)}:end=${num(clip.out)}`,
      'setpts=PTS-STARTPTS', `fps=${fps}`, ...(still ? [] : [baseScale]),
      zoomFilter(clip, frames, W, H, fps),
      ...clipGlowFilters(clip, W, H),
      `trim=end_frame=${frames}`, `setpts=N/(${fps}*TB)`, 'setsar=1',
      `format=yuv420p[v${i}]`,
    ];
    filters.push(chain.join(','));

    const vol = clip.volume ?? 1;
    if (!still && m.hasAudio && !clip.muted) {
      filters.push(
        `[${i}:a]atrim=start=${num(clip.in)}:end=${num(clip.out)},asetpts=PTS-STARTPTS,` +
        `volume=${vol},aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}]`
      );
    } else {
      filters.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${num(frames / fps)},aformat=sample_fmts=fltp[a${i}]`);
    }
  });
  filters.push(clips.map((_, i) => `[v${i}][a${i}]`).join('') +
    `concat=n=${clips.length}:v=1:a=1[vcat][acat]`);
  const total = clips.reduce((s, c) => s + Math.max(1, Math.round((c.out - c.in) * fps)) / fps, 0);

  let vLabel = 'vcat';
  project.textClips.forEach((t, i) => {
    const txtFile = path.join(tmpDir, `text_${i}.txt`);
    fs.writeFileSync(txtFile, String(t.text ?? ''), 'utf8');
    const glow = clipGlow(t);
    if (glow.enabled && glow.strength > 0 && glow.blur > 0) {
      for (const layer of ['outer', 'inner']) {
        const next = `vg${i}_${layer}`;
        filters.push(`[${vLabel}]${drawTextFilter(t, txtFile, W, H, layer)}[${next}]`);
        vLabel = next;
      }
    }
    const next = `vt${i}`;
    filters.push(`[${vLabel}]${drawTextFilter(t, txtFile, W, H, null)}[${next}]`);
    vLabel = next;
  });

  const music = project.audioClips.filter((c) => mediaById[c.mediaId]);
  const mixLabels = ['[acat]'];
  music.forEach((c, j) => {
    const idx = clips.length + j;
    inputs.push('-i', mediaById[c.mediaId].path);
    const delay = Math.max(0, Math.round(c.start * 1000));
    filters.push(
      `[${idx}:a]atrim=start=${num(c.in)}:end=${num(c.out)},asetpts=PTS-STARTPTS,` +
      `volume=${c.volume ?? 1},aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,` +
      `adelay=${delay}|${delay}[m${j}]`
    );
    mixLabels.push(`[m${j}]`);
  });
  let aLabel = 'acat';
  if (music.length) {
    filters.push(`${mixLabels.join('')}amix=inputs=${mixLabels.length}:duration=first:normalize=0[amix]`);
    aLabel = 'amix';
  }

  return {
    args: [
      '-y', '-hide_banner', ...inputs,
      '-filter_complex', filters.join(';'),
      '-map', `[${vLabel}]`, '-map', `[${aLabel}]`,
      '-c:v', 'libx264', '-threads', '2', '-preset', ['ultrafast','veryfast','fast','medium'].includes(project.exportPreset) ? project.exportPreset : 'veryfast', '-crf', String(clamp(project.crf ?? 20, 0, 51)), '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '192k',
      '-t', num(total), '-movflags', '+faststart',
      '-progress', 'pipe:1', '-nostats', outFile,
    ],
    total,
  };
}

function runExportLegacy(project, outFile, onProgress) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fve-'));
  let args, total;
  try {
    ({ args, total } = buildExportArgs(project, outFile, tmpDir));
    // Keep the long filter graph out of the Windows command line.
    const pos = args.indexOf('-filter_complex');
    const filterFile = path.join(tmpDir, 'filtergraph.txt');
    fs.writeFileSync(filterFile, args[pos + 1], 'utf8');
    args.splice(pos, 2, '-filter_complex_script', filterFile);
  } catch (err) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    throw err;
  }
  const proc = spawn(ffmpegPath, args, { windowsHide: true });
  let log = '';
  const promise = new Promise((resolve, reject) => {
    proc.stdout.on('data', (d) => {
      const match = /out_time_us=(\d+)/.exec(d.toString());
      if (match && total > 0) onProgress?.(Math.min(1, Number(match[1]) / 1e6 / total));
    });
    proc.stderr.on('data', (d) => {
      log += d;
      if (log.length > 20000) log = log.slice(-20000);
    });
    proc.on('error', (e) => {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      reject(e);
    });
    proc.on('close', (code) => {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      if (code === 0) {
        onProgress?.(1);
        resolve(outFile);
      } else {
        reject(new Error(`FFmpeg failed (code ${code}):\n${log.slice(-3000)}`));
      }
    });
  });
  return { promise, cancel: () => proc.kill('SIGKILL') };
}

// Render bounded segments sequentially: memory and Windows command length do not
// grow with the number of source images. Only final mixing opens audio inputs.
function runExport(project, outFile, onProgress) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-export-'));
  let active, canceled = false;
  const total = project.videoClips.reduce((s,c) => s + Math.round((c.out-c.in)*project.fps)/project.fps,0);
  const run = args => new Promise((resolve,reject) => {
    if(canceled) return reject(new Error('Export canceled'));
    const pos = args.indexOf('-filter_complex');
    if(pos >= 0) { const file = path.join(dir,'graph.txt'); fs.writeFileSync(file,args[pos+1]); args.splice(pos,2,'-filter_complex_script',file); }
    active = spawn(ffmpegPath, ['-filter_complex_threads','4',...args], {windowsHide:true});
    let log = '';
    active.stderr.on('data', d => {log=(log+d).slice(-6000);});
    active.stdout.on('data', () => {});
    active.on('error',reject);
    active.on('close', code => code === 0 ? resolve() : reject(new Error(`FFmpeg exited ${code}: ${log}`)));
  });
  const promise = (async () => {
    if(!project.videoClips.length) throw new Error('Video track is empty');
    if(project.media.some(m => !fs.existsSync(m.path))) throw new Error('Project contains missing media. Relink it before export.');
    const parts = []; let offset=0;
    for(let i=0;i<project.videoClips.length;i++) {
      const clip=project.videoClips[i], duration=Math.round((clip.out-clip.in)*project.fps)/project.fps;
      const texts=project.textClips.filter(t => t.start < offset+duration && t.start+t.duration>offset).map(t => ({...t,start:t.start-offset}));
      const part=path.join(dir,`part-${i}.mkv`);
      const {args}=buildExportArgs({...project,videoClips:[clip],textClips:texts,audioClips:[]},part,dir);
      args[args.indexOf('-c:a')+1]='pcm_s16le';
      await run(args); parts.push(part); offset+=duration; onProgress?.(.9*offset/total);
    }
    const list=path.join(dir,'concat.txt');
    fs.writeFileSync(list,parts.map(p => "file '"+p.replace(/\\/g,'/').replace(/'/g,"'\\''")+"'").join('\n'));
    const args=['-y','-hide_banner','-f','concat','-safe','0','-i',list];
    // Matroska segment timestamps round to milliseconds. Rebuild the audio
    // clock from cumulative sample count before mixing the continuous WAV.
    const filters=['[0:a]asetpts=N/SR/TB[clock]'], labels=['[clock]'];
    project.audioClips.forEach((c,i) => {
      const m=project.media.find(m => m.id===c.mediaId); if(!m) throw new Error('Audio media missing');
      args.push('-i',m.path);
      const delay=Math.max(0,Math.round(c.start*1000));
      filters.push(`[${i+1}:a]atrim=start=${num(c.in)}:end=${num(c.out)},asetpts=PTS-STARTPTS,volume=${c.muted?0:c.volume??1},aresample=48000,adelay=${delay}|${delay}[a${i}]`);
      labels.push(`[a${i}]`);
    });
    if(filters.length) {filters.push(`${labels.join('')}amix=inputs=${labels.length}:duration=first:normalize=0[mix]`); args.push('-filter_complex',filters.join(';'));}
    args.push('-map','0:v','-map',filters.length?'[mix]':'0:a','-c:v','copy','-c:a','aac','-b:a','192k','-t',num(total),'-movflags','+faststart',outFile);
    await run(args);
    const info=await probe(outFile);
    const expectedFrames=project.videoClips.reduce((sum,c)=>sum+Math.round((c.out-c.in)*project.fps),0);
    if(!info.hasVideo || !info.hasAudio || Math.abs(info.duration-total)>.15 || info.width!==project.width || info.height!==project.height || (info.frames && info.frames!==expectedFrames)) throw new Error('Output stream/duration/dimension/frame-count validation failed');
    const audioValidation=await require('./audio-validation.cjs')(project,outFile,total,ffmpegPath);
    fs.writeFileSync(outFile+'.validation.json',JSON.stringify({info,expectedFrames,audioValidation},null,2));
    onProgress?.(1); return outFile;
  })().finally(() => fs.rmSync(dir,{recursive:true,force:true}));
  return {promise,cancel:()=>{canceled=true;active?.kill();}};
}

module.exports = { ffmpegPath, ffprobePath, probe, buildExportArgs, runExport };
