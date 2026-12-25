// Made by `npm run ui` in esote-site (folder ui/). Change it there, not here.
const HTML = "<div class=\"scene sc-saver\" aria-hidden=\"true\"><div class=\"stage3\"><div class=\"rig3\"><i class=\"b3 orange reach o0\"><i></i><i></i><i></i><i></i></i><i class=\"b3 blue spin o1\"><i></i><i></i><i></i><i></i></i><i class=\"p3 white pop o2\"><i></i><i></i><i></i><i></i><b><s class=\"pic\"><svg viewBox=\"0 0 24 24\" fill=\"currentColor\"><circle cx=\"16.5\" cy=\"7.5\" r=\"2.6\"></circle><path d=\"M2 21l7-11 5 7.4 2.6-3.4L22 21z\"></path></svg></s></b></i><i class=\"p3 white pop o3\"><i></i><i></i><i></i><i></i><b><s class=\"word\">PNG</s></b></i><i class=\"p3 orange pop o4\"><i></i><i></i><i></i><i></i><b><s class=\"word\">JPG</s></b></i><i class=\"p3 pale pop o5\"><i></i><i></i><i></i><i></i><b><s class=\"word\">WebP</s></b></i></div></div></div>";
for (const host of document.querySelectorAll('.scene-host:empty')) host.innerHTML = HTML;
startScenes();

// Turns the 3D scenes a little towards the pointer, or with scrolling on a touch screen.
// Does nothing for people who ask their device for less motion.
let started = false;
function startScenes() {
  if (started || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  started = true;
  let queued = false;
  /** @type {{ x: number, y: number } | null} */
  let at = null;
  const turn = () => {
    queued = false;
    for (const rig of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('.rig3'))) {
      const box = rig.getBoundingClientRect();
      if (!box.width || box.bottom < 0 || box.top > innerHeight) continue;
      const x = at ? at.x - (box.left + box.width / 2) : 0;
      const y = (at ? at.y : innerHeight / 2) - (box.top + box.height / 2);
      /** @param {number} v @param {number} size */
      const part = (v, size) => Math.max(-1, Math.min(1, v / size));
      rig.style.setProperty('--tilt-y', (part(x, innerWidth / 2) * 16).toFixed(2));
      rig.style.setProperty('--tilt-x', (part(y, innerHeight / 2) * -9).toFixed(2));
    }
  };
  const ask = () => { if (!queued) { queued = true; requestAnimationFrame(turn); } };
  if (matchMedia('(hover: hover) and (pointer: fine)').matches) {
    addEventListener('pointermove', (e) => { at = { x: e.clientX, y: e.clientY }; ask(); }, { passive: true });
  } else {
    addEventListener('scroll', ask, { passive: true });
  }
}
