// Pictures in the support chat and the admin inbox: shrink a chosen photo in the browser (longest side 1600 px, JPEG)
// so it uploads fast and stays under the server's limit. Small GIFs are sent as they are (to keep the animation).
export async function shrinkImage(file, max = 1600) {
  if (!file || !/^image\//.test(file.type)) throw new Error('Pick a picture (JPG, PNG, WebP or GIF)');
  if (file.size > 25e6) throw new Error('That picture is too big');
  const asURL = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(new Error('Could not read that picture')); r.readAsDataURL(blob); });
  if (file.type === 'image/gif' && file.size < 900e3) return asURL(file);
  let bmp;
  try { bmp = await createImageBitmap(file); } catch {
    bmp = await new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => no(new Error('Could not open that picture')); im.src = URL.createObjectURL(file); });
  }
  const w0 = bmp.width, h0 = bmp.height, k = Math.min(1, max / Math.max(w0, h0));
  const c = document.createElement('canvas'); c.width = Math.round(w0 * k); c.height = Math.round(h0 * k);
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
  for (const q of [0.82, 0.7, 0.55]) { const d = c.toDataURL('image/jpeg', q); if (d.length < 1.3e6) return d; }
  throw new Error('That picture is too big — try a smaller one');
}

// Full-size view of a chat picture (tap to close).
export function viewImage(src) {
  const o = document.createElement('div');
  o.style.cssText = 'position:fixed;inset:0;z-index:100050;background:rgba(0,0,0,.88);display:grid;place-items:center;cursor:zoom-out;padding:16px';
  o.innerHTML = `<img src="${String(src).replace(/"/g, '&quot;')}" alt="" style="max-width:100%;max-height:100%;border-radius:10px;box-shadow:0 20px 60px #000">`;
  o.onclick = () => o.remove(); addEventListener('keydown', function k(e) { if (e.key === 'Escape') { o.remove(); removeEventListener('keydown', k); } });
  document.body.append(o);
}

// Picture files in a paste or a drop (screenshots pasted from the clipboard included).
export function imageFiles(dt) {
  if (!dt) return [];
  const out = [...(dt.files || [])].filter((f) => /^image\//.test(f.type));
  if (!out.length) for (const it of dt.items || []) if (it.kind === 'file' && /^image\//.test(it.type)) { const f = it.getAsFile(); if (f) out.push(f); }
  return out;
}
export const hasFiles = (dt) => !!dt && [...(dt.types || [])].includes('Files');
