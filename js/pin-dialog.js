// In-page PIN box. Replaces window.prompt(), which some embedded browsers (e.g. the Claude app pane) do not support.
export function askPin(message) {
  return new Promise((resolve) => {
    const back = document.createElement('div');
    back.className = 'modal-back';
    back.setAttribute('role', 'dialog');
    back.setAttribute('aria-modal', 'true');
    back.innerHTML = '<form class="modal" autocomplete="off"><h3>Nexus PIN</h3><p class="pin-msg"></p>' +
      '<input class="pin-in" type="password" inputmode="numeric" autocomplete="off" placeholder="PIN" style="width:100%;margin:12px 0;padding:12px;font-size:18px;letter-spacing:.2em;border-radius:8px;border:1px solid #3a4a63;background:#0a111c;color:#fafafa">' +
      '<div style="display:flex;gap:8px;justify-content:flex-end"><button type="button" class="pin-cancel" style="padding:10px 16px;border-radius:8px;border:1px solid #3a4a63;background:transparent;color:#fafafa;cursor:pointer">Cancel</button>' +
      '<button type="submit" style="padding:10px 18px;border-radius:8px;border:0;background:#2fd08a;color:#04110a;font-weight:700;cursor:pointer">Unlock</button></div></form>';
    back.querySelector('.pin-msg').textContent = message || 'Enter your Nexus PIN.';
    const done = (v) => { back.remove(); resolve(v); };
    back.querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); done(back.querySelector('.pin-in').value.trim() || null); });
    back.querySelector('.pin-cancel').addEventListener('click', () => done(null));
    back.addEventListener('keydown', (e) => { if (e.key === 'Escape') done(null); });
    document.body.appendChild(back);
    back.querySelector('.pin-in').focus();
  });
}
