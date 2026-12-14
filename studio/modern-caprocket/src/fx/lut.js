// 3D LUTs (.cube files): the bundled ones and the user's own. A clip's LUT is applied by a GPU pass (gl.js
// lutPass), the same in the player and the export.
//
// grade.lut = { ref: { bundled: 'file.cube' } | { path: 'C:\\...\\look.cube' }, name, intensity (0..100) }

export const BUNDLED_LUTS = [
  { file: 'slay-01-amber.cube', name: 'Amber' },
  { file: 'slay-02-fade.cube', name: 'Fade' },
  { file: 'slay-03-neon.cube', name: 'Neon' },
  { file: 'slay-04-film.cube', name: 'Film' },
  { file: 'slay-05-portrait.cube', name: 'Portrait' },
].map((l) => ({ ...l, ref: { bundled: l.file }, credit: 'slay (CC BY 4.0)' }));
export const LUT_CREDIT_URL = 'https://www.slaycamera.com';

export const lutKey = (ref) => (ref?.bundled ? `b:${ref.bundled}` : ref?.path ? `p:${ref.path}` : '');
export const lutOn = (lut) => !!(lut && lutKey(lut.ref) && (lut.intensity ?? 100) > 0);

// .cube text -> { size, data: Uint8Array RGBA laid out as size slices of size x size (red across, green down,
// blue picks the slice) }, or throws.
export function parseCube(text) {
  let size = 0;
  let min = [0, 0, 0];
  let max = [1, 1, 1];
  const values = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    const key = parts[0].toUpperCase();
    if (key === 'LUT_3D_SIZE') size = Number(parts[1]);
    else if (key === 'DOMAIN_MIN') min = parts.slice(1, 4).map(Number);
    else if (key === 'DOMAIN_MAX') max = parts.slice(1, 4).map(Number);
    else if (key === 'LUT_1D_SIZE') throw new Error('1D LUTs are not supported; use a 3D .cube LUT.');
    else if (/^[-+.\d]/.test(parts[0]) && parts.length >= 3) values.push(Number(parts[0]), Number(parts[1]), Number(parts[2]));
  }
  if (!(size >= 2 && size <= 129)) throw new Error('Not a 3D .cube LUT (no LUT_3D_SIZE).');
  if (values.length < size * size * size * 3) throw new Error('The LUT file is incomplete.');
  // .cube order: red changes fastest, then green, then blue.
  const data = new Uint8Array(size * size * size * 4);
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        const s = ((b * size + g) * size + r) * 3;
        const d = (g * size * size + b * size + r) * 4; // row g, column b * size + r
        for (let c = 0; c < 3; c++) {
          const v = (values[s + c] - min[c]) / ((max[c] - min[c]) || 1);
          data[d + c] = Math.round(Math.min(1, Math.max(0, v)) * 255);
        }
        data[d + 3] = 255;
      }
    }
  }
  return { size, data };
}

const cache = new Map(); // key -> { size, data } | Promise | { error }
const listeners = new Set();
export const onLutLoaded = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

// The LUT if it is loaded (synchronous, for the draw loops), else null.
export function getLut(ref) {
  const v = cache.get(lutKey(ref));
  return v && v.data ? v : null;
}

// Loads (once) and returns the LUT, or { error }.
export function loadLut(ref) {
  const key = lutKey(ref);
  if (!key) return Promise.resolve({ error: 'No LUT' });
  const v = cache.get(key);
  if (v) return v.then ? v : Promise.resolve(v);
  const p = window.api.readLut(ref).then((res) => {
    let out;
    try {
      out = res.error ? { error: res.error } : parseCube(res.text);
    } catch (e) {
      out = { error: e.message };
    }
    cache.set(key, out);
    listeners.forEach((fn) => fn(key));
    return out;
  });
  cache.set(key, p);
  return p;
}

// Every LUT a project uses, loaded (before an export).
export function loadProjectLuts(project) {
  const clips = [...project.videoClips, ...(project.overlayClips || [])];
  const refs = [
    ...clips.filter((c) => lutOn(c.grade?.lut)).map((c) => c.grade.lut.ref),
    ...clips.filter((c) => typeof c.filter === 'string' && c.filter.startsWith('lut:')).map((c) => ({ bundled: c.filter.slice(4) })),
  ];
  return Promise.all(refs.map(loadLut));
}
