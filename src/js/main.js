import { initLandingView } from './views/landing.js';
import { initWaitingView } from './views/waiting.js';
import { initBracketView } from './views/bracket.js';
import { initPitchView } from './views/pitch.js';
import { initAdminView } from './views/admin.js';
import { AppState, getSavedTeam, setView } from './state.js';
import { readPath } from './firebase.js';

document.addEventListener('DOMContentLoaded', async () => {
  console.log("Quidditch Penalty Shootout initializing...");

  // Initialize sequential dual video playlist manager
  setupVideoPlaylist();

  // Initialize View Controllers
  initLandingView();
  initWaitingView();
  initBracketView();
  initPitchView();
  initAdminView();

  // Wire header admin button
  const adminBtn = document.getElementById('header-btn-admin');
  if (adminBtn) {
    adminBtn.addEventListener('click', () => {
      document.getElementById('header-snitch-logo')?.click();
    });
  }

  const refreshBracketBtn = document.getElementById('btn-refresh-bracket');
  if (refreshBracketBtn) {
    refreshBracketBtn.addEventListener('click', async () => {
      const bData = await readPath('bracket');
      if (bData) AppState.bracket = bData;
    });
  }

  // Initial Route Check: Always default to hero landing view unless tournament is live
  const tourneyData = await readPath('tournament');
  if (tourneyData && tourneyData.status === 'active') {
    setView('bracket');
  } else {
    setView('landing');
  }
});

// SEQUENTIAL DUAL-VIDEO PLAYLIST LOOP (hero-bg.mp4 -> hero-bg-2.mp4 -> loop)
function setupVideoPlaylist() {
  const v1 = document.getElementById('bg-hero-video-1');
  const v2 = document.getElementById('bg-hero-video-2');
  if (!v1 || !v2) return;

  v1.muted = true;
  v2.muted = true;

  // Pre-load video 2 background buffer
  v2.load();

  // Start video 1
  v1.play().catch(e => console.log("Video 1 autoplay initialized:", e));

  // When video 1 ends, transition smoothly to video 2
  v1.addEventListener('ended', () => {
    v2.currentTime = 0;
    v2.play().then(() => {
      v2.classList.add('active');
      v1.classList.remove('active');
    }).catch(e => console.log("Video 2 play error:", e));
  });

  // When video 2 ends, transition back to video 1
  v2.addEventListener('ended', () => {
    v1.currentTime = 0;
    v1.play().then(() => {
      v1.classList.add('active');
      v2.classList.remove('active');
    }).catch(e => console.log("Video 1 loop error:", e));
  });

  // Preload web fonts
  if ('fonts' in document) {
    document.fonts.ready.then(() => {
      console.log("Golden typography preloaded!");
    });
  }
}
