export const AppState = {
  currentTeam: getSavedTeam(),
  currentView: 'landing',
  tournament: null,
  teams: {},
  bracket: null,
  activeMatchId: null,
  isAdmin: localStorage.getItem('quidditch_is_admin') === 'true',
  listeners: new Set()
};

export function getSavedTeam() {
  const raw = localStorage.getItem('quidditch_team');
  return raw ? JSON.parse(raw) : null;
}

export function setSavedTeam(team) {
  AppState.currentTeam = team;
  if (team) {
    localStorage.setItem('quidditch_team', JSON.stringify(team));
  } else {
    localStorage.removeItem('quidditch_team');
  }
  notifyStateChange();
}

export function setView(viewName) {
  AppState.currentView = viewName;
  document.querySelectorAll('.view-panel').forEach(panel => {
    panel.classList.remove('active');
  });
  const target = document.getElementById(`view-${viewName}`);
  if (target) {
    target.classList.add('active');
  }

  // Hide & pause hero background video during gameplay; resume on other views
  const bgWrapper = document.querySelector('.bg-video-wrapper');
  const v1 = document.getElementById('bg-hero-video-1');
  const v2 = document.getElementById('bg-hero-video-2');
  if (viewName === 'pitch') {
    if (bgWrapper) bgWrapper.classList.add('bg-video-hidden');
    if (v1) v1.pause();
    if (v2) v2.pause();
  } else {
    if (bgWrapper) bgWrapper.classList.remove('bg-video-hidden');
    // Resume whichever video was active
    const activeVid = v1 && v1.classList.contains('active') ? v1 : v2;
    if (activeVid) activeVid.play().catch(() => {});
  }

  notifyStateChange();
}

export function subscribeState(callback) {
  AppState.listeners.add(callback);
  return () => AppState.listeners.delete(callback);
}

function notifyStateChange() {
  AppState.listeners.forEach(cb => cb(AppState));
}

export function showToast(message, duration = 3000) {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.innerText = message;
  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(100%)';
    toast.style.transition = 'all 0.3s ease';
    setTimeout(() => toast.remove(), 300);
  }, duration);
}
