// 1ststep.ai homepage: menu, services dropdown, testimonial video, sticky CTA, tucked work.
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

// Mobile menu
(() => {
  const btn = document.querySelector('.menu-btn');
  const menu = document.getElementById('site-menu');
  if (!btn || !menu) return;
  const set = (open) => {
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    menu.classList.toggle('open', open);
    document.body.classList.toggle('menu-open', open);
  };
  btn.addEventListener('click', () => set(btn.getAttribute('aria-expanded') !== 'true'));
  menu.addEventListener('click', (event) => {
    if (event.target.closest('a')) set(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') set(false);
  });
})();

// Services dropdown: click/tap toggle with aria-expanded; hover handled in CSS.
(() => {
  const wrap = document.querySelector('.has-sub');
  const btn = wrap && wrap.querySelector('.sub-btn');
  if (!btn) return;
  const set = (open) => {
    wrap.classList.toggle('open', open);
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  };
  btn.addEventListener('click', () => set(!wrap.classList.contains('open')));
  document.addEventListener('click', (event) => {
    if (!wrap.contains(event.target)) set(false);
  });
  wrap.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { set(false); btn.focus(); }
  });
})();

// Client video testimonial: no autoplay; tap to play with sound.
(() => {
  const wrap = document.querySelector('.tm');
  if (!wrap) return;
  const video = wrap.querySelector('.tm-video');
  const play = wrap.querySelector('.tm-play');
  if (!video || !play) return;
  const start = () => { video.muted = false; video.play().catch(() => {}); };
  play.addEventListener('click', start);
  video.addEventListener('click', () => (video.paused ? start() : video.pause()));
  video.addEventListener('play', () => wrap.classList.add('is-playing'));
  video.addEventListener('pause', () => wrap.classList.remove('is-playing'));
  video.addEventListener('ended', () => { wrap.classList.remove('is-playing'); video.currentTime = 0; });
})();

// Sticky mobile CTA appears only after the inline hero button leaves the viewport,
// and hides again while the final booking band is on screen.
(() => {
  const bar = document.querySelector('.book-bar');
  const heroCta = document.getElementById('hero-cta');
  const band = document.getElementById('book');
  if (!bar || !heroCta || !band || !('IntersectionObserver' in window)) return;
  const state = { heroVisible: true, bandVisible: false };
  const sync = () => {
    const show = !state.heroVisible && !state.bandVisible;
    bar.classList.toggle('is-visible', show);
    document.body.classList.toggle('has-book-bar', show);
  };
  new IntersectionObserver(([entry]) => {
    state.heroVisible = entry.isIntersecting;
    sync();
  }).observe(heroCta);
  new IntersectionObserver(([entry]) => {
    state.bandVisible = entry.isIntersecting;
    sync();
  }).observe(band);
})();

// Muted Studio quote-builder demo: lazy-load and autoplay only when in view.
// Prefers-reduced-motion keeps the poster and does not load the video.
// Sound stays off until a user gesture unmutes (required on iOS Safari).
(() => {
  const video = document.querySelector('.studio-vid');
  const button = document.querySelector('.studio-sound');
  if (!video) return;
  if (reduced) {
    if (button) button.hidden = true;
    return;
  }
  const paintSound = (on) => {
    if (!button) return;
    button.setAttribute('aria-pressed', on ? 'true' : 'false');
    button.setAttribute('aria-label', on ? 'Mute' : 'Play sound');
  };
  const arm = () => {
    let added = false;
    video.querySelectorAll('source[data-src]').forEach((source) => {
      if (!source.getAttribute('src')) {
        source.src = source.dataset.src;
        added = true;
      }
    });
    if (added) video.load();
  };
  const playMuted = () => {
    arm();
    video.muted = true;
    video.play().catch(() => {});
  };
  const play = () => {
    if (!video.muted) {
      video.play().catch(() => {
        video.muted = true;
        video.setAttribute('muted', '');
        paintSound(false);
        video.play().catch(() => {});
      });
      return;
    }
    playMuted();
  };
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) {
        if (!video.paused) video.pause();
        return;
      }
      play();
    }, { rootMargin: '240px 0px' }).observe(video);
  } else {
    playMuted();
  }
  if (!button) return;
  button.addEventListener('click', () => {
    const armed = [...video.querySelectorAll('source')].some((source) => source.getAttribute('src'));
    if (armed && !video.muted) {
      video.muted = true;
      video.setAttribute('muted', '');
      paintSound(false);
      return;
    }
    arm();
    video.playsInline = true;
    video.volume = 1;
    video.muted = false;
    video.removeAttribute('muted');
    const restart = () => {
      try { video.currentTime = 0; } catch {}
    };
    if (video.readyState >= 1) restart();
    else video.addEventListener('loadedmetadata', restart, { once: true });
    video.play().catch(() => {});
    paintSound(true);
  });
})();
