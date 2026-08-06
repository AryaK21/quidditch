import confetti from 'canvas-confetti';
import { AppState, getSavedTeam, setView, showToast } from '../state.js';
import { writeToPath, readPath, listenToPath, updatePath } from '../firebase.js';

// ─────────────────────────────────────────────────────────────────
//  CONSTANTS
// ─────────────────────────────────────────────────────────────────
const WIN_SCORE = 5;
const TURN_DURATION = 10;
const CIRCUMFERENCE = 113.1; // 2π × 18

// ─────────────────────────────────────────────────────────────────
//  STATE
// ─────────────────────────────────────────────────────────────────
let localMatch = null;     // live copy for bot & multiplayer rendering
let isBotMatch = false;

// Multiplayer DB subscription
let activeUnsub = null;
let lastProcessedSeq = 0;
let lastAnimatedSeq = 0;   // prevents double-animation on same turn
let isEvaluating = false;

// UI state
let isAnimating = false;
let confettiShownForMatch = false;  // prevents win-confetti firing twice
let timerInterval = null;
let timerSeconds = TURN_DURATION;
let lastTimerSeq = -1;
let roundHistory = [];
let roundNumber = 1;
let loadedMatchId = null;  // prevent re-loading same match

// ─────────────────────────────────────────────────────────────────
//  INIT
// ─────────────────────────────────────────────────────────────────
export function initPitchView() {
  document.getElementById('btn-back-to-bracket')?.addEventListener('click', leaveMatch);
  document.getElementById('header-btn-leave-match')?.addEventListener('click', leaveMatch);

  ['left', 'center', 'right'].forEach(hoop => {
    document.getElementById(`btn-select-${hoop}`)?.addEventListener('click', () => onHoopClick(hoop));
  });

  setInterval(() => {
    const leaveBtn = document.getElementById('header-btn-leave-match');
    if (leaveBtn) leaveBtn.style.display = AppState.currentView === 'pitch' ? 'inline-flex' : 'none';

    const matchId = AppState.activeMatchId;
    if (AppState.currentView === 'pitch' && matchId && matchId !== loadedMatchId) {
      loadedMatchId = matchId;
      loadMatch(matchId);
    }
  }, 300);
}

// ─────────────────────────────────────────────────────────────────
//  LOAD MATCH
// ─────────────────────────────────────────────────────────────────
async function loadMatch(matchId) {
  resetState();

  // For bot matches, we store the initial state in AppState directly
  // For multiplayer, we read from DB
  let data = AppState._pendingBotMatch || await readPath(`matches/${matchId}`);
  if (!data) {
    await new Promise(r => setTimeout(r, 350));
    data = await readPath(`matches/${matchId}`);
  }
  AppState._pendingBotMatch = null;

  if (!data) {
    showToast('Match not found. Try creating a new room.');
    return;
  }

  // Auto-simulate Bot vs Bot match if both teams are bots and match is in progress
  if (data.teamA?.isBot && data.teamB?.isBot && data.status === 'in_progress') {
    await simulateBotVsBotMatch(data);
    data = await readPath(`matches/${matchId}`) || data;
  }

  const hasBotTeam = !!(data.teamA?.isBot || data.teamB?.isBot);
  isBotMatch = hasBotTeam;

  if (isBotMatch) {
    localMatch = deepClone(data);
    renderUI(localMatch);
    // If bot is the initial attacker, schedule its first move
    scheduleBotMove(localMatch);
  } else {
    // ── MULTIPLAYER: subscribe to DB ──
    if (activeUnsub) activeUnsub();
    activeUnsub = listenToPath(`matches/${matchId}`, onDbMatchUpdate);
  }
}

// ─────────────────────────────────────────────────────────────────
//  MULTIPLAYER: DB LISTENER
// ─────────────────────────────────────────────────────────────────
function onDbMatchUpdate(data) {
  if (!data) return;
  localMatch = data;
  renderUI(data);

  const turn = data.turn || {};
  const seq = turn.sequence || 0;

  // Only animate once per turn sequence — guard against rapid multi-fire
  if (
    turn.attackerChoice &&
    turn.defenderChoice &&
    seq !== lastAnimatedSeq &&
    !isAnimating
  ) {
    lastAnimatedSeq = seq;
    lastProcessedSeq = seq;
    runAnimation(turn.attackerChoice, turn.defenderChoice, data, () => evaluateMultiplayer(data));
  }
}

async function evaluateMultiplayer(match) {
  if (isEvaluating) return;
  const turn = match.turn || {};
  const seq = turn.sequence || 1;
  if (turn.evaluatedSequence === seq) return;
  isEvaluating = true;

  try {
    await updatePath(`matches/${match.id}/turn`, { evaluatedSequence: seq });

    const isGoal = turn.attackerChoice !== turn.defenderChoice;
    const attackerIsA = match.attackerId === match.teamA.id;
    let scoreA = match.teamA?.score ?? 0;
    let scoreB = match.teamB?.score ?? 0;

    if (isGoal) {
      if (attackerIsA) scoreA++;
      else scoreB++;
    }

    let status = 'in_progress', winnerId = null;
    if (scoreA >= WIN_SCORE) { status = 'completed'; winnerId = match.teamA.id; }
    else if (scoreB >= WIN_SCORE) { status = 'completed'; winnerId = match.teamB.id; }

    await updatePath(`matches/${match.id}`, {
      'teamA/score': scoreA,
      'teamB/score': scoreB,
      status,
      winnerId
    });

    if (status !== 'completed') {
      // Swap attacker & defender
      const myTeam = getSavedTeam();
      const isMyTeamA = myTeam?.id === match.teamA.id;
      if (isMyTeamA || match.teamA.isBot) {
        const nextAttackerId = match.defenderId;
        const nextDefenderId = match.attackerId;
        await updatePath(`matches/${match.id}`, {
          attackerId: nextAttackerId,
          defenderId: nextDefenderId
        });
        await updatePath(`matches/${match.id}/turn`, {
          attackerChoice: null,
          defenderChoice: null,
          sequence: seq + 1
        });
        roundNumber++;
      }
    } else if (winnerId) {
      await advanceWinnerInBracket(match.id, winnerId);
    }
  } catch (e) {
    console.error('Multiplayer evaluate error:', e);
  } finally {
    isEvaluating = false;
  }
}

// ─────────────────────────────────────────────────────────────────
//  HOOP CLICK HANDLER
// ─────────────────────────────────────────────────────────────────
function onHoopClick(hoop) {
  if (isAnimating) return;
  playSwooshSound();
  flashHoop(hoop, 'selected');
  if (isBotMatch) {
    handleBotHoopClick(hoop);
  } else {
    handleMultiplayerHoopClick(hoop);
  }
}

// ─────────────────────────────────────────────────────────────────
//  BOT MATCH: PLAYER PICKS A HOOP
// ─────────────────────────────────────────────────────────────────
function handleBotHoopClick(hoop) {
  const match = localMatch;
  if (!match || match.status !== 'in_progress') return;

  const myTeam = getSavedTeam();
  if (!myTeam) return;

  const amIAttacker = myTeam.id === match.attackerId;
  const amIDefender = myTeam.id === match.defenderId;
  if (!amIAttacker && !amIDefender) return;

  const turn = match.turn || {};
  if (amIAttacker && turn.attackerChoice) return; // already picked
  if (amIDefender && turn.defenderChoice) return;

  stopTimer();
  lockButtons(hoop);

  if (amIAttacker) {
    match.turn.attackerChoice = hoop;
    renderUI(match);
    setInstruction(`⚡ Shot at <b>${hoop.toUpperCase()}</b> locked! Keeper responding...`);

    // Bot (defender) responds quickly for high reactivity
    const delay = 150;
    setTimeout(() => {
      if (!localMatch || localMatch.status !== 'in_progress') return;
      localMatch.turn.defenderChoice = randomHoop();
      resolveLocalTurn(localMatch);
    }, delay);

  } else { // amIDefender
    match.turn.defenderChoice = hoop;
    renderUI(match);
    setInstruction(`🛡 Blocking <b>${hoop.toUpperCase()}</b>! Waiting for attacker...`);

    // Check if bot attacker already chose
    if (match.turn.attackerChoice) {
      resolveLocalTurn(match);
    }
  }
}

// ─────────────────────────────────────────────────────────────────
//  BOT MATCH: SCHEDULE BOT MOVE (when bot is attacker)
// ─────────────────────────────────────────────────────────────────
function scheduleBotMove(match) {
  if (!match || match.status !== 'in_progress') return;

  const botTeam = match.teamA?.isBot ? match.teamA : match.teamB?.isBot ? match.teamB : null;
  if (!botTeam) return;

  // Only trigger if bot is the attacker
  if (match.attackerId !== botTeam.id) return;
  if (match.turn?.attackerChoice) return; // already picked

  const delay = 250;
  setTimeout(() => {
    if (!localMatch || localMatch.status !== 'in_progress') return;
    if (localMatch.attackerId !== botTeam.id) return; // role changed
    if (localMatch.turn?.attackerChoice) return; // already picked

    localMatch.turn.attackerChoice = randomHoop();
    renderUI(localMatch);

    if (localMatch.turn.defenderChoice) {
      resolveLocalTurn(localMatch);
    }
  }, delay);
}

// ─────────────────────────────────────────────────────────────────
//  BOT MATCH: RESOLVE A COMPLETE TURN
// ─────────────────────────────────────────────────────────────────
function resolveLocalTurn(match) {
  const { attackerChoice, defenderChoice } = match.turn;
  if (!attackerChoice || !defenderChoice) return;

  runAnimation(attackerChoice, defenderChoice, match, async () => {
    const isGoal = attackerChoice !== defenderChoice;
    const attackerIsA = match.attackerId === match.teamA.id;

    if (isGoal) {
      if (attackerIsA) match.teamA.score++;
      else match.teamB.score++;
    }

    // Check win
    if (match.teamA.score >= WIN_SCORE) {
      match.status = 'completed';
      match.winnerId = match.teamA.id;
    } else if (match.teamB.score >= WIN_SCORE) {
      match.status = 'completed';
      match.winnerId = match.teamB.id;
    }

    // Always write updated score / status to DB so re-read never resets score to 0
    if (match.id) {
      await writeToPath(`matches/${match.id}`, match);
    }

    if (match.status === 'completed') {
      localMatch = match;
      renderUI(match);
      // Fire win confetti only once per match
      if (!confettiShownForMatch) {
        confettiShownForMatch = true;
        confetti({ particleCount: 200, spread: 110, origin: { y: 0.4 } });
        const winnerName = match.winnerId === match.teamA.id ? match.teamA.name : match.teamB.name;
        showToast(`🏆 ${escHtml(winnerName)} WINS the match!`, 5000);
      }

      if (match.id && !match.id.startsWith('bot_')) {
        await advanceWinnerInBracket(match.id, match.winnerId);
      }
      return;
    }

    // ── SWAP ATTACKER ↔ DEFENDER ──
    const prevAttackerId = match.attackerId;
    const prevDefenderId = match.defenderId;
    match.attackerId = prevDefenderId; // old defender now attacks
    match.defenderId = prevAttackerId; // old attacker now defends

    const seq = (match.turn.sequence || 1) + 1;
    match.turn = { attackerChoice: null, defenderChoice: null, sequence: seq, evaluatedSequence: 0 };
    roundNumber++;

    if (match.id) {
      await writeToPath(`matches/${match.id}`, match);
    }

    localMatch = match;

    // Role-swap toast
    const myTeam = getSavedTeam();
    if (myTeam) {
      if (match.attackerId === myTeam.id) showToast('⚡ Your turn to ATTACK! Pick a hoop!', 2200);
      else showToast('🛡 Your turn to DEFEND! Pick a hoop to block!', 2200);
    }

    renderUI(match);
    // If bot is now the attacker, schedule its move
    scheduleBotMove(match);
  });
}

// ─────────────────────────────────────────────────────────────────
//  MULTIPLAYER: HOOP CLICK
// ─────────────────────────────────────────────────────────────────
async function handleMultiplayerHoopClick(hoop) {
  const match = localMatch;
  if (!match || isAnimating) return;
  const myTeam = getSavedTeam();
  if (!myTeam) return;

  const amIAttacker = myTeam.id === match.attackerId;
  const amIDefender = myTeam.id === match.defenderId;
  if (!amIAttacker && !amIDefender) return;

  const turn = match.turn || {};
  if (amIAttacker && turn.attackerChoice) return;
  if (amIDefender && turn.defenderChoice) return;

  stopTimer();
  lockButtons(hoop);

  const turnPath = `matches/${match.id}/turn`;
  if (amIAttacker) {
    await updatePath(turnPath, { attackerChoice: hoop });
  } else {
    await updatePath(turnPath, { defenderChoice: hoop });
  }
}

// ─────────────────────────────────────────────────────────────────
//  RENDER UI
// ─────────────────────────────────────────────────────────────────
function renderUI(match) {
  renderScoreboard(match);
  renderRolePanel(match);
}

function renderScoreboard(match) {
  const nameA  = document.getElementById('pitch-team-a-name');
  const nameB  = document.getElementById('pitch-team-b-name');
  const scoreA = document.getElementById('pitch-team-a-score');
  const scoreB = document.getElementById('pitch-team-b-score');
  const roleA  = document.getElementById('pitch-team-a-role');
  const roleB  = document.getElementById('pitch-team-b-role');
  const roundEl = document.getElementById('round-counter');

  if (nameA) nameA.innerText = match.teamA?.name ?? 'Team A';
  if (nameB) nameB.innerText = match.teamB?.name ?? 'Team B';

  const prevA = parseInt(scoreA?.innerText) || 0;
  const prevB = parseInt(scoreB?.innerText) || 0;
  const newA  = match.teamA?.score ?? 0;
  const newB  = match.teamB?.score ?? 0;

  if (scoreA) { scoreA.innerText = newA; if (newA > prevA) pulseEl(scoreA); }
  if (scoreB) { scoreB.innerText = newB; if (newB > prevB) pulseEl(scoreB); }

  const teamAIsAttacker = match.attackerId === match.teamA?.id;

  if (roleA) {
    roleA.innerText = teamAIsAttacker ? '⚡ Attacker' : '🛡 Defender';
    roleA.className = `score-role-badge ${teamAIsAttacker ? 'role-chaser' : 'role-keeper'}`;
  }
  if (roleB) {
    roleB.innerText = !teamAIsAttacker ? '⚡ Attacker' : '🛡 Defender';
    roleB.className = `score-role-badge ${!teamAIsAttacker ? 'role-chaser' : 'role-keeper'}`;
  }
  if (roundEl) roundEl.innerText = `Round ${match.turn?.sequence || roundNumber}`;
}

function renderRolePanel(match) {
  const panel = document.getElementById('role-action-panel');
  const myTeam = getSavedTeam();
  const myTeamId = myTeam?.id ?? null;

  const isParticipant = myTeamId &&
    (myTeamId === match.teamA?.id || myTeamId === match.teamB?.id);

  const amIAttacker = myTeamId === match.attackerId;
  const amIDefender = myTeamId === match.defenderId;

  // Panel theme
  if (panel) {
    panel.classList.remove('role-chaser-active', 'role-keeper-active');
    if (amIAttacker) panel.classList.add('role-chaser-active');
    else if (amIDefender) panel.classList.add('role-keeper-active');
  }

  // Spectator
  if (!isParticipant) {
    stopTimer();
    setInstruction(`<b>👁 Spectator</b> — Watching the match!`);
    disableButtons();
    setTimerDisplay(0, false);
    return;
  }

  // Match finished
  if (match.status === 'completed') {
    stopTimer();
    setTimerDisplay(0, false);
    const winnerName = match.winnerId === match.teamA.id ? match.teamA.name : match.teamB.name;
    const iWon = myTeamId === match.winnerId;
    setInstruction(iWon
      ? `<b>🏆 YOU WIN!</b> ${match.teamA.score} – ${match.teamB.score}`
      : `<b>MATCH OVER</b> — ${escHtml(winnerName)} wins ${match.teamA.score} – ${match.teamB.score}`
    );
    disableButtons();
    // Fire win confetti exactly once for multiplayer (bot match handles this in resolveLocalTurn)
    if (!isBotMatch && !confettiShownForMatch) {
      confettiShownForMatch = true;
      confetti({ particleCount: 200, spread: 110, origin: { y: 0.4 } });
      if (iWon) showToast(`🏆 YOU WIN! ${escHtml(winnerName)} WINS the match!`, 5000);
      else showToast(`Match over — ${escHtml(winnerName)} wins!`, 4000);
    }
    return;
  }

  // Animation in progress
  if (isAnimating) {
    stopTimer();
    setTimerDisplay(0, false);
    setInstruction(`<b>⚡ Action!</b> Quaffle in the air...`);
    disableButtons();
    return;
  }

  const turn = match.turn || {};

  // I've already picked, waiting for opponent
  const myChoice = amIAttacker ? turn.attackerChoice : (amIDefender ? turn.defenderChoice : null);
  if (myChoice) {
    stopTimer();
    setTimerDisplay(0, false);
    setInstruction(amIAttacker
      ? `🏐 Shot at <b>${myChoice.toUpperCase()}</b> locked! Waiting for keeper...`
      : `🛡 Blocking <b>${myChoice.toUpperCase()}</b>! Waiting for attacker...`
    );
    lockButtons(myChoice);
    return;
  }

  // Active turn — my move
  if (amIAttacker && !turn.attackerChoice) {
    enableButtons();
    setInstruction(`<b>🏐 ATTACK!</b> Pick a hoop to score!`);
    startTimer(turn.sequence || 1, match);
    return;
  }

  if (amIDefender && !turn.defenderChoice) {
    enableButtons();
    setInstruction(`<b>🛡 DEFEND!</b> Pick a hoop to block!`);
    startTimer(turn.sequence || 1, match);
    return;
  }

  // Waiting for opponent to pick
  stopTimer();
  setTimerDisplay(0, false);
  setInstruction(`Waiting for opponent to pick...`);
  disableButtons();
}

// ─────────────────────────────────────────────────────────────────
//  ANIMATION
// ─────────────────────────────────────────────────────────────────
function runAnimation(attackerChoice, defenderChoice, match, onDone) {
  isAnimating = true;
  stopTimer();

  const quaffle = document.getElementById('quaffle-ball');
  const keeper  = document.getElementById('keeper-sprite');
  const banner  = document.getElementById('result-banner');

  if (!quaffle || !keeper) { isAnimating = false; onDone?.(); return; }

  quaffle.className = 'quaffle-ball';
  keeper.className  = 'keeper-sprite';
  if (banner) banner.className = 'result-banner';
  void quaffle.offsetWidth;

  quaffle.classList.add(`shoot-${attackerChoice}`);
  keeper.classList.add(`dive-${defenderChoice}`);

  const isGoal = attackerChoice !== defenderChoice;
  // Snapshot sequence at animation start to guard against duplicate confetti
  const animSeqSnapshot = match.turn?.sequence || 0;

  setTimeout(() => {
    flashHoop(attackerChoice, isGoal ? 'goal' : 'save');

    if (banner) {
      if (isGoal) {
        const scoringTeamName = match.attackerId === match.teamA.id ? match.teamA.name : match.teamB.name;
        banner.innerHTML = `<div class="banner-text-goal">⚽ GOAL! ${escHtml(scoringTeamName).toUpperCase()}</div>`;
        banner.classList.add('show');
        playGoalSound();
        // Only fire confetti if this sequence hasn't already fired it
        if (animSeqSnapshot === (localMatch?.turn?.sequence || animSeqSnapshot)) {
          confetti({ particleCount: 80, spread: 80, origin: { y: 0.55 } });
        }
      } else {
        banner.innerHTML = `<div class="banner-text-save">🛡 SAVED!</div>`;
        banner.classList.add('show');
        playSaveSound();
      }
    }

    addHistoryChip(isGoal, attackerChoice, defenderChoice, match);

    setTimeout(() => {
      quaffle.className = 'quaffle-ball';
      keeper.className  = 'keeper-sprite';
      if (banner) banner.className = 'result-banner';
      isAnimating = false;
      onDone?.();
    }, 2500);
  }, 650);
}

// ─────────────────────────────────────────────────────────────────
//  ROUND HISTORY
// ─────────────────────────────────────────────────────────────────
function addHistoryChip(isGoal, attackerChoice, defenderChoice, match) {
  const list = document.getElementById('round-history-list');
  if (!list) return;
  list.querySelector('.round-history-empty')?.remove();

  const attackerName = match.attackerId === match.teamA.id ? match.teamA.name : match.teamB.name;
  const chip = document.createElement('span');
  chip.className = `round-history-chip ${isGoal ? 'chip-goal' : 'chip-save'}`;
  const rn = roundHistory.length + 1;
  chip.innerHTML = isGoal
    ? `✅ R${rn}: ${escHtml(attackerName)} GOAL (${attackerChoice})`
    : `🛡 R${rn}: SAVED (${defenderChoice} vs ${attackerChoice})`;

  roundHistory.push({ isGoal, attackerChoice, defenderChoice });
  list.appendChild(chip);
  if (list.querySelectorAll('.round-history-chip').length > 8) {
    list.querySelector('.round-history-chip')?.remove();
  }
}

// ─────────────────────────────────────────────────────────────────
//  HOOP FLASH
// ─────────────────────────────────────────────────────────────────
function flashHoop(hoop, type) {
  const ids = { left: 'hoop-wrapper-left', center: 'hoop-wrapper-center', right: 'hoop-wrapper-right' };
  const el = document.getElementById(ids[hoop]);
  if (!el) return;
  el.classList.add(`${type}-flash`);
  setTimeout(() => el.classList.remove(`${type}-flash`), 1200);
}

// ─────────────────────────────────────────────────────────────────
//  COUNTDOWN TIMER
// ─────────────────────────────────────────────────────────────────
function startTimer(turnSeq, match) {
  if (lastTimerSeq === turnSeq && timerInterval) return;
  lastTimerSeq = turnSeq;
  stopTimer();
  timerSeconds = TURN_DURATION;
  setTimerDisplay(timerSeconds, false);

  timerInterval = setInterval(() => {
    timerSeconds--;
    setTimerDisplay(timerSeconds, timerSeconds <= 3);
    if (timerSeconds <= 0) {
      stopTimer();
      // Auto-pick
      const myTeam = getSavedTeam();
      const m = localMatch;
      if (!myTeam || !m || isAnimating || m.status !== 'in_progress') return;
      const amIAttacker = myTeam.id === m.attackerId;
      const amIDefender = myTeam.id === m.defenderId;
      const turn = m.turn || {};
      if (amIAttacker && !turn.attackerChoice) {
        showToast('⏱ Time up! Auto-shooting...', 2000);
        onHoopClick(randomHoop());
      } else if (amIDefender && !turn.defenderChoice) {
        showToast('⏱ Time up! Auto-blocking...', 2000);
        onHoopClick(randomHoop());
      }
    }
  }, 1000);
}

function stopTimer() {
  if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
}

function setTimerDisplay(secs, urgent) {
  const numEl  = document.getElementById('pitch-timer');
  const ringEl = document.getElementById('timer-ring-progress');
  if (numEl) {
    numEl.innerText = secs > 0 ? secs : '';
    numEl.classList.toggle('urgent', urgent);
  }
  if (ringEl) {
    const offset = CIRCUMFERENCE * (1 - Math.max(0, secs / TURN_DURATION));
    ringEl.style.strokeDashoffset = offset;
    ringEl.classList.toggle('urgent', urgent);
  }
}

// ─────────────────────────────────────────────────────────────────
//  BUTTON HELPERS
// ─────────────────────────────────────────────────────────────────
function enableButtons() {
  ['left', 'center', 'right'].forEach(h => {
    const btn = document.getElementById(`btn-select-${h}`);
    if (btn) { btn.disabled = false; btn.classList.remove('selected'); }
  });
}

function disableButtons() {
  ['left', 'center', 'right'].forEach(h => {
    const btn = document.getElementById(`btn-select-${h}`);
    if (btn) { btn.disabled = true; btn.classList.remove('selected'); }
  });
}

function lockButtons(selectedHoop) {
  ['left', 'center', 'right'].forEach(h => {
    const btn = document.getElementById(`btn-select-${h}`);
    if (btn) {
      btn.disabled = true;
      btn.classList.toggle('selected', h === selectedHoop);
    }
  });
}

function setInstruction(html) {
  const el = document.getElementById('pitch-turn-instruction');
  if (el) el.innerHTML = html;
}

function pulseEl(el) {
  el.classList.remove('pulse');
  void el.offsetWidth;
  el.classList.add('pulse');
  setTimeout(() => el.classList.remove('pulse'), 400);
}

// ─────────────────────────────────────────────────────────────────
//  BRACKET ADVANCEMENT (Tournament)
// ─────────────────────────────────────────────────────────────────
export async function advanceWinnerInBracket(matchId, winnerId) {
  try {
    const bracket = await readPath('bracket');
    if (!bracket?.rounds) return;

    let rIdx = -1, mIdx = -1;
    bracket.rounds.forEach((round, ri) => {
      round.forEach((m, mi) => { if (m.matchId === matchId) { rIdx = ri; mIdx = mi; } });
    });
    if (rIdx === -1) return;

    bracket.rounds[rIdx][mIdx].status = 'completed';
    bracket.rounds[rIdx][mIdx].winnerId = winnerId;
    const winner = bracket.rounds[rIdx][mIdx].teamA.id === winnerId
      ? bracket.rounds[rIdx][mIdx].teamA
      : bracket.rounds[rIdx][mIdx].teamB;

    const nextRound = rIdx + 1;
    if (nextRound < bracket.rounds.length) {
      const nm = Math.floor(mIdx / 2);
      const isA = mIdx % 2 === 0;
      const next = bracket.rounds[nextRound][nm];
      if (isA) next.teamA = winner; else next.teamB = winner;

      const isValidTeam = (t) => t && t.id && t.id !== 'TBD' && t.id !== 'BYE';
      if (isValidTeam(next.teamA) && isValidTeam(next.teamB)) {
        next.status = 'in_progress';
        await writeToPath(`matches/${next.matchId}`, {
          id: next.matchId,
          teamA: { ...next.teamA, score: 0, isBot: !!next.teamA.isBot },
          teamB: { ...next.teamB, score: 0, isBot: !!next.teamB.isBot },
          attackerId: next.teamA.id,
          defenderId: next.teamB.id,
          status: 'in_progress',
          winnerId: null,
          turn: { attackerChoice: null, defenderChoice: null, sequence: 1, evaluatedSequence: 0 }
        });

        // If newly unlocked match is Bot vs Bot, auto simulate!
        if (next.teamA.isBot && next.teamB.isBot) {
          await simulateBotVsBotMatch({
            id: next.matchId,
            teamA: next.teamA,
            teamB: next.teamB,
            status: 'in_progress'
          });
        }
      }
    } else {
      bracket.champion = winner;
      await updatePath('tournament', { status: 'completed', winnerId });
    }
    await writeToPath('bracket', bracket);
  } catch (e) {
    console.error('Bracket advance error:', e);
  }
}

export async function simulateBotVsBotMatch(match) {
  if (!match || match.status !== 'in_progress') return;
  if (!match.teamA?.isBot || !match.teamB?.isBot) return;

  const scoreA = Math.random() > 0.5 ? WIN_SCORE : Math.floor(Math.random() * 4);
  const scoreB = scoreA === WIN_SCORE ? Math.floor(Math.random() * 4) : WIN_SCORE;
  const winnerId = scoreA > scoreB ? match.teamA.id : match.teamB.id;

  const updatedMatch = {
    id: match.id,
    teamA: { ...match.teamA, score: scoreA },
    teamB: { ...match.teamB, score: scoreB },
    attackerId: match.teamA.id,
    defenderId: match.teamB.id,
    status: 'completed',
    winnerId,
    turn: { attackerChoice: null, defenderChoice: null, sequence: 1, evaluatedSequence: 1 }
  };

  if (match.id) {
    await writeToPath(`matches/${match.id}`, updatedMatch);
    await advanceWinnerInBracket(match.id, winnerId);
  }
}

// ─────────────────────────────────────────────────────────────────
//  NAVIGATION
// ─────────────────────────────────────────────────────────────────
function leaveMatch() {
  stopTimer();
  resetState();
  if (AppState.bracket) setView('bracket');
  else setView('landing');
}

function resetState() {
  localMatch = null;
  loadedMatchId = null;
  isBotMatch = false;
  isAnimating = false;
  isEvaluating = false;
  lastProcessedSeq = 0;
  lastAnimatedSeq = 0;
  confettiShownForMatch = false;
  lastTimerSeq = -1;
  roundNumber = 1;
  roundHistory = [];
  if (activeUnsub) { activeUnsub(); activeUnsub = null; }
  stopTimer();
  // Clear history UI
  const list = document.getElementById('round-history-list');
  if (list) list.innerHTML = '<span class="round-history-empty">No rounds played yet.</span>';
  setTimerDisplay(0, false);
}

// ─────────────────────────────────────────────────────────────────
//  AUDIO
// ─────────────────────────────────────────────────────────────────
function playGoalSound() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(320, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.35);
    gain.gain.setValueAtTime(0.4, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.5);
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start(); osc.stop(ctx.currentTime + 0.55);
  } catch (_) {}
}

function playSwooshSound() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(600, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(180, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(0.3, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.14);
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start(); osc.stop(ctx.currentTime + 0.16);
  } catch (_) {}
}

function playSaveSound() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(220, ctx.currentTime);
    osc.frequency.linearRampToValueAtTime(110, ctx.currentTime + 0.3);
    gain.gain.setValueAtTime(0.35, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.35);
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start(); osc.stop(ctx.currentTime + 0.4);
  } catch (_) {}
}

// ─────────────────────────────────────────────────────────────────
//  UTILITIES
// ─────────────────────────────────────────────────────────────────
function randomHoop() { return ['left', 'center', 'right'][Math.floor(Math.random() * 3)]; }
function escHtml(s) { return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
function deepClone(obj) { return JSON.parse(JSON.stringify(obj)); }

