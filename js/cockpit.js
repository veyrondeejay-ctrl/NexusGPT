// Floating cockpit: an always-on-top mini window (Document Picture-in-Picture, Chrome/Edge on a computer).
// Where that isn't available (phones, Safari, Firefox) the same cockpit opens as a full-screen panel in the page.
// Used by all three traders: renderFn returns the cockpit HTML, bindFn wires its buttons.
import { log } from './log.js';

export class Cockpit {
  constructor(renderFn, bindFn, { title = 'Nexus cockpit', bodyClass = 'cockpit-body', width = 380, height = 640 } = {}) {
    this.win = null; this.root = null; this.overlay = null;
    this.render = renderFn; // () => html string
    this.bind = bindFn;     // (root) => void
    this.opts = { title, bodyClass, width, height };
  }

  // Picture-in-Picture only on a computer (mouse/trackpad); phones and tablets get the full-screen panel.
  get pip() { return typeof window !== 'undefined' && 'documentPictureInPicture' in window && !matchMedia('(pointer: coarse)').matches; }
  get supported() { return true; } // Picture-in-Picture, or the in-page panel
  get isOpen() { return (!!this.win && !this.win.closed) || !!this.overlay; }

  async open() {
    if (this.isOpen) { this.win?.focus?.(); return; }
    if (this.pip) {
      try {
        const pip = await window.documentPictureInPicture.requestWindow({ width: this.opts.width, height: this.opts.height });
        for (const node of document.querySelectorAll('link[rel="stylesheet"], style')) pip.document.head.appendChild(node.cloneNode(true));
        pip.document.title = this.opts.title;
        pip.document.documentElement.className = document.documentElement.className;
        pip.document.body.className = this.opts.bodyClass;
        pip.document.body.innerHTML = '<div id="cockpit-root"></div>';
        this.win = pip; this.root = pip.document.getElementById('cockpit-root');
        pip.addEventListener('pagehide', () => { this.win = null; this.root = null; log.info('ui', 'Floating cockpit closed'); this.onClose?.(); });
        log.ok('ui', 'Floating cockpit opened');
        this.update();
        return;
      } catch (e) { log.warn('ui', `Floating window unavailable (${e.message}) — opening the cockpit in the page`); }
    }
    const ov = document.createElement('div');
    ov.className = `ck-overlay ${this.opts.bodyClass}`;
    ov.innerHTML = '<button class="ck-x" type="button" aria-label="Close cockpit">×</button><div class="ck-root"></div>';
    ov.querySelector('.ck-x').onclick = () => this.close();
    document.body.append(ov);
    document.documentElement.classList.add('ck-open');
    this.overlay = ov; this.root = ov.querySelector('.ck-root');
    requestAnimationFrame(() => ov.classList.add('in'));
    log.ok('ui', 'Cockpit opened');
    this.update();
  }

  close() {
    try { this.win?.close(); } catch { /* */ }
    this.win = null;
    if (this.overlay) { this.overlay.remove(); this.overlay = null; document.documentElement.classList.remove('ck-open'); this.onClose?.(); }
    this.root = null;
  }

  update() {
    if (!this.isOpen || !this.root) return;
    if (this.win) this.win.document.documentElement.className = document.documentElement.className;
    const html = this.render();
    if (this.root.__h !== html) { this.root.innerHTML = html; this.root.__h = html; this.bind(this.root); }
  }
}
