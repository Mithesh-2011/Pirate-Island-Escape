const test = require('node:test');
const assert = require('node:assert/strict');
const BrowserGameEngine = require('./game-engine.js');

function createState(overrides = {}) {
  const state = {
    mode: 'PLAYING',
    difficulty: 'Normal',
    difficultyIndex: 1,
    realm: 'MAIN',
    elapsedTime: 0,
    zoneLabel: 'ZONE 0 - SAFE HARBOR DOCK',
    imuDefeated: false,
    secretVaultUnlocked: false,
    gear5Unlocked: false,
    metrics: { kills: 0, chestsOpened: 0 },
    player: {
      callsign: 'Test',
      x: 100,
      y: 100,
      radius: 25,
      hp: 100,
      maxHp: 100,
      energy: 100,
      maxEnergy: 100,
      berries: 0,
      greenKeys: 0,
      goldKeys: 0,
      bossCard: false,
      escapeKey: false,
      gear5Active: false,
      aimAngle: 0,
      walkBob: 0,
      equippedIndex: 0,
      weapons: [{
        id: 'pistol',
        name: 'Starter Pistol',
        icon: 'FIST',
        gimkitRef: 'Standard',
        desc: 'Starter weapon',
        cost: 0,
        energyCost: 1,
        baseDamage: 24,
        damage: 24,
        fireInterval: 0.22,
        reloadDuration: 3,
        projectileSpeed: 740,
        projectileRadius: 8,
        projectileLife: 0.85,
        spreadAngle: 0,
        pelletCount: 1,
        piercing: false,
        projectileColor: '#fbbf24',
        unlocked: true,
        rarityIndex: 0,
        rarityName: 'Common',
        rarityColor: '#94a3b8',
        upgradeCost: 23,
        maxRarity: false,
        ammo: 12,
        clipSize: 12,
        reloading: false
      }]
    },
    walls: [],
    gates: [],
    portals: [],
    chests: [],
    lootDrops: [],
    enemies: [],
    projectiles: [],
    lasers: [],
    events: []
  };
  return Object.assign(state, overrides);
}

test('each browser engine owns independent state', () => {
  const firstState = createState();
  const secondState = createState();
  const first = new BrowserGameEngine(firstState);
  const second = new BrowserGameEngine(secondState);

  first.action('DASH');
  first.setInput({ right: true });
  first.tick(0.05);

  assert.ok(firstState.player.energy >= 75 && firstState.player.energy < 76);
  assert.ok(firstState.player.x > 100);
  assert.equal(secondState.player.energy, 100);
  assert.equal(secondState.player.x, 100);
});

test('local firing resolves projectile hits and rewards kills', () => {
  const state = createState({
    enemies: [{
      id: 1,
      type: 'marine',
      name: 'Test Pirate',
      x: 145,
      y: 100,
      radius: 10,
      speed: 0,
      attackRange: 0,
      damage: 1,
      fireRate: 1,
      attackTimer: 10,
      specialTimer: 10,
      berryDrop: 2,
      goldKeyDrop: 0,
      bossCardCarrier: false,
      hp: 10,
      maxHp: 10,
      color: '#ffffff',
      accent: '#000000',
      boss: false
    }]
  });
  const game = new BrowserGameEngine(state);

  assert.equal(game.action('FIRE'), 'FIRED');
  game.tick(0.02);

  assert.equal(state.enemies.length, 0);
  assert.equal(state.metrics.kills, 1);
  assert.equal(state.player.berries, 2);
});

test('local interaction opens nearby chests and updates player resources', () => {
  const state = createState({
    chests: [{ x: 100, y: 100, rarityIndex: 2, opened: false, bob: 0 }]
  });
  const game = new BrowserGameEngine(state);

  assert.equal(game.action('INTERACT'), 'CHEST_OPENED');
  assert.equal(state.chests[0].opened, true);
  assert.equal(state.metrics.chestsOpened, 1);
  assert.equal(state.player.berries, 5);
  assert.equal(state.player.hp, 100);
});
