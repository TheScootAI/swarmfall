// A pretend game controller for the tests (smoke.js) and the pictures (shots.js): there is no real one in the sandbox.
// Passed to page.addInitScript, so it is in place before the game's script runs. It stands in for the browser's
// Gamepad API with one controller in the standard layout, which, as a real one does, is not there until a button is
// pressed (window.__pad.connect()). Its rumble motors record what they are asked to play (window.__pad.log()), and a
// touch phone's buzz (navigator.vibrate) is recorded in window.__vib.
// In the page: __pad.set(button, on), __pad.axis(i, v), __pad.connect(), __pad.disconnect(), __frames(n) (a promise
// that resolves after n drawn frames).
module.exports = `(() => {
  const btn = () => ({ pressed: false, touched: false, value: 0 });
  const log = [];
  const pad = { id: 'Test Controller (STANDARD GAMEPAD)', index: 0, connected: false, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, btn),
    vibrationActuator: { type: 'dual-rumble',
      playEffect(type, p) { log.push({ type, d: p.duration, w: p.weakMagnitude, s: p.strongMagnitude, t: performance.now() }); return Promise.resolve('complete'); },
      reset() { log.push({ type: 'reset', t: performance.now() }); return Promise.resolve('complete'); } } };
  let present = false;
  // window.__padMode: 'throw' (a page refused controllers, as one inside another page may be), 'ghost' (an idle device listed first, as some phones list a fingerprint sensor; the controller is then second)
  const ghost = { id: 'Not a controller', index: 0, connected: true, mapping: '', timestamp: 0, axes: [0, 0], buttons: Array.from({ length: 4 }, btn) };
  Object.defineProperty(Navigator.prototype, 'getGamepads', { configurable: true, writable: true, value: function () {
    if (window.__padMode === 'throw') throw new DOMException('Use of the Gamepad API is not allowed here', 'SecurityError');
    if (window.__padMode === 'ghost') { pad.index = 1; return [ghost, present ? pad : null, null, null]; }
    return [present ? pad : null, null, null, null]; } });
  const fire = name => { const e = new Event(name); Object.defineProperty(e, 'gamepad', { value: pad }); window.dispatchEvent(e); };
  window.__pad = { pad, log: () => log,
    connect() { present = true; pad.connected = true; fire('gamepadconnected'); },
    disconnect() { present = false; pad.connected = false; fire('gamepaddisconnected'); },
    set(i, on) { const b = pad.buttons[i]; b.pressed = b.touched = !!on; b.value = on ? 1 : 0; pad.timestamp++; },
    axis(i, v) { pad.axes[i] = v; pad.timestamp++; } };
  window.__vib = [];
  Object.defineProperty(Navigator.prototype, 'vibrate', { configurable: true, writable: true, value: function (ms) { window.__vib.push(ms); return true; } });
  window.__frames = n => new Promise(r => { let k = 0; const f = () => (++k >= n ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); });
})();`;
