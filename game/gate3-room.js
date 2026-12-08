(() => {
  const stage = document.getElementById('node-stage');
  const screen = document.getElementById('screen-node');
  const validViews = ['hub', 'west', 'north', 'east', 'south'];
  let mount = null;
  let status = null;
  let ready = false;
  let failed = false;
  let enabled = false;
  let view = 'hub';
  let interactive = false;
  let rafId = null;

  function restoreMarkers() {
    stage.querySelectorAll('[data-gate3-anchor]').forEach(el => {
      const original = JSON.parse(el.dataset.gate3Original);
      el.style.cssText = original.style;
      el.classList.remove('gate3-marker');
      el.removeAttribute('data-positioned');
      el.removeAttribute('aria-hidden');
      el.tabIndex = interactive ? 0 : -1;
    });
  }

  function fail() {
    if (failed) return;
    failed = true;
    if (enabled) stage.dataset.gate3 = 'fallback';
    if (mount) mount.hidden = true;
    if (status) { status.textContent = '3D 场景暂不可用，已切回调查视图。'; status.hidden = !enabled; }
    restoreMarkers();
  }

  function sync() {
    if (!ready || failed || !window.Gate3Room3D) return;
    window.Gate3Room3D.setActive(enabled && screen.classList.contains('active') && !document.hidden);
  }

  function updateMarkers() {
    if (!enabled || failed) return;
    const R = window.Gate3Room3D;
    const pos = ready && R ? R.positions : {};
    const isSettled = !!(ready && R && R.settled);
    stage.querySelectorAll('[data-gate3-anchor]').forEach(el => {
      el.classList.add('gate3-marker');
      const point = pos[el.dataset.gate3Anchor];
      const visible = isSettled && point?.visible && Number.isFinite(point.x) && Number.isFinite(point.y);
      el.dataset.positioned = visible ? 'true' : 'false';
      el.setAttribute('aria-hidden', visible ? 'false' : 'true');
      el.tabIndex = visible && interactive ? 0 : -1;
      if (visible) {
        el.style.left = point.x + '%';
        el.style.top = point.y + '%';
      }
    });
  }

  function loop() {
    if (rafId) return;
    const step = () => {
      rafId = null;
      if (!enabled || failed) return;
      updateMarkers();
      rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
  }

  function ensureMount() {
    if (mount) return;
    status = document.createElement('div');
    status.className = 'gate3-status';
    status.setAttribute('role', 'status');
    status.textContent = '正在载入黑暗房…';
    mount = document.createElement('div');
    mount.id = 'gate3-model';
    stage.prepend(mount);
    stage.append(status);
    import('./gate3-room3d.js').then(() => {
      const ok = window.Gate3Room3D && window.Gate3Room3D.init(mount);
      if (!ok) { fail(); return; }
      ready = true;
      if (enabled) {
        stage.dataset.gate3 = 'ready';
        status.hidden = true;
        window.Gate3Room3D.setView(view, true);
        sync();
        loop();
      }
    }).catch(() => fail());
  }

  function setRoom(id, initialView = 'hub') {
    enabled = id === 'e_dark';
    if (!enabled) {
      delete stage.dataset.gate3;
      if (mount) mount.hidden = true;
      if (status) status.hidden = true;
      sync();
      return;
    }
    view = validViews.includes(initialView) ? initialView : 'hub';
    ensureMount();
    stage.dataset.gate3 = failed ? 'fallback' : ready ? 'ready' : 'loading';
    if (mount) mount.hidden = failed;
    if (status) status.hidden = ready && !failed;
    if (ready) {
      window.Gate3Room3D.setView(view, true);
      loop();
    }
    sync();
  }

  function setView(next) {
    if (!enabled || !validViews.includes(next)) return;
    view = next;
    if (ready) window.Gate3Room3D.setView(next);
  }

  function bind(el, anchor) {
    if (!enabled) return;
    el.dataset.gate3Anchor = anchor;
    el.dataset.gate3Original = JSON.stringify({ style: el.style.cssText });
    el.setAttribute('role', 'button');
    el.setAttribute('aria-label', el.textContent);
    el.addEventListener('keydown', event => {
      if (interactive && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
        el.click();
      }
    });
    if (failed) { el.tabIndex = interactive ? 0 : -1; return; }
    el.classList.add('gate3-marker');
    el.dataset.positioned = 'false';
    el.tabIndex = -1;
  }

  function setInteractive(on) {
    interactive = on;
    if (!enabled) return;
    stage.dataset.gate3Interactive = String(on);
    if (failed) restoreMarkers();
    else updateMarkers();
  }

  new MutationObserver(() => sync()).observe(screen, { attributes: true, attributeFilter: ['class'] });
  document.addEventListener('visibilitychange', () => sync());
  window.Gate3Room = { setRoom, setView, bind, setInteractive };
})();
