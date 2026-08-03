import { writeToPath, readPath, listenToPath, updatePath, deletePath } from '../firebase.js';
import { setSavedTeam, setView, showToast, getSavedTeam, AppState } from '../state.js';

let activeRoomListener = null;

export function initLandingView() {
  const teamInput = document.getElementById('input-team-name');
  const btnCreateRoom = document.getElementById('btn-create-quick-room');
  const btnOpenJoinModal = document.getElementById('btn-open-join-modal');
  const btnJoinTournament = document.getElementById('btn-join-tournament');

  // Quick Room Created Modal Elements
  const roomModal = document.getElementById('quick-room-modal');
  const roomCodeDisplay = document.getElementById('modal-room-code-display');
  const btnCopyCode = document.getElementById('btn-copy-room-code');
  const btnCopyLink = document.getElementById('btn-copy-room-link');
  const btnCancelRoom = document.getElementById('btn-cancel-quick-room');

  // Join Room Modal Elements
  const joinModal = document.getElementById('join-room-modal');
  const joinModalClose = document.getElementById('join-modal-close');
  const joinRoomCodeInput = document.getElementById('input-room-code-join');
  const btnConfirmJoin = document.getElementById('btn-confirm-join-room');

  // Auto-fill existing team name if saved
  const saved = getSavedTeam();
  if (saved && saved.name && teamInput) {
    teamInput.value = saved.name;
  }

  // Check URL parameters for ?room=Q-XXXX
  const urlParams = new URLSearchParams(window.location.search);
  const urlRoomCode = urlParams.get('room');
  if (urlRoomCode && joinRoomCodeInput) {
    joinRoomCodeInput.value = urlRoomCode.toUpperCase();
    if (joinModal) joinModal.classList.add('open');
  }

  // 1. CREATE QUICK MATCH ROOM
  if (btnCreateRoom) {
    btnCreateRoom.addEventListener('click', async () => {
      const team = ensureTeamName(teamInput);
      if (!team) return;

      btnCreateRoom.disabled = true;

      try {
        const roomCode = 'Q-' + Math.floor(1000 + Math.random() * 9000);
        const matchId = `quick_${roomCode}`;

        const roomData = {
          roomCode,
          matchId,
          status: 'waiting',
          createdAt: Date.now(),
          teamA: { id: team.id, name: team.name, score: 0 },
          teamB: null
        };

        await writeToPath(`rooms/${roomCode}`, roomData);

        if (roomCodeDisplay) roomCodeDisplay.innerText = roomCode;
        if (roomModal) roomModal.classList.add('open');

        AppState.activeMatchId = matchId;

        // Listen for player 2 joining
        if (activeRoomListener) activeRoomListener();
        activeRoomListener = listenToPath(`rooms/${roomCode}`, (room) => {
          if (room && room.status === 'in_progress' && room.teamB) {
            showToast(`${room.teamB.name} joined! Game starting...`);
            if (roomModal) roomModal.classList.remove('open');
            setView('pitch');
          }
        });

      } catch (err) {
        console.error("Create room failed:", err);
        showToast("Failed to create room. Try again!");
      } finally {
        btnCreateRoom.disabled = false;
      }
    });
  }

  // Copy Room Code Button
  if (btnCopyCode) {
    btnCopyCode.addEventListener('click', () => {
      const code = roomCodeDisplay ? roomCodeDisplay.innerText : '';
      if (code) {
        navigator.clipboard.writeText(code);
        showToast(`Copied Room Code: ${code}`);
      }
    });
  }

  // Copy Room Link Button
  if (btnCopyLink) {
    btnCopyLink.addEventListener('click', () => {
      const code = roomCodeDisplay ? roomCodeDisplay.innerText : '';
      if (code) {
        const link = `${window.location.origin}${window.location.pathname}?room=${code}`;
        navigator.clipboard.writeText(link);
        showToast(`Copied Shareable Room Link!`);
      }
    });
  }

  // Cancel Room Button
  if (btnCancelRoom) {
    btnCancelRoom.addEventListener('click', async () => {
      const code = roomCodeDisplay ? roomCodeDisplay.innerText : '';
      if (code) {
        await deletePath(`rooms/${code}`);
      }
      if (activeRoomListener) activeRoomListener();
      if (roomModal) roomModal.classList.remove('open');
      showToast("Room cancelled.");
    });
  }

  // Play vs AI Keeper Bot Button
  const btnStartBot = document.getElementById('btn-start-bot-match');
  if (btnStartBot) {
    btnStartBot.addEventListener('click', async () => {
      let code = roomCodeDisplay ? roomCodeDisplay.innerText.trim() : '';
      if (!code || code === 'Q-0000') {
        code = 'Q-' + Math.floor(1000 + Math.random() * 9000);
      }
      const matchId = `bot_${code}_${Date.now()}`;

      const myTeam = getSavedTeam() || { id: 'player_1', name: 'Gryffindor Lions' };
      const botTeam = { id: 'bot_keeper', name: 'Slytherin AI', score: 0, isBot: true };

      const initialMatch = {
        id: matchId,
        roomCode: code,
        teamA: { ...myTeam, score: 0 },
        teamB: botTeam,
        attackerId: myTeam.id,    // human starts as attacker
        defenderId: botTeam.id,   // bot starts as defender
        status: 'in_progress',
        winnerId: null,
        isBotMatch: true,
        turn: {
          attackerChoice: null,
          defenderChoice: null,
          sequence: 1,
          evaluatedSequence: 0
        }
      };

      // Persist bot match to DB so reload or pitch listener finds it
      await writeToPath(`matches/${matchId}`, initialMatch);

      AppState._pendingBotMatch = initialMatch;
      AppState.activeMatchId = matchId;
      if (roomModal) roomModal.classList.remove('open');

      showToast('🤖 Quick Match vs AI started!');
      setView('pitch');
    });
  }


  // 2. JOIN QUICK MATCH MODAL TRIGGERS
  if (btnOpenJoinModal && joinModal) {
    btnOpenJoinModal.addEventListener('click', () => {
      joinModal.classList.add('open');
      if (joinRoomCodeInput) joinRoomCodeInput.focus();
    });
  }

  if (joinModalClose && joinModal) {
    joinModalClose.addEventListener('click', () => {
      joinModal.classList.remove('open');
    });
  }

  // Confirm Join Room Action
  if (btnConfirmJoin) {
    btnConfirmJoin.addEventListener('click', async () => {
      const team = ensureTeamName(teamInput);
      if (!team) return;

      const rawCode = joinRoomCodeInput ? joinRoomCodeInput.value.trim().toUpperCase() : '';
      if (!rawCode) {
        showToast("Enter a valid Room Code!");
        if (joinRoomCodeInput) joinRoomCodeInput.focus();
        return;
      }

      // Format room code: e.g. "8492" -> "Q-8492"
      const code = (rawCode.length === 4 && !rawCode.startsWith('Q-')) ? `Q-${rawCode}` : rawCode;

      btnConfirmJoin.disabled = true;
      btnConfirmJoin.innerText = "Connecting...";

      try {
        // Try reading room with retries (handles BroadcastChannel / storage sync delay across tabs)
        let room = await readPath(`rooms/${code}`);
        if (!room && !code.startsWith('Q-')) {
          room = await readPath(`rooms/Q-${code}`);
        }
        if (!room) {
          await new Promise(r => setTimeout(r, 300));
          room = await readPath(`rooms/${code}`);
        }
        if (!room) {
          await new Promise(r => setTimeout(r, 500));
          room = await readPath(`rooms/${code}`);
        }

        if (!room) {
          showToast(`Room "${code}" not found! Make sure the code is correct.`);
          return;
        }

        if (room.status !== 'waiting') {
          showToast(`Room ${code} is already in progress or closed!`);
          return;
        }

        const teamBObj = { id: team.id, name: team.name, score: 0 };
        const matchId = room.matchId || `match_${code}_${Date.now()}`;

        const initialMatchState = {
          id: matchId,
          roomCode: code,
          teamA: room.teamA,
          teamB: teamBObj,
          attackerId: room.teamA.id,   // host (TeamA) attacks first
          defenderId: teamBObj.id,     // joiner (TeamB) defends first
          status: 'in_progress',
          winnerId: null,
          isBotMatch: false,
          turn: {
            attackerChoice: null,
            defenderChoice: null,
            sequence: 1,
            evaluatedSequence: 0
          }
        };

        await writeToPath(`matches/${matchId}`, initialMatchState);
        await updatePath(`rooms/${code}`, { status: 'in_progress', teamB: teamBObj, matchId });

        AppState.activeMatchId = matchId;
        if (joinModal) joinModal.classList.remove('open');

        showToast(`🎮 Connected! Match vs ${room.teamA.name} starting!`);
        setView('pitch');

      } catch (err) {
        console.error("Join room failed:", err);
        showToast("Error joining room. Please try again!");
      } finally {
        btnConfirmJoin.disabled = false;
        btnConfirmJoin.innerText = "Join";
      }
    });
  }


  // 3. TOURNAMENT LOBBY JOIN
  if (btnJoinTournament) {
    btnJoinTournament.addEventListener('click', async () => {
      const team = ensureTeamName(teamInput);
      if (!team) return;

      btnJoinTournament.disabled = true;

      try {
        await writeToPath(`teams/${team.id}`, {
          id: team.id,
          name: team.name,
          registeredAt: Date.now(),
          status: 'waiting'
        });

        showToast(`Welcome to the tournament, ${team.name}!`);

        const tourney = await readPath('tournament');
        if (tourney && tourney.status === 'active') {
          setView('bracket');
        } else {
          setView('waiting');
        }
      } catch (err) {
        showToast("Failed to join tournament lobby.");
      } finally {
        btnJoinTournament.disabled = false;
      }
    });
  }
}

function ensureTeamName(inputEl) {
  let name = inputEl ? inputEl.value.trim() : '';
  if (!name) {
    name = "Gryffindor Lions";
    if (inputEl) inputEl.value = name;
  }

  const existingTeam = getSavedTeam();
  const teamId = existingTeam ? existingTeam.id : 'team_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4);

  const teamObj = { id: teamId, name: name };
  setSavedTeam(teamObj);
  return teamObj;
}

