import { writeToPath, readPath, deletePath, saveCustomConfig, getStoredConfig } from '../firebase.js';
import { AppState, setView, showToast } from '../state.js';

export function initAdminView() {
  const modal = document.getElementById('admin-modal');
  const closeBtn = document.getElementById('admin-modal-close');
  const snitchLogo = document.getElementById('header-snitch-logo');

  // Trigger admin via snitch logo click or keyboard shortcut (Ctrl + Shift + A)
  if (snitchLogo) {
    snitchLogo.addEventListener('click', () => openAdminModal());
  }

  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      openAdminModal();
    }
  });

  if (closeBtn) {
    closeBtn.addEventListener('click', () => closeModal());
  }

  // Admin button event listeners
  const btnStart = document.getElementById('admin-btn-start-tournament');
  const btnAddBots4 = document.getElementById('admin-btn-add-bots-4');
  const btnAddBots8 = document.getElementById('admin-btn-add-bots-8');
  const btnReset = document.getElementById('admin-btn-reset');
  const btnSaveFirebase = document.getElementById('admin-btn-save-firebase');

  if (btnStart) btnStart.addEventListener('click', generateBracketAndStart);
  if (btnAddBots4) btnAddBots4.addEventListener('click', () => addBotTeams(4));
  if (btnAddBots8) btnAddBots8.addEventListener('click', () => addBotTeams(8));
  if (btnReset) btnReset.addEventListener('click', resetTournament);
  if (btnSaveFirebase) btnSaveFirebase.addEventListener('click', saveFirebaseSettings);

  // Pre-fill Firebase config inputs if stored
  loadFirebaseInputs();
}

function openAdminModal() {
  const modal = document.getElementById('admin-modal');
  if (!modal) return;

  const pass = prompt("Enter Secret Admin Password:", "");
  if (pass === 'quidditch2026' || pass === 'admin') {
    modal.classList.add('open');
    showToast("Admin Mode Unlocked!");
  } else if (pass !== null) {
    showToast("Invalid Password! Access Denied.");
  }
}

function closeModal() {
  const modal = document.getElementById('admin-modal');
  if (modal) modal.classList.remove('open');
}

async function addBotTeams(count) {
  const botNames = [
    "Gryffindor Lions",
    "Slytherin Serpents",
    "Ravenclaw Eagles",
    "Hufflepuff Badgers",
    "Chudley Cannons",
    "Holyhead Harpies",
    "Ballycastle Bats",
    "Appleby Arrows",
    "Tutshill Tornadoes",
    "Puddlemere United",
    "Wimbourne Wasps",
    "Pride of Portree",
    "Montrose Magpies",
    "Kenmare Kestrels",
    "Caerphilly Catapults",
    "Falmouth Falcons"
  ];

  for (let i = 0; i < count; i++) {
    const id = 'bot_' + (i + 1);
    const name = botNames[i % botNames.length];
    await writeToPath(`teams/${id}`, {
      id,
      name,
      registeredAt: Date.now() + i,
      status: 'waiting',
      isBot: true
    });
  }

  showToast(`Added ${count} Bot Teams to Tournament!`);
}

async function generateBracketAndStart() {
  const teamsData = await readPath('teams');
  if (!teamsData) {
    showToast("Need at least 2 teams to generate a bracket!");
    return;
  }

  const teamList = Object.values(teamsData);
  if (teamList.length < 2) {
    showToast("Need at least 2 registered teams to start!");
    return;
  }

  showToast("Generating Knockout Bracket...");

  // Shuffle teams randomly
  const shuffled = [...teamList].sort(() => Math.random() - 0.5);

  // If odd number, pad with BYE team
  if (shuffled.length % 2 !== 0) {
    shuffled.push({ id: 'BYE', name: 'BYE', status: 'bye' });
  }

  const rounds = [];
  let currentRoundTeams = shuffled;
  let roundNumber = 1;

  // Build round 1 matches
  const round1Matches = [];
  for (let i = 0; i < currentRoundTeams.length; i += 2) {
    const teamA = currentRoundTeams[i];
    const teamB = currentRoundTeams[i + 1];

    const matchId = `match_${roundNumber}_${Math.floor(i / 2) + 1}`;
    const isByeMatch = teamB.id === 'BYE';

    const matchObj = {
      matchId,
      round: roundNumber,
      teamA: { id: teamA.id, name: teamA.name, score: 0, isBot: !!teamA.isBot },
      teamB: { id: teamB.id, name: teamB.name, score: 0, isBot: !!teamB.isBot },
      status: isByeMatch ? 'completed' : 'in_progress',
      winnerId: isByeMatch ? teamA.id : null
    };

    round1Matches.push(matchObj);

    // Create live match record in DB if active
    if (!isByeMatch) {
      await writeToPath(`matches/${matchId}`, {
        id: matchId,
        teamA: { id: teamA.id, name: teamA.name, score: 0, isBot: !!teamA.isBot },
        teamB: { id: teamB.id, name: teamB.name, score: 0, isBot: !!teamB.isBot },
        attackerId: teamA.id,
        defenderId: teamB.id,
        status: 'in_progress',
        winnerId: null,
        turn: { attackerChoice: null, defenderChoice: null, sequence: 1, evaluatedSequence: 0 }
      });
    }
  }

  rounds.push(round1Matches);

  // Build empty slots for subsequent knockout rounds
  let prevRoundCount = round1Matches.length;
  while (prevRoundCount > 1) {
    roundNumber++;
    const nextRoundCount = Math.ceil(prevRoundCount / 2);
    const nextRoundMatches = [];

    for (let j = 0; j < nextRoundCount; j++) {
      const matchId = `match_${roundNumber}_${j + 1}`;
      nextRoundMatches.push({
        matchId,
        round: roundNumber,
        teamA: { id: 'TBD', name: 'TBD', score: 0 },
        teamB: { id: 'TBD', name: 'TBD', score: 0 },
        status: 'pending',
        winnerId: null
      });
    }

    rounds.push(nextRoundMatches);
    prevRoundCount = nextRoundCount;
  }

  // Advance BYE winners immediately to Round 2 if any
  round1Matches.forEach((m, idx) => {
    if (m.teamB.id === 'BYE' && rounds.length > 1) {
      const nextMatchIdx = Math.floor(idx / 2);
      const isTeamAInNext = (idx % 2 === 0);
      if (isTeamAInNext) {
        rounds[1][nextMatchIdx].teamA = m.teamA;
      } else {
        rounds[1][nextMatchIdx].teamB = m.teamA;
      }
    }
  });

  const bracketData = {
    rounds,
    champion: null,
    totalRounds: rounds.length,
    startedAt: Date.now()
  };

  await writeToPath('bracket', bracketData);
  await writeToPath('tournament', { status: 'active', startedAt: Date.now() });

  closeModal();
  setView('bracket');
  showToast("Tournament Started! Bracket is Live!");
}

async function resetTournament() {
  if (!confirm("Are you sure you want to reset the entire tournament? This will clear all teams and matches!")) return;

  await deletePath('teams');
  await deletePath('bracket');
  await deletePath('matches');
  await writeToPath('tournament', { status: 'registration' });

  closeModal();
  setView('landing');
  showToast("Tournament Reset Complete!");
}

function saveFirebaseSettings() {
  const apiKey = document.getElementById('fb-input-apikey')?.value.trim();
  const databaseURL = document.getElementById('fb-input-dburl')?.value.trim();
  const projectId = document.getElementById('fb-input-projectid')?.value.trim();

  if (!databaseURL) {
    showToast("Database URL is required for live Firebase!");
    return;
  }

  const config = {
    apiKey: apiKey || "AIzaSyDemoConfigKey",
    authDomain: `${projectId || 'quidditch'}.firebaseapp.com`,
    databaseURL,
    projectId: projectId || 'quidditch',
    storageBucket: `${projectId || 'quidditch'}.appspot.com`
  };

  saveCustomConfig(config);
  closeModal();
  showToast("Saved Firebase Credentials & Reconnected!");
}

function loadFirebaseInputs() {
  const cfg = getStoredConfig();
  if (!cfg) return;

  const apiKeyEl = document.getElementById('fb-input-apikey');
  const dbUrlEl = document.getElementById('fb-input-dburl');
  const projIdEl = document.getElementById('fb-input-projectid');

  if (apiKeyEl) apiKeyEl.value = cfg.apiKey || '';
  if (dbUrlEl) dbUrlEl.value = cfg.databaseURL || '';
  if (projIdEl) projIdEl.value = cfg.projectId || '';
}

