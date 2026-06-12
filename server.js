const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;
const TICK_RATE = 30;
const DT = 1 / TICK_RATE;
const MAP_WIDTH = 1200;
const MAP_HEIGHT = 800;
const MAX_PLAYERS = 5;
const ROUND_DURATION = 180;
const ROUND_RESTART_DELAY = 5;

const PLAYER_RADIUS = 20;
const PLAYER_SPEED = 250;
const PLAYER_MAX_HP = 100;
const RESPAWN_DELAY = 2000;
const SHOOT_COOLDOWN = 500;

const BULLET_RADIUS = 5;
const BULLET_SPEED = 600;
const BULLET_DAMAGE = 25;
const BULLET_LIFETIME = 1;

const colors = ['#55d6be', '#ff6b6b', '#ffd166', '#8ec5ff', '#c77dff'];

const walls = [
  { x: 520, y: 320, w: 160, h: 160 },
  { x: 170, y: 210, w: 100, h: 260 },
  { x: 930, y: 330, w: 100, h: 260 },
  { x: 390, y: 120, w: 210, h: 36 },
  { x: 600, y: 650, w: 210, h: 36 },
  { x: 360, y: 560, w: 42, h: 120 },
  { x: 800, y: 110, w: 42, h: 120 },
  { x: 92, y: 650, w: 170, h: 34 },
  { x: 940, y: 100, w: 170, h: 34 }
];

const players = {};
const bullets = {};
let bulletCounter = 0;

const gameState = {
  map: { width: MAP_WIDTH, height: MAP_HEIGHT },
  walls,
  round: {
    status: 'playing',
    startedAt: Date.now(),
    endsAt: Date.now() + ROUND_DURATION * 1000,
    nextRoundAt: null,
    winner: null
  }
};

app.use(express.static('public'));

io.on('connection', (socket) => {
  socket.on('joinGame', (nickname, callback) => {
    if (Object.keys(players).length >= MAX_PLAYERS) {
      callback?.({ ok: false, message: 'Room is full' });
      return;
    }

    const safeName = sanitizeNickname(nickname);
    const spawn = getSpawnPoint();
    players[socket.id] = {
      id: socket.id,
      nickname: safeName,
      color: colors[Object.keys(players).length % colors.length],
      x: spawn.x,
      y: spawn.y,
      radius: PLAYER_RADIUS,
      hp: PLAYER_MAX_HP,
      kills: 0,
      deaths: 0,
      alive: true,
      respawnAt: null,
      aimX: spawn.x + 1,
      aimY: spawn.y,
      input: { up: false, down: false, left: false, right: false },
      wantsShoot: false,
      lastShotAt: 0,
      hitFlashUntil: 0,
      knockbackX: 0,
      knockbackY: 0
    };

    callback?.({ ok: true, playerId: socket.id, state: getPublicState() });
  });

  socket.on('input', (input) => {
    const player = players[socket.id];
    if (!player) return;

    player.input = {
      up: Boolean(input?.up),
      down: Boolean(input?.down),
      left: Boolean(input?.left),
      right: Boolean(input?.right)
    };

    if (Number.isFinite(input?.aimX) && Number.isFinite(input?.aimY)) {
      player.aimX = clamp(input.aimX, 0, MAP_WIDTH);
      player.aimY = clamp(input.aimY, 0, MAP_HEIGHT);
    }

    player.wantsShoot = Boolean(input?.shoot);
  });

  socket.on('shoot', (target) => {
    const player = players[socket.id];
    if (!player || !target) return;
    if (Number.isFinite(target.aimX) && Number.isFinite(target.aimY)) {
      player.aimX = clamp(target.aimX, 0, MAP_WIDTH);
      player.aimY = clamp(target.aimY, 0, MAP_HEIGHT);
    }
    player.wantsShoot = true;
    handleShoot(player);
  });

  socket.on('disconnect', () => {
    delete players[socket.id];
  });
});

setInterval(updateGame, 1000 / TICK_RATE);

function updateGame() {
  const now = Date.now();

  if (gameState.round.status === 'ended') {
    if (now >= gameState.round.nextRoundAt) resetRound();
    io.emit('gameState', getPublicState());
    return;
  }

  if (now >= gameState.round.endsAt) {
    endRound();
    io.emit('gameState', getPublicState());
    return;
  }

  for (const player of Object.values(players)) {
    if (!player.alive && player.respawnAt && now >= player.respawnAt) {
      respawnPlayer(player);
    }

    if (player.alive) {
      handleMovement(player, DT);
      if (player.wantsShoot) handleShoot(player);
    }

    player.wantsShoot = false;
  }

  updateBullets(DT);
  checkCollisions();
  io.emit('gameState', getPublicState());
}

function handleMovement(player, dt) {
  let dx = 0;
  let dy = 0;
  if (player.input.up) dy -= 1;
  if (player.input.down) dy += 1;
  if (player.input.left) dx -= 1;
  if (player.input.right) dx += 1;

  if (dx !== 0 || dy !== 0) {
    const length = Math.hypot(dx, dy);
    dx /= length;
    dy /= length;
  }

  const moveX = dx * PLAYER_SPEED * dt + player.knockbackX * dt;
  const moveY = dy * PLAYER_SPEED * dt + player.knockbackY * dt;

  moveCircle(player, moveX, 0);
  moveCircle(player, 0, moveY);

  player.knockbackX *= 0.82;
  player.knockbackY *= 0.82;
  if (Math.abs(player.knockbackX) < 1) player.knockbackX = 0;
  if (Math.abs(player.knockbackY) < 1) player.knockbackY = 0;
}

function handleShoot(player) {
  const now = Date.now();
  if (!player.alive || now - player.lastShotAt < SHOOT_COOLDOWN) return;

  const angle = Math.atan2(player.aimY - player.y, player.aimX - player.x);
  if (!Number.isFinite(angle)) return;

  const spawnDistance = PLAYER_RADIUS + BULLET_RADIUS + 4;
  const id = `b${bulletCounter++}`;
  bullets[id] = {
    id,
    ownerId: player.id,
    x: player.x + Math.cos(angle) * spawnDistance,
    y: player.y + Math.sin(angle) * spawnDistance,
    vx: Math.cos(angle) * BULLET_SPEED,
    vy: Math.sin(angle) * BULLET_SPEED,
    radius: BULLET_RADIUS,
    damage: BULLET_DAMAGE,
    age: 0
  };

  player.lastShotAt = now;
  io.emit('event', { type: 'shoot', x: player.x, y: player.y });
}

function updateBullets(dt) {
  for (const bullet of Object.values(bullets)) {
    bullet.x += bullet.vx * dt;
    bullet.y += bullet.vy * dt;
    bullet.age += dt;

    if (
      bullet.age >= BULLET_LIFETIME ||
      bullet.x < -BULLET_RADIUS ||
      bullet.x > MAP_WIDTH + BULLET_RADIUS ||
      bullet.y < -BULLET_RADIUS ||
      bullet.y > MAP_HEIGHT + BULLET_RADIUS ||
      walls.some((wall) => circleRectCollision(bullet, wall))
    ) {
      delete bullets[bullet.id];
    }
  }
}

function checkCollisions() {
  const now = Date.now();

  for (const bullet of Object.values(bullets)) {
    for (const player of Object.values(players)) {
      if (!player.alive || player.id === bullet.ownerId) continue;
      if (!circleCircleCollision(bullet, player)) continue;

      player.hp = Math.max(0, player.hp - bullet.damage);
      player.hitFlashUntil = now + 120;

      const pushAngle = Math.atan2(player.y - bullet.y, player.x - bullet.x);
      player.knockbackX += Math.cos(pushAngle) * 160;
      player.knockbackY += Math.sin(pushAngle) * 160;

      io.emit('event', { type: 'hit', x: player.x, y: player.y });
      delete bullets[bullet.id];

      if (player.hp <= 0) {
        killPlayer(player, bullet.ownerId);
      }
      break;
    }
  }
}

function killPlayer(player, killerId) {
  player.alive = false;
  player.hp = 0;
  player.deaths += 1;
  player.respawnAt = Date.now() + RESPAWN_DELAY;
  player.knockbackX = 0;
  player.knockbackY = 0;

  if (killerId && players[killerId] && killerId !== player.id) {
    players[killerId].kills += 1;
  }
}

function respawnPlayer(player) {
  const spawn = getSpawnPoint();
  player.x = spawn.x;
  player.y = spawn.y;
  player.hp = PLAYER_MAX_HP;
  player.alive = true;
  player.respawnAt = null;
  player.hitFlashUntil = Date.now() + 260;
}

function resetRound() {
  for (const player of Object.values(players)) {
    player.kills = 0;
    player.deaths = 0;
    player.lastShotAt = 0;
    respawnPlayer(player);
  }

  for (const id of Object.keys(bullets)) delete bullets[id];

  const now = Date.now();
  gameState.round = {
    status: 'playing',
    startedAt: now,
    endsAt: now + ROUND_DURATION * 1000,
    nextRoundAt: null,
    winner: null
  };
}

function endRound() {
  const sorted = Object.values(players).sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
  const winner = sorted[0] || null;
  gameState.round.status = 'ended';
  gameState.round.nextRoundAt = Date.now() + ROUND_RESTART_DELAY * 1000;
  gameState.round.winner = winner
    ? { id: winner.id, nickname: winner.nickname, kills: winner.kills, deaths: winner.deaths }
    : null;
}

function getPublicState() {
  return {
    selfTime: Date.now(),
    map: gameState.map,
    walls,
    round: gameState.round,
    players: Object.values(players).map((player) => ({
      id: player.id,
      nickname: player.nickname,
      color: player.color,
      x: player.x,
      y: player.y,
      radius: player.radius,
      hp: player.hp,
      kills: player.kills,
      deaths: player.deaths,
      alive: player.alive,
      aimX: player.aimX,
      aimY: player.aimY,
      hitFlashUntil: player.hitFlashUntil
    })),
    bullets: Object.values(bullets).map((bullet) => ({
      id: bullet.id,
      x: bullet.x,
      y: bullet.y,
      radius: bullet.radius
    }))
  };
}

function moveCircle(circle, dx, dy) {
  const next = {
    ...circle,
    x: clamp(circle.x + dx, circle.radius, MAP_WIDTH - circle.radius),
    y: clamp(circle.y + dy, circle.radius, MAP_HEIGHT - circle.radius)
  };

  if (!walls.some((wall) => circleRectCollision(next, wall))) {
    circle.x = next.x;
    circle.y = next.y;
  }
}

function getSpawnPoint() {
  for (let i = 0; i < 100; i++) {
    const point = {
      x: random(PLAYER_RADIUS + 20, MAP_WIDTH - PLAYER_RADIUS - 20),
      y: random(PLAYER_RADIUS + 20, MAP_HEIGHT - PLAYER_RADIUS - 20),
      radius: PLAYER_RADIUS
    };

    if (!walls.some((wall) => circleRectCollision(point, wall))) return point;
  }

  return { x: 80, y: 80 };
}

function circleRectCollision(circle, rect) {
  const nearestX = clamp(circle.x, rect.x, rect.x + rect.w);
  const nearestY = clamp(circle.y, rect.y, rect.y + rect.h);
  return Math.hypot(circle.x - nearestX, circle.y - nearestY) < circle.radius;
}

function circleCircleCollision(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y) < a.radius + b.radius;
}

function sanitizeNickname(nickname) {
  const trimmed = String(nickname || '').trim().slice(0, 16);
  return trimmed.replace(/[<>]/g, '') || 'Player';
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function random(min, max) {
  return min + Math.random() * (max - min);
}

server.listen(PORT, () => {
  console.log(`Circle Arena running at http://localhost:${PORT}`);
});
