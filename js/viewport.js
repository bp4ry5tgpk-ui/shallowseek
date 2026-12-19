/* ============================================================
   viewport.js — iOS standalone PWA viewport helpers
   iOS home-screen apps report 100dvh / visualViewport.height about one
   status-bar shorter than the real screen on cold start, which leaves a
   blank strip at the bottom. 100vh (100lvh) is the full screen there.
   ============================================================ */

export function isIOSDevice(nav = typeof navigator !== 'undefined' ? navigator : null) {
  if (!nav) return false;
  const ua = nav.userAgent || '';
  return /iPad|iPhone|iPod/.test(ua) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
}

export function isStandaloneIOS(nav = typeof navigator !== 'undefined' ? navigator : null) {
  if (!isIOSDevice(nav)) return false;
  if (nav.standalone === true) return true;
  try {
    const mq = window.matchMedia('(display-mode: standalone)');
    return !!(mq && mq.matches);
  } catch {
    return false;
  }
}

/** Height the app shell should use, or '' to fall back to the CSS 100dvh. */
export function resolveAppHeight({ standaloneIOS = false, keyboardOpen = false, vvHeight = 0 } = {}) {
  if (keyboardOpen) return `${Math.round(vvHeight)}px`;
  return standaloneIOS ? '100vh' : '';
}

/** On iOS the soft keyboard is open when the visual viewport is much shorter. */
export function keyboardLikelyOpen(vv, win = window) {
  return !!vv && Number.isFinite(vv.height) && (win.innerHeight - vv.height > 120);
}
