(function (root, factory) {
  const BrowserGameEngine = factory();
  if (typeof module === 'object' && module.exports) module.exports = BrowserGameEngine;
  else root.BrowserGameEngine = BrowserGameEngine;
})(globalThis, function () {
  const RARITY_NAMES = ['Common', 'Uncommon', 'Rare', 'Epic', 'Legendary'];
  const RARITY_COLORS = ['#94a3b8', '#22c55e', '#3b82f6', '#a855f7', '#eab308'];
  const RARITY_MULTIPLIERS = [1, 1.35, 1.8, 2.35, 3.1];
  const UPGRADE_COSTS = [23, 45, 80, 140, 0];
  const CHEST_HP = [22, 36, 55, 80, 120];
  const CHEST_ENERGY = [32, 50, 75, 100, 100];
  const CHEST_BERRIES = [1, 2, 5, 8, 14];
  const PORTALS = [
    { id: 'gold_key_entry', name: 'Gold Key Realm Portal', realm: 'MAIN', destinationRealm: 'GOLD_KEY', x: 2340, y: 1300, destinationX: 7100, destinationY: 1500 },
    { id: 'gold_key_exit', name: 'Return to Section 2', realm: 'GOLD_KEY', destinationRealm: 'MAIN', x: 7100, y: 1800, destinationX: 2340, destinationY: 1300 },
    { id: 'imu_entry', name: 'IMU Portal', realm: 'MAIN', destinationRealm: 'IMU', x: 5100, y: 1300, destinationX: 9300, destinationY: 1800 },
    { id: 'imu_exit', name: 'Return to Section 5', realm: 'IMU', destinationRealm: 'MAIN', x: 9600, y: 1900, destinationX: 5100, destinationY: 1300 }
  ];

  class BrowserGameEngine {
    constructor(state) {
      if (!state || !state.player || !Array.isArray(state.enemies)) {
        throw new TypeError('A valid initial game state is required');
      }
      this.state = state;
      state.enemies ??= [];
      state.projectiles ??= [];
      state.chests ??= [];
      state.lasers ??= [];
      state.lootDrops ??= [];
      state.events ??= [];
      state.metrics ??= { kills: 0, chestsOpened: 0 };
      this.keys = { up: false, down: false, left: false, right: false };
      this.firing = false;
      this.dashTimer = 0;
      this.dashCooldown = 0;
      this.dashX = 0;
      this.dashY = 0;
      this.invulnTimer = 0;
      this.nextProjectileId = Math.max(0, ...state.projectiles.map(projectile => projectile.id || 0)) + 1;
      this.nextEnemyId = Math.max(0, ...state.enemies.map(enemy => enemy.id || 0)) + 1;
      this.pendingRespawns = [];
      for (const enemy of state.enemies) {
        enemy.attackTimer ??= 0.6 + Math.random() * 0.8;
        enemy.specialTimer ??= 3.5;
        enemy._hitFlashTimer = 0;
      }
      for (const weapon of state.player.weapons) {
        weapon.fireCooldown = 0;
        weapon.reloadTimer = weapon.reloading ? 3 : 0;
      }
      for (const projectile of state.projectiles) {
        projectile.previousX = projectile.x;
        projectile.previousY = projectile.y;
        projectile.hitEnemyIds = [];
      }
      this.refreshPortals();
    }

    setInput(input) {
      this.keys = {
        up: !!input.up,
        down: !!input.down,
        left: !!input.left,
        right: !!input.right
      };
      this.firing = !!input.firing;
      if (Number.isFinite(input.aimAngle)) this.state.player.aimAngle = input.aimAngle;
    }

    action(action, param = 0, aimAngle = null) {
      const state = this.state;
      const player = state.player;
      if (!action || !player) return 'INVALID_ACTION';
      if (Number.isFinite(aimAngle)) player.aimAngle = aimAngle;

      if (action === 'PAUSE') {
        if (state.mode === 'PLAYING') {
          state.mode = 'PAUSED';
          this.keys = { up: false, down: false, left: false, right: false };
          this.firing = false;
          return 'PAUSED';
        }
        if (state.mode === 'PAUSED') {
          state.mode = 'PLAYING';
          return 'RESUMED';
        }
        return 'NOT_PLAYING';
      }
      if (action === 'RESUME' && state.mode === 'PAUSED') {
        state.mode = 'PLAYING';
        return 'RESUMED';
      }
      if (state.mode !== 'PLAYING') return 'NOT_PLAYING';

      if (action === 'FIRE') {
        if (this.isSafeHarbor()) return 'SAFE_HARBOR';
        return this.fireWeapon() ? 'FIRED' : 'CANNOT_FIRE';
      }
      if (action === 'DASH') {
        const dx = Number(this.keys.right) - Number(this.keys.left);
        const dy = Number(this.keys.down) - Number(this.keys.up);
        if (this.dashTimer > 0 || this.dashCooldown > 0 || player.energy < 25) {
          this.pushEvent('Need 25 Energy! (Open Chests)', '#38bdf8', player.x, player.y - 26);
          return 'LOW_ENERGY';
        }
        player.energy -= 25;
        this.dashTimer = 0.18;
        this.dashCooldown = 0.5;
        this.invulnTimer = 0.25;
        const length = Math.hypot(dx, dy);
        this.dashX = length === 0 ? Math.cos(player.aimAngle) : dx / length;
        this.dashY = length === 0 ? Math.sin(player.aimAngle) : dy / length;
        this.pushEvent('GUM-GUM ROCKET!', '#38bdf8', player.x, player.y - 26);
        return 'DASHED';
      }
      if (action === 'RELOAD') {
        this.startReload(this.equippedWeapon());
        return 'RELOADING';
      }
      if (action === 'SELECT_SLOT') {
        const weapon = player.weapons[param];
        if (!weapon || !weapon.unlocked) return 'SLOT_LOCKED';
        player.equippedIndex = param;
        return 'SLOT_SELECTED';
      }
      if (action === 'BUY_WEAPON') {
        const weapon = player.weapons[param];
        if (!weapon || weapon.unlocked || weapon.cost < 0 || player.berries < weapon.cost) {
          return 'CANNOT_BUY';
        }
        player.berries -= weapon.cost;
        weapon.unlocked = true;
        weapon.rarityIndex = 0;
        weapon.rarityName = RARITY_NAMES[0];
        weapon.rarityColor = RARITY_COLORS[0];
        weapon.ammo = weapon.clipSize;
        player.equippedIndex = param;
        this.pushEvent(`Unlocked ${weapon.name}!`, '#22c55e', player.x, player.y - 28);
        return 'PURCHASED';
      }
      if (action === 'UPGRADE_WEAPON') {
        const weapon = player.weapons[param];
        if (!weapon || !weapon.unlocked || weapon.maxRarity
            || player.berries < weapon.upgradeCost) return 'CANNOT_UPGRADE';
        player.berries -= weapon.upgradeCost;
        weapon.rarityIndex++;
        weapon.rarityName = RARITY_NAMES[weapon.rarityIndex];
        weapon.rarityColor = RARITY_COLORS[weapon.rarityIndex];
        weapon.damage = Math.round(weapon.baseDamage * RARITY_MULTIPLIERS[weapon.rarityIndex]);
        weapon.upgradeCost = UPGRADE_COSTS[weapon.rarityIndex];
        weapon.maxRarity = weapon.rarityIndex === RARITY_NAMES.length - 1;
        this.pushEvent(`Upgraded to ${weapon.rarityName}!`, weapon.rarityColor, player.x, player.y - 28);
        return 'UPGRADED';
      }
      if (action === 'INTERACT') return this.interact();
      if (action === 'RETURN_TO_BASE') {
        if (this.isSafeHarbor()) return 'ALREADY_AT_BASE';
        if (player.greenKeys < 1) {
          this.pushEvent('Need 1 Green Log Pose to return to base', '#86efac', player.x, player.y - 26);
          return 'NO_LOG_POSE';
        }
        player.greenKeys--;
        state.realm = 'MAIN';
        player.x = 500;
        player.y = 1300;
        state.projectiles = [];
        state.lasers = [];
        this.refreshPortals();
        this.pushEvent('Returned to base. 1 Log Pose spent.', '#86efac', player.x, player.y - 26);
        return 'RETURNED_TO_BASE';
      }
      return 'UNKNOWN_ACTION';
    }

    tick(rawDt) {
      if (this.state.mode !== 'PLAYING' || !Number.isFinite(rawDt) || rawDt <= 0) return;
      const dt = Math.min(rawDt, 0.05);
      const state = this.state;
      const player = state.player;
      state.elapsedTime += dt;
      player.energy = Math.min(player.maxEnergy, player.energy + dt * (player.gear5Active ? 2 : 1));
      this.dashCooldown = Math.max(0, this.dashCooldown - dt);
      this.dashTimer = Math.max(0, this.dashTimer - dt);
      this.invulnTimer = Math.max(0, this.invulnTimer - dt);
      for (const weapon of player.weapons) this.updateWeapon(weapon, dt);

      this.movePlayer(dt);
      if (this.firing && !this.isSafeHarbor()) this.fireWeapon();
      this.updateChests(dt);
      this.updateEnemies(dt);
      this.updateProjectiles(dt);
      this.updateRespawns(dt);
      this.updateLoot(dt);
      this.updateLasers(dt);
      player.hp = Math.max(0, player.hp);
      if (player.hp <= 0 && state.mode === 'PLAYING') {
        state.mode = 'DEFEAT';
        this.pushEvent('DEFEATED ON THE GRAND LINE!', '#ef4444', player.x, player.y - 40);
      }
      state.zoneLabel = this.zoneSummary();
    }

    movePlayer(dt) {
      const player = this.state.player;
      let dx = Number(this.keys.right) - Number(this.keys.left);
      let dy = Number(this.keys.down) - Number(this.keys.up);
      const moving = dx !== 0 || dy !== 0;
      if (this.dashTimer > 0) {
        const distance = Math.min(dt, this.dashTimer) * 720;
        this.moveEntity(player, this.dashX * distance, this.dashY * distance);
      } else if (moving) {
        const length = Math.hypot(dx, dy);
        dx /= length;
        dy /= length;
        this.moveEntity(player, dx * 268 * dt, dy * 268 * dt);
        player.walkBob += dt * 14;
      } else {
        player.walkBob = 0;
      }
    }

    moveEntity(entity, dx, dy) {
      let x = entity.x;
      let y = entity.y;
      const distance = Math.hypot(dx, dy);
      const steps = Math.max(1, Math.ceil(distance / 8));
      for (let i = 0; i < steps; i++) {
        const resolved = this.resolvePosition(x + dx / steps, y + dy / steps, entity.radius);
        x = resolved.x;
        y = resolved.y;
      }
      entity.x = x;
      entity.y = y;
    }

    resolvePosition(x, y, radius) {
      for (const wall of this.state.walls) {
        ({ x, y } = this.resolveRect(x, y, radius, wall.x, wall.y, wall.w, wall.h));
      }
      for (const gate of this.state.gates) {
        if (!gate.opened) {
          ({ x, y } = this.resolveRect(x, y, radius, gate.x, gate.y, gate.w, gate.h));
        }
      }
      return { x, y };
    }

    resolveRect(cx, cy, radius, x, y, width, height) {
      const closestX = Math.max(x, Math.min(cx, x + width));
      const closestY = Math.max(y, Math.min(cy, y + height));
      const dx = cx - closestX;
      const dy = cy - closestY;
      const distanceSquared = dx * dx + dy * dy;
      if (distanceSquared < radius * radius) {
        const distance = Math.sqrt(distanceSquared);
        if (distance > 0.0001) {
          const overlap = radius - distance;
          cx += dx / distance * overlap;
          cy += dy / distance * overlap;
        } else {
          const nearest = Math.min(cx - x, x + width - cx, cy - y, y + height - cy);
          if (nearest === cx - x) cx = x - radius;
          else if (nearest === x + width - cx) cx = x + width + radius;
          else if (nearest === cy - y) cy = y - radius;
          else cy = y + height + radius;
        }
      }
      return { x: cx, y: cy };
    }

    isSafeHarbor() {
      const { x, y } = this.state.player;
      return x >= 310 && x <= 790 && y >= 1000 && y <= 1600;
    }

    equippedWeapon() {
      return this.state.player.weapons[this.state.player.equippedIndex];
    }

    updateWeapon(weapon, dt) {
      weapon.fireCooldown = Math.max(0, (weapon.fireCooldown || 0) - dt);
      if (weapon.reloading) {
        weapon.reloadTimer = Math.max(0, (weapon.reloadTimer || 0) - dt);
        if (weapon.reloadTimer === 0) {
          weapon.reloading = false;
          weapon.ammo = weapon.clipSize;
        }
      }
    }

    startReload(weapon) {
      if (weapon.unlocked && !weapon.reloading && weapon.ammo < weapon.clipSize) {
        weapon.reloading = true;
        weapon.reloadTimer = weapon.reloadDuration || 3;
      }
    }

    fireWeapon() {
      const player = this.state.player;
      const weapon = this.equippedWeapon();
      if (!weapon || this.isSafeHarbor() || weapon.reloading || weapon.fireCooldown > 0) return false;
      if (!weapon.unlocked || weapon.ammo <= 0) {
        if (weapon.unlocked && weapon.ammo <= 0) this.startReload(weapon);
        return false;
      }
      if (player.energy < (weapon.energyCost || 1)) {
        this.pushEvent('Need 1 Energy to fire', '#38bdf8', player.x, player.y - 26);
        return false;
      }
      player.energy -= weapon.energyCost || 1;
      weapon.ammo--;
      weapon.fireCooldown = weapon.fireInterval || 0.22;
      const angle = player.aimAngle;
      const muzzle = player.radius + 7.5;
      const pellets = weapon.pelletCount || 1;
      const damage = Math.round(weapon.damage * (player.gear5Active ? 1.4 : 1));
      for (let i = 0; i < pellets; i++) {
        const spread = pellets === 1 ? 0 : (i - (pellets - 1) / 2) * weapon.spreadAngle;
        const shotAngle = angle + spread + (Math.random() - 0.5) * 0.02;
        this.state.projectiles.push({
          id: this.nextProjectileId++,
          x: player.x + Math.cos(angle) * muzzle,
          y: player.y + Math.sin(angle) * muzzle,
          previousX: player.x + Math.cos(angle) * muzzle,
          previousY: player.y + Math.sin(angle) * muzzle,
          vx: Math.cos(shotAngle) * weapon.projectileSpeed,
          vy: Math.sin(shotAngle) * weapon.projectileSpeed,
          radius: weapon.projectileRadius,
          damage,
          remainingLife: weapon.projectileLife,
          fromPlayer: true,
          piercing: !!weapon.piercing,
          hitEnemyIds: [],
          color: weapon.projectileColor,
          rarityColor: weapon.rarityColor
        });
      }
      if (weapon.ammo === 0) this.startReload(weapon);
      return true;
    }

    interact() {
      const state = this.state;
      const player = state.player;
      const portal = PORTALS.find(candidate => candidate.realm === state.realm
        && Math.hypot(player.x - candidate.x, player.y - candidate.y) <= 92);
      if (portal) {
        if (portal.id === 'imu_entry' && !player.bossCard) {
          this.pushEvent('Find the Boss Card in section 5 first!', '#fda4af', player.x, player.y - 28);
          return 'GATE_LOCKED';
        }
        state.realm = portal.destinationRealm;
        player.x = portal.destinationX;
        player.y = portal.destinationY;
        state.projectiles = [];
        state.lasers = [];
        this.refreshPortals();
        this.pushEvent(`Entered ${portal.name}`, '#a78bfa', player.x, player.y - 28);
        return 'PORTAL_TRAVELLED';
      }

      const chest = state.chests.find(item => !item.opened
        && Math.hypot(player.x - item.x, player.y - item.y) <= 58);
      if (chest) {
        this.openChest(chest);
        return 'CHEST_OPENED';
      }

      const gate = state.gates.find(item => !item.opened
        && Math.hypot(player.x - item.x - item.w / 2, player.y - item.y - item.h / 2) <= 125);
      if (gate) {
        const hasKey = gate.reqBossCard > 0 ? Number(player.bossCard) >= gate.reqBossCard
          : gate.reqGold > 0 ? player.goldKeys >= gate.reqGold : player.greenKeys >= gate.reqGreen;
        if (!hasKey) {
          const requirement = gate.reqBossCard > 0 ? `${gate.reqBossCard} Boss Card`
            : gate.reqGold > 0 ? `${gate.reqGold} Gold Keycards`
              : `${gate.reqGreen} Green Log Poses`;
          this.pushEvent(`Need ${requirement}!`, '#f87171', gate.x + gate.w / 2, gate.y + gate.h / 2 - 20);
          return 'GATE_LOCKED';
        }
        gate.opened = true;
        if (gate.reqGold > 0) {
          player.goldKeys -= gate.reqGold;
          state.secretVaultUnlocked = true;
        } else if (!gate.reqBossCard) {
          player.greenKeys = Math.max(0, player.greenKeys - gate.reqGreen);
        }
        this.pushEvent(`${gate.name} UNLOCKED!`, '#22c55e', gate.x + gate.w / 2, gate.y + gate.h / 2 - 20);
        return 'GATE_UNLOCKED';
      }

      if (!state.gear5Unlocked && Math.hypot(player.x - 3120, player.y - 540) <= 78) {
        if (!state.secretVaultUnlocked) {
          this.pushEvent('Unlock the Secret Poneglyph Vault with 3 Gold Keys first!', '#fbbf24', 3120, 510);
          return 'SECRET_LOCKED';
        }
        state.gear5Unlocked = true;
        player.gear5Active = true;
        player.maxHp = 150;
        player.hp = Math.min(150, player.hp + 50);
        this.pushEvent('GEAR 5 AWAKENED! +40% DAMAGE, 150 MAX HP, 2 ENERGY/SEC', '#f43f5e', 3120, 510);
        return 'SECRET_CLAIMED';
      }

      if (state.realm === 'MAIN' && Math.hypot(player.x - 450, player.y - 1300) <= 104) {
        if (!state.imuDefeated) {
          this.pushEvent('Defeat IMU on the Empty Throne first!', '#fbbf24', 450, 1240);
          return 'BOSS_ALIVE';
        }
        if (!player.escapeKey) {
          this.pushEvent("Collect IMU's Escape Key first!", '#fbbf24', 450, 1240);
          return 'NO_ESCAPE_KEY';
        }
        state.mode = 'VICTORY';
        this.pushEvent('GRAND LINE ESCAPED! VICTORY!', '#fbbf24', 450, 1240);
        return 'VICTORY';
      }
      return 'NO_TARGET';
    }

    openChest(chest) {
      const player = this.state.player;
      const rarity = chest.rarityIndex;
      chest.opened = true;
      chest.respawnTimer = 40;
      chest._bobPhase = chest.bob || 0;
      this.state.metrics.chestsOpened++;
      const hp = CHEST_HP[rarity];
      const energy = CHEST_ENERGY[rarity];
      const berries = CHEST_BERRIES[rarity];
      const hpLimit = player.gear5Active ? 150 : 160;
      if (rarity === 4 && player.maxHp < hpLimit) player.maxHp = Math.min(hpLimit, player.maxHp + 15);
      player.hp = Math.min(player.maxHp, player.hp + hp);
      player.energy = Math.min(player.maxEnergy, player.energy + energy);
      player.berries += berries;
      let text = `+${hp} HP  +${energy} EN  +B${berries}`;
      if (rarity >= 3 || (rarity === 2 && Math.random() < 0.45)) {
        player.greenKeys++;
        text += '  +1 LogPose';
      }
      this.pushEvent(`${RARITY_NAMES[rarity].toUpperCase()} CHEST! ${text}`,
        RARITY_COLORS[rarity], chest.x, chest.y - 22);
    }

    updateChests(dt) {
      for (const chest of this.state.chests) {
        chest._bobPhase = (chest._bobPhase || chest.bob || 0) + dt * 3.2;
        chest.bob = chest._bobPhase;
        if (!chest.opened) continue;
        chest.respawnTimer -= dt;
        if (chest.respawnTimer <= 0) {
          chest.opened = false;
          chest.respawnTimer = 0;
          chest.rarityIndex = this.rollRarity();
        }
      }
    }

    rollRarity() {
      const roll = Math.random();
      return roll < 0.55 ? 0 : roll < 0.82 ? 1 : roll < 0.95 ? 2 : roll < 0.99 ? 3 : 4;
    }

    updateEnemies(dt) {
      const player = this.state.player;
      for (const enemy of this.state.enemies) {
        if (enemy.hp <= 0 || !this.enemyInRealm(enemy) || this.isSafeHarbor()) continue;
        enemy.attackTimer -= dt;
        enemy.specialTimer -= dt;
        enemy._hitFlashTimer = Math.max(0, (enemy._hitFlashTimer || 0) - dt);
        enemy.hitFlash = enemy._hitFlashTimer > 0;
        const dx = player.x - enemy.x;
        const dy = player.y - enemy.y;
        const distance = Math.hypot(dx, dy);
        enemy.aimAngle = Math.atan2(dy, dx);
        const aggro = enemy.boss ? 920 : 480;
        if (distance >= aggro || distance < 0.001) continue;
        const preferred = enemy.boss ? 240 : enemy.attackRange * 0.68;
        let moveX = 0;
        let moveY = 0;
        if (distance > preferred) {
          moveX = dx / distance * enemy.speed * dt;
          moveY = dy / distance * enemy.speed * dt;
        } else if (enemy.boss) {
          moveX = Math.cos(this.state.elapsedTime * 1.6) * enemy.speed * 0.7 * dt;
        }
        this.moveEntity(enemy, moveX, moveY);
        if (enemy.attackTimer <= 0 && distance <= enemy.attackRange + 60) {
          enemy.attackTimer = enemy.fireRate || 1.2;
          if (enemy.boss) {
            const shots = enemy.hp / enemy.maxHp <= 0.7 ? 7 : 5;
            for (let i = 0; i < shots; i++) {
              const angle = enemy.aimAngle + (i - (shots - 1) / 2) * 0.22;
              this.addProjectile(enemy.x, enemy.y, Math.cos(angle) * 430, Math.sin(angle) * 430,
                10, enemy.damage || 10, 2.2, false, false, '#e11d48', '#fb7185');
            }
          } else {
            const speed = enemy.type === 'sniper' ? 560 : 370;
            const radius = enemy.type === 'admiral' ? 11 : 7;
            this.addProjectile(enemy.x, enemy.y, Math.cos(enemy.aimAngle) * speed,
              Math.sin(enemy.aimAngle) * speed, radius, enemy.damage || 5, 1.8,
              false, false, enemy.accent, enemy.color);
          }
        }
        if (enemy.boss && enemy.specialTimer <= 0) {
          enemy.specialTimer = enemy.hp / enemy.maxHp <= 0.7 ? 3.2 : 4.4;
          for (let i = 0; i < 3; i++) {
            const x = player.x + (Math.random() - 0.5) * 320;
            const y = player.y + (Math.random() - 0.5) * 320;
            this.state.lasers.push({
              x1: x, y1: y - 260, x2: x, y2: y + 20,
              width: 34, warning: true, firing: false, timer: 0,
              warnDuration: 1.25, fireDuration: 0.75, damage: Math.round((enemy.damage || 10) * 1.25)
            });
          }
        }
      }
    }

    enemyInRealm(enemy) {
      if (this.state.realm === 'GOLD_KEY') return enemy.type === 'gold_guardian';
      if (this.state.realm === 'IMU') return enemy.boss;
      return !enemy.boss && enemy.type !== 'gold_guardian';
    }

    addProjectile(x, y, vx, vy, radius, damage, life, fromPlayer, piercing, color, rarityColor) {
      this.state.projectiles.push({
        id: this.nextProjectileId++, x, y, previousX: x, previousY: y, vx, vy,
        radius, damage, remainingLife: life, fromPlayer, piercing, hitEnemyIds: [],
        color, rarityColor
      });
    }

    updateProjectiles(dt) {
      const state = this.state;
      for (let i = 0; i < state.projectiles.length;) {
        const projectile = state.projectiles[i];
        projectile.previousX = projectile.x;
        projectile.previousY = projectile.y;
        projectile.x += projectile.vx * dt;
        projectile.y += projectile.vy * dt;
        projectile.remainingLife = (projectile.remainingLife ?? 2) - dt;
        if (projectile.remainingLife <= 0 || (projectile.fromPlayer && this.isSafeHarbor())) {
          state.projectiles.splice(i, 1);
          continue;
        }
        const wallTime = this.firstWallHitTime(projectile);
        let removed = false;
        if (projectile.fromPlayer) {
          let hitCount = 0;
          while (hitCount++ < state.enemies.length) {
            let target = null;
            let targetTime = Infinity;
            for (const enemy of state.enemies) {
              if (enemy.hp <= 0 || !this.enemyInRealm(enemy)
                  || projectile.hitEnemyIds.includes(enemy.id)) continue;
              const time = this.segmentCircleTime(projectile.previousX, projectile.previousY,
                projectile.x, projectile.y, enemy.x, enemy.y, projectile.radius + enemy.radius);
              if (time < targetTime && time < wallTime) {
                target = enemy;
                targetTime = time;
              }
            }
            if (!target) break;
            target.hp = Math.max(0, target.hp - projectile.damage);
            target._hitFlashTimer = 0.1;
            target.hitFlash = true;
            this.pushEvent(`-${projectile.damage}`, '#fde047', target.x, target.y - target.radius - 8);
            if (target.hp === 0) this.defeatEnemy(target);
            if (!projectile.piercing) {
              state.projectiles.splice(i, 1);
              removed = true;
              break;
            }
            projectile.hitEnemyIds.push(target.id);
          }
        } else if (!this.isSafeHarbor()) {
          const player = state.player;
          const time = this.segmentCircleTime(projectile.previousX, projectile.previousY,
            projectile.x, projectile.y, player.x, player.y, projectile.radius + player.radius - 3);
          if (time < wallTime) {
            this.damagePlayer(projectile.damage);
            state.projectiles.splice(i, 1);
            removed = true;
          }
        } else {
          state.projectiles.splice(i, 1);
          removed = true;
        }
        if (!removed && Number.isFinite(wallTime)) {
          state.projectiles.splice(i, 1);
          removed = true;
        }
        if (!removed) i++;
      }
      state.enemies = state.enemies.filter(enemy => enemy.hp > 0);
    }

    segmentCircleTime(x1, y1, x2, y2, cx, cy, radius) {
      const dx = x2 - x1;
      const dy = y2 - y1;
      const lengthSquared = dx * dx + dy * dy;
      const fx = x1 - cx;
      const fy = y1 - cy;
      const c = fx * fx + fy * fy - radius * radius;
      if (c <= 0) return 0;
      if (lengthSquared <= 0.000001) return Infinity;
      const b = 2 * (fx * dx + fy * dy);
      const discriminant = b * b - 4 * lengthSquared * c;
      if (discriminant < 0) return Infinity;
      const time = (-b - Math.sqrt(discriminant)) / (2 * lengthSquared);
      return time >= 0 && time <= 1 ? time : Infinity;
    }

    firstWallHitTime(projectile) {
      let first = Infinity;
      const { previousX: x1, previousY: y1, x, y, radius } = projectile;
      for (const wall of this.state.walls) {
        first = Math.min(first, this.segmentRectTime(x1, y1, x, y,
          wall.x - radius, wall.y - radius,
          wall.x + wall.w + radius, wall.y + wall.h + radius));
      }
      for (const gate of this.state.gates) {
        if (!gate.opened) {
          first = Math.min(first, this.segmentRectTime(x1, y1, x, y,
            gate.x - radius, gate.y - radius,
            gate.x + gate.w + radius, gate.y + gate.h + radius));
        }
      }
      return first;
    }

    segmentRectTime(x1, y1, x2, y2, minX, minY, maxX, maxY) {
      let min = 0;
      let max = 1;
      const starts = [x1, y1];
      const deltas = [x2 - x1, y2 - y1];
      const mins = [minX, minY];
      const maxs = [maxX, maxY];
      for (let axis = 0; axis < 2; axis++) {
        if (Math.abs(deltas[axis]) < 0.000001) {
          if (starts[axis] < mins[axis] || starts[axis] > maxs[axis]) return Infinity;
          continue;
        }
        let near = (mins[axis] - starts[axis]) / deltas[axis];
        let far = (maxs[axis] - starts[axis]) / deltas[axis];
        if (near > far) [near, far] = [far, near];
        min = Math.max(min, near);
        max = Math.min(max, far);
        if (min > max) return Infinity;
      }
      return max < 0 || min > 1 ? Infinity : Math.max(0, min);
    }

    defeatEnemy(enemy) {
      const state = this.state;
      state.metrics.kills++;
      if (enemy.berryDrop > 0) {
        state.lootDrops.push({ type: 'BERRY', x: enemy.x - 12, y: enemy.y + 8, amount: enemy.berryDrop, bob: 0 });
      }
      const guaranteed = this.shouldGuaranteeLogPose(enemy);
      if (enemy.boss || Math.random() < 0.5 || guaranteed) {
        state.lootDrops.push({ type: 'LOG_POSE', x: enemy.x + 14, y: enemy.y + 8, amount: 1, bob: 0 });
      }
      if (enemy.boss) {
        state.imuDefeated = true;
        state.lootDrops.push({ type: 'ESCAPE_KEY', x: enemy.x + 14, y: enemy.y + 8, amount: 1, bob: 0 });
        this.pushEvent('IMU DEFEATED! GET TO THE SHIP!', '#fbbf24', enemy.x, enemy.y - 30);
        state.chests.push({ x: enemy.x - 60, y: enemy.y + 40, rarityIndex: 4, opened: false, bob: 0 });
        state.chests.push({ x: enemy.x + 60, y: enemy.y + 40, rarityIndex: 4, opened: false, bob: 0 });
      } else if (enemy.goldKeyDrop > 0) {
        state.lootDrops.push({ type: 'GOLD_KEY', x: enemy.x + 14, y: enemy.y + 8, amount: 1, bob: 0 });
      } else if (enemy.bossCardCarrier) {
        state.lootDrops.push({ type: 'BOSS_CARD', x: enemy.x + 14, y: enemy.y + 8, amount: 1, bob: 0 });
      } else {
        this.pendingRespawns.push({ enemy: { ...enemy, hp: enemy.maxHp }, remaining: 180 });
      }
    }

    shouldGuaranteeLogPose(defeated) {
      const requiredByDifficulty = [1, 2, 3, 4][this.state.difficultyIndex] + 2;
      const nextGate = this.state.gates.find(gate => gate.reqGreen > 0
        && !gate.opened && gate.x > defeated.x);
      const required = nextGate ? nextGate.reqGreen : requiredByDifficulty;
      if (!nextGate && defeated.y > 2500) return false;
      const missing = required - this.state.player.greenKeys;
      if (missing <= 0) return false;
      const ends = [1740, 2690, 3590, 4540, 5360];
      let start = 260;
      for (const end of ends) {
        if (defeated.x < end) {
          const remaining = this.state.enemies.filter(enemy => enemy !== defeated && enemy.hp > 0
            && !enemy.boss && !enemy.goldKeyDrop && enemy.x >= start && enemy.x < end).length;
          return remaining < missing;
        }
        start = end;
      }
      return false;
    }

    updateRespawns(dt) {
      for (let i = 0; i < this.pendingRespawns.length;) {
        const pending = this.pendingRespawns[i];
        pending.remaining -= dt;
        if (pending.remaining > 0) {
          i++;
          continue;
        }
        const enemy = { ...pending.enemy, id: this.nextEnemyId++, hp: pending.enemy.maxHp };
        enemy.attackTimer = 0.6 + Math.random() * 0.8;
        enemy.specialTimer = 3.5;
        enemy._hitFlashTimer = 0;
        this.state.enemies.push(enemy);
        this.pushEvent(`${enemy.name} returned to battle!`, '#fb7185', enemy.x, enemy.y - 24);
        this.pendingRespawns.splice(i, 1);
      }
    }

    updateLoot(dt) {
      const player = this.state.player;
      for (let i = this.state.lootDrops.length - 1; i >= 0; i--) {
        const drop = this.state.lootDrops[i];
        drop.bob = (drop.bob || 0) + dt * 3.5;
        if (Math.hypot(player.x - drop.x, player.y - drop.y) > 52) continue;
        if (drop.type === 'BERRY') {
          player.berries += drop.amount;
          this.pushEvent(`+B${drop.amount}`, '#fbbf24', drop.x, drop.y - 16);
        } else if (drop.type === 'LOG_POSE') {
          player.greenKeys += drop.amount;
          this.pushEvent(`+${drop.amount} LOG POSE`, '#86efac', drop.x, drop.y - 16);
        } else if (drop.type === 'GOLD_KEY') {
          player.goldKeys = Math.min(3, player.goldKeys + 1);
          this.pushEvent('+1 GOLD KEY', '#facc15', drop.x, drop.y - 16);
        } else if (drop.type === 'BOSS_CARD') {
          player.bossCard = true;
          this.pushEvent('BOSS CARD ACQUIRED! IMU PORTAL UNLOCKED', '#fda4af', drop.x, drop.y - 16);
        } else if (drop.type === 'ESCAPE_KEY') {
          player.escapeKey = true;
          this.pushEvent('ESCAPE KEY ACQUIRED! RETURN TO THE THOUSAND SUNNY!', '#fbbf24', drop.x, drop.y - 16);
        }
        this.state.lootDrops.splice(i, 1);
      }
    }

    updateLasers(dt) {
      const player = this.state.player;
      for (let i = this.state.lasers.length - 1; i >= 0; i--) {
        const laser = this.state.lasers[i];
        laser.timer = (laser.timer || 0) + dt;
        laser.warning = laser.timer < laser.warnDuration;
        laser.firing = laser.timer >= laser.warnDuration
          && laser.timer < laser.warnDuration + laser.fireDuration;
        if (laser.timer >= laser.warnDuration + laser.fireDuration) {
          this.state.lasers.splice(i, 1);
          continue;
        }
        if (laser.firing && this.distanceToSegment(player.x, player.y, laser) < player.radius + laser.width * 0.42) {
          this.damagePlayer(laser.damage);
        }
      }
    }

    distanceToSegment(px, py, line) {
      const dx = line.x2 - line.x1;
      const dy = line.y2 - line.y1;
      const lengthSquared = dx * dx + dy * dy;
      if (!lengthSquared) return Math.hypot(px - line.x1, py - line.y1);
      const t = Math.max(0, Math.min(1, ((px - line.x1) * dx + (py - line.y1) * dy) / lengthSquared));
      return Math.hypot(px - line.x1 - t * dx, py - line.y1 - t * dy);
    }

    damagePlayer(damage) {
      if (this.isSafeHarbor() || this.invulnTimer > 0 || damage <= 0) return;
      this.state.player.hp = Math.max(0, this.state.player.hp - damage);
      this.invulnTimer = 0.45;
      this.pushEvent(`-${damage} HP`, '#f87171', this.state.player.x, this.state.player.y - 26);
    }

    refreshPortals() {
      this.state.portals = PORTALS.filter(portal => portal.realm === this.state.realm)
        .map(({ id, name, x, y }) => ({ id, name, x, y }));
    }

    pushEvent(text, color, x, y) {
      const events = this.state.events;
      const nextId = events.length ? events[events.length - 1].id + 1 : 1;
      events.push({ id: nextId, text, color, x: Math.round(x), y: Math.round(y) });
      if (events.length > 14) events.shift();
    }

    zoneSummary() {
      if (this.state.realm === 'GOLD_KEY') return 'REALM - GOLD KEY ARENA';
      if (this.state.realm === 'IMU') return 'REALM - THE EMPTY THRONE';
      const x = this.state.player.x;
      if (x < 850) return 'ZONE 0 - SAFE HARBOR DOCK';
      if (x < 1755) return 'ZONE 1 - EAST BLUE CORAL SHORES';
      if (x < 2690) return 'ZONE 2 - WINDWARD KEYS';
      if (x < 3590) return 'ZONE 3 - PONEGLYPH JUNGLE';
      if (x < 4540) return 'ZONE 4 - CINDER COAST';
      return 'ZONE 5 - RED-LINE CLIFFS';
    }
  }

  return BrowserGameEngine;
});
