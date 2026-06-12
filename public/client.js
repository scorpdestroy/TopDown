const socket = io({ autoConnect: false });

const menu = document.getElementById('menu');
const game = document.getElementById('game');
const joinForm = document.getElementById('joinForm');
const nicknameInput = document.getElementById('nickname');
const joinMessage = document.getElementById('joinMessage');
const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');

const hudName = document.getElementById('hudName');
const hudHp = document.getElementById('hudHp');
const hudKills = document.getElementById('hudKills');
const timer = document.getElementById('timer');
const scoreList = document.getElementById('scoreList');
const results = document.getElementById('results');
const winnerText = document.getElementById('winnerText');
const resultTable = document.getElementById('resultTable');
const restartText = document.getElementById('restartText');

const keys = new Set();
const mouse = { x: 600, y: 400, down: false };
const particles = [];

let state = null;
let playerId = null;
let sendInputTimer = null;

joinForm.addEventListener('submit', (event) => {
  event.preventDefault();
  joinMessage.textContent = '';

  if (!socket.connected) socket.connect();

  socket.emit('joinGame', nicknameInput.value, (response) => {
    if (!response?.ok) {
      joinMessage.textContent = response?.message || 'Could not join game';
      socket.disconnect();
      return;
    }

    playerId = response.playerId;
    state = response.state;
    menu.classList.add('hidden');
    game.classList.remove('hidden');
    startInputLoop();
  });
});

socket.on('gameState', (nextState) => {
  state = nextState;
  drawHUD();
});

socket.on('event', (event) => {
  if (!event) return;
  if (event.type === 'shoot') playTone(220, 0.035, 0.025);
  if (event.type === 'hit') {
    playTone(90, 0.05, 0.04);
    spawnHitParticles(event.x, event.y);
  }
});

socket.on('disconnect', () => {
  stopInputLoop();
});

window.addEventListener('keydown', (event) => {
  if (isTypingInField(event.target)) return;

  const key = event.key.toLowerCase();
  if (['w', 'a', 's', 'd'].includes(key)) {
    keys.add(key);
    event.preventDefault();
  }
});

window.addEventListener('keyup', (event) => {
  if (isTypingInField(event.target)) return;

  keys.delete(event.key.toLowerCase());
});

canvas.addEventListener('mousemove', (event) => {
  const point = eventToWorld(event);
  mouse.x = point.x;
  mouse.y = point.y;
});

canvas.addEventListener('mousedown', (event) => {
  if (event.button !== 0) return;
  mouse.down = true;
  const point = eventToWorld(event);
  mouse.x = point.x;
  mouse.y = point.y;
  socket.emit('shoot', { aimX: mouse.x, aimY: mouse.y });
});

window.addEventListener('mouseup', () => {
  mouse.down = false;
});

canvas.addEventListener('contextmenu', (event) => event.preventDefault());

function startInputLoop() {
  stopInputLoop();
  sendInput();
  sendInputTimer = setInterval(sendInput, 1000 / 30);
}

function stopInputLoop() {
  if (sendInputTimer) clearInterval(sendInputTimer);
  sendInputTimer = null;
}

function sendInput() {
  if (!socket.connected || !playerId) return;
  socket.emit('input', {
    up: keys.has('w'),
    down: keys.has('s'),
    left: keys.has('a'),
    right: keys.has('d'),
    aimX: mouse.x,
    aimY: mouse.y,
    shoot: mouse.down
  });
}

function render() {
  requestAnimationFrame(render);

  if (!state) return;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  drawBackground();
  drawWalls();
  drawBullets();
  drawParticles();
  drawPlayers();
}

function drawBackground() {
  ctx.fillStyle = '#101722';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.035)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= canvas.width; x += 50) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, canvas.height);
    ctx.stroke();
  }
  for (let y = 0; y <= canvas.height; y += 50) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(canvas.width, y);
    ctx.stroke();
  }
}

function drawWalls() {
  for (const wall of state.walls) {
    ctx.fillStyle = '#5d6675';
    ctx.fillRect(wall.x, wall.y, wall.w, wall.h);
    ctx.strokeStyle = '#778295';
    ctx.lineWidth = 2;
    ctx.strokeRect(wall.x + 1, wall.y + 1, wall.w - 2, wall.h - 2);
  }
}

function drawPlayers() {
  for (const player of state.players) {
    drawPlayer(player);
  }
}

function drawPlayer(player) {
  const isHit = state.selfTime < player.hitFlashUntil;
  const alpha = player.alive ? 1 : 0.35;

  ctx.save();
  ctx.globalAlpha = alpha;

  const aimAngle = Math.atan2(player.aimY - player.y, player.aimX - player.x);
  ctx.strokeStyle = player.alive ? '#f6fbff' : 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(player.x, player.y);
  ctx.lineTo(player.x + Math.cos(aimAngle) * 34, player.y + Math.sin(aimAngle) * 34);
  ctx.stroke();

  ctx.fillStyle = isHit ? '#ffffff' : player.color;
  ctx.beginPath();
  ctx.arc(player.x, player.y, player.radius, 0, Math.PI * 2);
  ctx.fill();

  ctx.lineWidth = 3;
  ctx.strokeStyle = player.id === playerId ? '#ffffff' : 'rgba(255,255,255,0.42)';
  ctx.stroke();
  ctx.restore();

  drawNameplate(player);
}

function drawNameplate(player) {
  const hpWidth = 48;
  const hpHeight = 6;
  const y = player.y - player.radius - 28;

  ctx.font = '700 13px Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillStyle = '#edf4ff';
  ctx.fillText(player.nickname, player.x, y - 4, 120);

  ctx.fillStyle = 'rgba(0,0,0,0.55)';
  ctx.fillRect(player.x - hpWidth / 2, y, hpWidth, hpHeight);
  ctx.fillStyle = player.hp > 50 ? '#55d66f' : player.hp > 25 ? '#ffd166' : '#ff6b6b';
  ctx.fillRect(player.x - hpWidth / 2, y, hpWidth * (player.hp / 100), hpHeight);
}

function drawBullets() {
  ctx.fillStyle = '#f9f5d0';
  for (const bullet of state.bullets) {
    ctx.beginPath();
    ctx.arc(bullet.x, bullet.y, bullet.radius, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawParticles() {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.x += p.vx;
    p.y += p.vy;
    p.life -= 1;

    if (p.life <= 0) {
      particles.splice(i, 1);
      continue;
    }

    ctx.globalAlpha = p.life / p.maxLife;
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
}

function drawHUD() {
  if (!state) return;
  const me = state.players.find((player) => player.id === playerId);

  if (me) {
    hudName.textContent = me.nickname;
    hudHp.textContent = Math.round(me.hp);
    hudKills.textContent = me.kills;
  }

  timer.textContent = formatTime(getRoundSecondsLeft());
  scoreList.innerHTML = sortedPlayers()
    .map((player) => `<div class="score-row"><span class="name">${escapeHtml(player.nickname)}</span><span class="stats">${player.kills}/${player.deaths}</span></div>`)
    .join('');

  if (state.round.status === 'ended') {
    results.classList.remove('hidden');
    winnerText.textContent = state.round.winner ? `${state.round.winner.nickname} wins` : 'Round Over';
    resultTable.innerHTML = sortedPlayers()
      .map((player) => `<div class="result-row"><span class="name">${escapeHtml(player.nickname)}</span><span class="stats">${player.kills} kills, ${player.deaths} deaths</span></div>`)
      .join('');
    const next = Math.max(0, Math.ceil((state.round.nextRoundAt - Date.now()) / 1000));
    restartText.textContent = `Next round in ${next}s`;
  } else {
    results.classList.add('hidden');
  }
}

function sortedPlayers() {
  return [...(state?.players || [])].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
}

function getRoundSecondsLeft() {
  if (!state?.round?.endsAt) return 0;
  if (state.round.status === 'ended') return 0;
  return Math.max(0, Math.ceil((state.round.endsAt - Date.now()) / 1000));
}

function formatTime(seconds) {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}

function eventToWorld(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: ((event.clientX - rect.left) / rect.width) * canvas.width,
    y: ((event.clientY - rect.top) / rect.height) * canvas.height
  };
}

function spawnHitParticles(x, y) {
  for (let i = 0; i < 9; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 1 + Math.random() * 3;
    particles.push({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      size: 2 + Math.random() * 2,
      life: 16 + Math.floor(Math.random() * 10),
      maxLife: 25,
      color: i % 2 ? '#ffd166' : '#ffffff'
    });
  }
}

function playTone(frequency, duration, volume) {
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext) return;

  if (!playTone.context) playTone.context = new AudioContext();
  const audio = playTone.context;
  if (audio.state === 'suspended') audio.resume();

  const oscillator = audio.createOscillator();
  const gain = audio.createGain();
  oscillator.frequency.value = frequency;
  oscillator.type = 'square';
  gain.gain.value = volume;

  oscillator.connect(gain);
  gain.connect(audio.destination);
  oscillator.start();
  oscillator.stop(audio.currentTime + duration);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;'
  })[char]);
}

function isTypingInField(target) {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
}

render();
