import { listenToPath } from '../firebase.js';
import { AppState, getSavedTeam, setView } from '../state.js';

export function initWaitingView() {
  const teamListContainer = document.getElementById('waiting-team-grid');
  const teamCountBadge = document.getElementById('waiting-team-count');

  // Listen for team registrations
  listenToPath('teams', (teamsData) => {
    AppState.teams = teamsData || {};
    const teams = Object.values(AppState.teams);

    if (teamCountBadge) {
      teamCountBadge.innerText = `${teams.length} ${teams.length === 1 ? 'Team' : 'Teams'} Registered`;
    }

    if (teamListContainer) {
      if (teams.length === 0) {
        teamListContainer.innerHTML = `<div style="grid-column: 1/-1; text-align: center; color: var(--text-muted); padding: 2rem;">No teams registered yet. Be the first!</div>`;
        return;
      }

      const myTeam = getSavedTeam();
      teamListContainer.innerHTML = teams.map((team, index) => {
        const isYou = myTeam && myTeam.id === team.id;
        const icon = getHouseIcon(index);
        return `
          <div class="team-card-badge ${isYou ? 'is-you' : ''}">
            <span class="team-card-icon">${icon}</span>
            <span class="team-card-name">${escapeHtml(team.name)}</span>
            ${isYou ? '<span class="you-tag">YOU</span>' : ''}
          </div>
        `;
      }).join('');
    }
  });

  // Listen for tournament status changes
  listenToPath('tournament', (tourneyData) => {
    AppState.tournament = tourneyData;
    if (tourneyData && tourneyData.status === 'active') {
      if (AppState.currentView === 'waiting' || AppState.currentView === 'landing') {
        setView('bracket');
      }
    }
  });
}

function getHouseIcon(index) {
  return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--gold-primary)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`;
}

function escapeHtml(str) {
  return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

