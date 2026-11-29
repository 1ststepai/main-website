// Scroll-driven tour: pinned stage, scroll-linked zoom, callouts, b-roll cutaways.
// Lazy-loads media; prefers-reduced-motion keeps static posters and stacked sections.
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const clamp01 = (v) => Math.max(0, Math.min(1, v));

function armVideo(video) {
  let added = false;
  video.querySelectorAll('source[data-src]').forEach((source) => {
    if (!source.getAttribute('src')) {
      source.src = source.dataset.src;
      added = true;
    }
  });
  if (added) video.load();
}

// Muted loops (b-roll and reel) play only while in view.
function watchVideos(videos) {
  if (reduced || !videos.length) return;
  if (!('IntersectionObserver' in window)) return;
  const io = new IntersectionObserver((entries) => {
    entries.forEach(({ target, isIntersecting }) => {
      if (isIntersecting) {
        armVideo(target);
        if (target.muted) target.play().catch(() => {});
        else target.play().catch(() => {});
      } else {
        target.pause();
      }
    });
  }, { rootMargin: '200px 0px' });
  videos.forEach((v) => io.observe(v));
}

// Reel sound toggle: sound only after a tap (iOS requires a user gesture).
function setupReel() {
  const video = document.querySelector('.tour-reel');
  const button = document.querySelector('.tour-sound');
  const poster = document.querySelector('.tour-reel-poster');
  if (!video) return;
  if (reduced) {
    if (button) button.hidden = true;
    return;
  }
  // Encoded frame 0 is a blank navy field; hold the collage poster until ~1s.
  if (poster) {
    const holdUntil = 0.9;
    const syncPoster = () => {
      poster.classList.toggle('is-off', video.currentTime >= holdUntil);
    };
    ['timeupdate', 'seeked', 'play', 'playing'].forEach((eventName) => {
      video.addEventListener(eventName, syncPoster);
    });
    syncPoster();
  }
  watchVideos([video]);
  if (!button) return;
  const label = button.querySelector('.tour-sound-label');
  const paint = (on) => {
    button.setAttribute('aria-pressed', on ? 'true' : 'false');
    button.setAttribute('aria-label', on ? 'Mute' : 'Play with sound');
    if (label) label.textContent = on ? 'Mute' : 'Tap for sound';
  };
  button.addEventListener('click', () => {
    if (!video.muted) {
      video.muted = true;
      video.setAttribute('muted', '');
      paint(false);
      return;
    }
    armVideo(video);
    video.muted = false;
    video.removeAttribute('muted');
    video.volume = 1;
    const restart = () => { try { video.currentTime = 0; } catch {} };
    if (video.readyState >= 1) restart();
    else video.addEventListener('loadedmetadata', restart, { once: true });
    video.play().catch(() => {});
    paint(true);
  });
}

function setupChapters() {
  const chapters = [...document.querySelectorAll('.tour-ch')].map((el) => {
    const steps = [...el.querySelectorAll('.tour-step')].map((s) => ({
      el: s,
      img: s.dataset.img,
      cam: JSON.parse(s.dataset.cam || '[1,0.5,0.5]'),
      call: s.dataset.call ? JSON.parse(s.dataset.call) : null,
    }));
    const layers = {};
    el.querySelectorAll('.tour-layer').forEach((layer) => {
      layers[layer.dataset.img] = {
        el: layer,
        cam: layer.querySelector('.tour-cam'),
        call: layer.querySelector('.tour-call'),
      };
    });
    return { el, steps, layers, view: el.querySelector('.tour-view'), active: -1, visible: false };
  });
  if (!chapters.length) return;

  const sizeLayers = () => {
    chapters.forEach((ch) => {
      if (!ch.view) return;
      const r = ch.view.getBoundingClientRect();
      Object.values(ch.layers).forEach((l) => {
        const ar = parseFloat(getComputedStyle(l.el).getPropertyValue('--ar')) || 1.6;
        let w = r.width, h = w / ar;
        if (h > r.height) { h = r.height; w = h * ar; }
        l.cam.style.width = `${w}px`;
        l.cam.style.height = `${h}px`;
      });
    });
  };

  const applyCam = (layer, cam, call) => {
    const [s, x, y] = cam;
    const lim = (v, m) => Math.max(-m, Math.min(m, v));
    const tx = lim((0.5 - x) * s * 100, (s - 1) * 50);
    const ty = lim((0.5 - y) * s * 100, (s - 1) * 50);
    layer.cam.style.transform = `translate3d(${tx}%, ${ty}%, 0) scale(${s})`;
    if (call) {
      layer.call.style.left = `${call[0] * 100}%`;
      layer.call.style.top = `${call[1] * 100}%`;
      layer.call.style.width = `${call[2] * 100}%`;
      layer.call.style.height = `${call[3] * 100}%`;
      layer.call.style.borderWidth = `${3 / s}px`;
      layer.call.style.borderRadius = `${10 / s}px`;
      layer.call.classList.add('is-on');
    } else {
      layer.call.classList.remove('is-on');
    }
  };

  const update = () => {
    const vh = window.innerHeight;
    const probe = vh * 0.55;
    chapters.forEach((ch) => {
      const box = ch.el.getBoundingClientRect();
      if (box.bottom < -vh || box.top > vh * 2) return;
      // Which step is under the probe line, and how far into it.
      let idx = 0, frac = 0;
      for (let i = 0; i < ch.steps.length; i++) {
        const r = ch.steps[i].el.getBoundingClientRect();
        if (r.top <= probe) { idx = i; frac = clamp01((probe - r.top) / r.height); }
      }
      const cur = ch.steps[idx];
      const next = ch.steps[idx + 1];
      // Hold on the step, then glide toward the next one in the last 40%.
      const t = next ? ease(clamp01((frac - 0.6) / 0.4)) : 0;
      let cam = cur.cam;
      let img = cur.img;
      if (next && next.img === cur.img) {
        cam = [lerp(cur.cam[0], next.cam[0], t), lerp(cur.cam[1], next.cam[1], t), lerp(cur.cam[2], next.cam[2], t)];
      } else if (next && t > 0.5) {
        img = next.img;
        cam = next.cam;
      }
      Object.entries(ch.layers).forEach(([name, layer]) => layer.el.classList.toggle('is-on', name === img));
      const layer = ch.layers[img];
      const showCall = next && t > 0.15 ? null : (img === cur.img ? cur.call : next.call);
      if (layer) applyCam(layer, cam, showCall);
      if (idx !== ch.active) {
        ch.steps.forEach((s, i) => s.el.classList.toggle('is-active', i === idx));
        ch.active = idx;
      }
    });
    // B-roll: grow in as it crosses the viewport.
    document.querySelectorAll('.tour-broll').forEach((b) => {
      const r = b.getBoundingClientRect();
      if (r.bottom < 0 || r.top > vh) return;
      const p = clamp01(1 - Math.abs((r.top + r.height / 2) - vh / 2) / (vh * 0.75));
      b.style.setProperty('--b-s', (0.84 + 0.16 * ease(p)).toFixed(3));
      b.style.setProperty('--b-o', (0.35 + 0.65 * ease(p)).toFixed(3));
    });
  };

  let ticking = false;
  const onScroll = () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => { ticking = false; update(); });
  };
  sizeLayers();
  update();
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', () => { sizeLayers(); update(); }, { passive: true });
  // Images arrive lazily; resize once they load so callouts line up.
  document.querySelectorAll('.tour-cam img').forEach((img) => img.addEventListener('load', sizeLayers, { once: true }));
}

setupReel();
if (!reduced) {
  setupChapters();
  watchVideos([...document.querySelectorAll('.tour-loop, .show-loop')]);
}
