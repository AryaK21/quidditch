import { listenToPath, readPath, writeToPath } from '../firebase.js';
import { AppState, getSavedTeam, setView, showToast } from '../state.js';
import { simulateBotVsBotMatch } from './pitch.js';

export function initBracketView() {
  const bracketTreeEl = document.getElementById('bracket-tree');
  const championContainer = document.getElementById('champion-banner');

  // Easter Egg Dove click handler
  setupEasterEggDove();

  // Listen to bracket updates in real-time
  listenToPath('bracket', (bracketData) => {
    AppState.bracket = bracketData;
    renderBracket(bracketData, bracketTreeEl, championContainer);
  });

  // Listen to matches state for live score updates
  listenToPath('matches', (matchesData) => {
    AppState.matches = matchesData || {};
    if (AppState.bracket) {
      renderBracket(AppState.bracket, bracketTreeEl, championContainer);
    }
  });
}

function renderBracket(bracketData, container, championContainer) {
  if (!container) return;

  if (!bracketData || !bracketData.rounds || bracketData.rounds.length === 0) {
    container.innerHTML = `
      <div style="text-align: center; color: var(--text-muted); padding: 3rem;">
        <p>No tournament bracket generated yet.</p>
        <p style="font-size: 0.85rem; margin-top: 0.5rem;">Waiting for tournament admin to initialize knockout rounds.</p>
      </div>
    `;
    return;
  }

  // Scan & auto-simulate active Bot vs Bot matches
  bracketData.rounds.forEach((roundMatches) => {
    roundMatches.forEach((match) => {
      const liveMatch = (AppState.matches && AppState.matches[match.matchId]) || match;
      if (liveMatch && liveMatch.status === 'in_progress' && liveMatch.teamA?.isBot && liveMatch.teamB?.isBot) {
        simulateBotVsBotMatch({ ...liveMatch, id: match.matchId });
      }
    });
  });

  const myTeam = getSavedTeam();
  const currentTurnTeamId = myTeam ? myTeam.id : null;

  let html = '';
  const totalRounds = bracketData.rounds.length;

  bracketData.rounds.forEach((roundMatches, roundIdx) => {
    const roundNumber = roundIdx + 1;
    const roundName = getRoundName(roundNumber, totalRounds);

    html += `<div class="bracket-round">`;
    html += `<div class="round-title">${roundName}</div>`;

    roundMatches.forEach((match) => {
      const liveMatch = (AppState.matches && AppState.matches[match.matchId]) || match;
      const isMyMatch = currentTurnTeamId && (liveMatch.teamA.id === currentTurnTeamId || liveMatch.teamB.id === currentTurnTeamId);
      const isBye = liveMatch.teamB && liveMatch.teamB.id === 'BYE';
      const isActive = liveMatch.status === 'in_progress';
      const isCompleted = liveMatch.status === 'completed';

      let matchBoxClass = 'match-box';
      if (isActive) matchBoxClass += ' active-match';
      if (isCompleted) matchBoxClass += ' completed-match';

      const teamAWinner = liveMatch.winnerId && liveMatch.winnerId === liveMatch.teamA.id;
      const teamBWinner = liveMatch.winnerId && liveMatch.winnerId === liveMatch.teamB.id;

      html += `
        <div class="${matchBoxClass}" id="match-card-${match.matchId}">
          <div class="match-team ${teamAWinner ? 'winner' : (isCompleted && !teamAWinner ? 'loser' : '')}">
            <span class="match-team-name">${escapeHtml(liveMatch.teamA.name)}</span>
            <span class="match-team-score">${liveMatch.teamA.score !== undefined ? liveMatch.teamA.score : 0}</span>
          </div>
          <div class="match-team ${teamBWinner ? 'winner' : (isCompleted && !teamBWinner ? 'loser' : '')}">
            <span class="match-team-name">${isBye ? '<i>BYE (Auto-Advance)</i>' : escapeHtml(liveMatch.teamB.name)}</span>
            <span class="match-team-score">${isBye ? '-' : (liveMatch.teamB.score !== undefined ? liveMatch.teamB.score : 0)}</span>
          </div>
      `;

      if (isActive && !isBye) {
        if (isMyMatch) {
          html += `
            <button class="btn-primary match-btn-play" onclick="window.enterMatch('${match.matchId}')">
              Play Match
            </button>
          `;
        } else {
          html += `
            <button class="btn-secondary match-btn-play" onclick="window.enterMatch('${match.matchId}')">
              Spectate Match
            </button>
          `;
        }
      } else if (isBye && !isCompleted) {
        html += `<div style="font-size: 0.7rem; color: var(--gold-light); text-align: center; margin-top: 0.3rem;">Advances automatically</div>`;
      }

      html += `</div>`; // end match-box
    });

    html += `</div>`; // end bracket-round
  });

  container.innerHTML = html;

  // Render Champion Trophy if tournament is finished
  if (bracketData.champion && championContainer) {
    championContainer.style.display = 'block';
    championContainer.innerHTML = `
      <div style="text-align: center; background: linear-gradient(135deg, rgba(245, 158, 11, 0.2), rgba(217, 119, 6, 0.3)); border: 2px solid var(--gold-primary); border-radius: 1.25rem; padding: 1.5rem; margin-bottom: 2rem; box-shadow: 0 0 30px rgba(245, 158, 11, 0.5);">
        <div style="display: flex; justify-content: center; margin-bottom: 0.5rem;">
          <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="var(--gold-primary)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/>
            <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/>
            <path d="M4 22h16"/>
            <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/>
            <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/>
            <path d="M18 2H6v7a6 6 0 0 0 12 0V2z"/>
          </svg>
        </div>
        <h2 style="font-family: var(--font-title); font-size: 2rem; color: var(--gold-light); margin: 0.5rem 0;">
          ${escapeHtml(bracketData.champion.name)}
        </h2>
        <p style="font-weight: 700; color: var(--gold-primary); letter-spacing: 0.1em; text-transform: uppercase;">
          Quidditch Tournament Champion!
        </p>
      </div>
    `;
  } else if (championContainer) {
    championContainer.style.display = 'none';
  }
}

// Global window action helper to switch to match view
window.enterMatch = function(matchId) {
  AppState.activeMatchId = matchId;
  setView('pitch');
};

function getRoundName(roundNum, totalRounds) {
  if (roundNum === totalRounds) return "Championship Finals";
  if (roundNum === totalRounds - 1) return "Semifinals";
  if (roundNum === totalRounds - 2) return "Quarterfinals";
  return `Round ${roundNum}`;
}

// Easter Egg Interactive White Dove Setup
function setupEasterEggDove() {
  const dove = document.getElementById('easter-egg-dove');
  if (!dove) return;

  dove.addEventListener('click', () => {
    if (dove.classList.contains('flying')) return;

    dove.classList.add('flying');
    showToast("A magical messenger bird soars into the night sky!");

    // Audio SFX indicator using Web Audio API synthesized magical chime!
    playMagicalChimeSound();

    setTimeout(() => {
      dove.classList.remove('flying');
    }, 3800);
  });
}

// Synthesize magical chime sound using AudioContext
function playMagicalChimeSound() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();

    const notes = [523.25, 659.25, 783.99, 1046.50, 1318.51]; // C5, E5, G5, C6, E6
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;

      const startTime = ctx.currentTime + idx * 0.12;
      gain.gain.setValueAtTime(0, startTime);
      gain.gain.linearRampToValueAtTime(0.3, startTime + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.8);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(startTime);
      osc.stop(startTime + 0.85);
    });
  } catch (e) {
    // Ignore audio autoplay restrictions
  }
}

function escapeHtml(str) {
  return str.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
