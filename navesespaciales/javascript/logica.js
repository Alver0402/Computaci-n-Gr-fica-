 (() => {
        // ---------- util ----------
        const $ = (s) => document.querySelector(s);
        const canvas = $("#canvas");
        const ctx = canvas.getContext("2d");
        let DPR = Math.max(1, window.devicePixelRatio || 1);
        function resizeCanvas() {
          const styles = getComputedStyle(canvas);
          const w = parseInt(styles.width) || canvas.width;
          const h = parseInt(styles.height) || canvas.height;
          canvas.width = Math.floor(w * DPR);
          canvas.height = Math.floor(h * DPR);
          ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
        }
        function fit() {
          const maxW = Math.min(window.innerWidth - 36, 960);
          const ratio = canvas.width / canvas.height;
          canvas.style.width = maxW + "px";
          canvas.style.height = Math.floor(maxW / ratio) + "px";
          resizeCanvas();
        }
        fit();
        window.addEventListener("resize", () => {
          DPR = Math.max(1, window.devicePixelRatio || 1);
          fit();
        });

        // ---------- audio ----------
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        const audioCtx = AudioCtx ? new AudioCtx() : null;
        const master = audioCtx
          ? audioCtx.createGain && audioCtx.createGain()
          : null;
        if (master && audioCtx)
          (master.connect(audioCtx.destination), (master.gain.value = 0.8));
        let muted = false;
        function beep(freq = 440, time = 0.06, type = "sine", vol = 0.2) {
          if (!audioCtx || muted) return;
          const o = audioCtx.createOscillator();
          const g = audioCtx.createGain();
          o.type = type;
          o.frequency.value = freq;
          g.gain.value = vol;
          o.connect(g);
          g.connect(master);
          o.start();
          g.gain.exponentialRampToValueAtTime(
            0.0001,
            audioCtx.currentTime + time,
          );
          o.stop(audioCtx.currentTime + time + 0.02);
        }

        // ---------- assets (sprites) ----------
        const assets = { player: null, enemy: null, explosionFrames: [] };

        // helper to create data-URL images from inline SVG
        function createSVGImage(svg, width = 64, height = 64) {
          const img = new Image();
          img.src = "data:image/svg+xml;utf8," + encodeURIComponent(svg);
          img._w = width;
          img._h = height;
          return img;
        }

        function makePlayerSVG() {
          const svg = `
      <svg xmlns='http://www.w3.org/2000/svg' width='140' height='60' viewBox='0 0 140 60'>
        <defs>
          <linearGradient id='g' x1='0' y1='0' x2='1' y2='1'>
            <stop offset='0' stop-color='#00ffd5'/>
            <stop offset='1' stop-color='#00bfa0'/>
          </linearGradient>
        </defs>
        <polygon points='10,50 70,5 130,50' fill='url(#g)' stroke='#003a35' stroke-width='3'/>
        <rect x='60' y='38' width='20' height='8' fill='#001f1f' opacity='0.35' />
      </svg>`;
          return createSVGImage(svg, 140, 60);
        }

        function makeEnemySVG() {
          const svg = `
      <svg xmlns='http://www.w3.org/2000/svg' width='80' height='48' viewBox='0 0 80 48'>
        <defs><linearGradient id='eg' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='#7fff7f'/><stop offset='1' stop-color='#1f7f1f'/></linearGradient></defs>
        <rect x='4' y='8' width='72' height='32' rx='6' ry='6' fill='url(#eg)' stroke='#093909' stroke-width='3'/>
        <circle cx='20' cy='24' r='4' fill='#083'/>
        <circle cx='60' cy='24' r='4' fill='#083'/>
      </svg>`;
          return createSVGImage(svg, 80, 48);
        }

        function makeExplosionSVG(frame, total) {
          const t = frame / total;
          // size and blur change with frame
          const size = 60 + Math.round(t * 80);
          const alpha = 1 - t;
          const color1 = "#ffcc66";
          const color2 = "#ff6633";
          const svg = `
      <svg xmlns='http://www.w3.org/2000/svg' width='${size}' height='${size}' viewBox='0 0 ${size} ${size}'>
        <defs>
          <radialGradient id='r' cx='50%' cy='50%'>
            <stop offset='0%' stop-color='${color1}' stop-opacity='${Math.max(0.35, alpha)}'/>
            <stop offset='60%' stop-color='${color2}' stop-opacity='${Math.max(0.12, alpha * 0.8)}'/>
            <stop offset='100%' stop-color='#000000' stop-opacity='0'/>
          </radialGradient>
        </defs>
        <rect width='100%' height='100%' fill='url(#r)' rx='50%'/>
      </svg>`;
          return createSVGImage(svg, size, size);
        }

        function loadSprites() {
          assets.player = makePlayerSVG();
          assets.enemy = makeEnemySVG();
          const total = 9;
          assets.explosionFrames = [];
          for (let i = 0; i < total; i++)
            assets.explosionFrames.push(makeExplosionSVG(i, total));
          const imgs = [assets.player, assets.enemy, ...assets.explosionFrames];
          return Promise.all(
            imgs.map(
              (img) =>
                new Promise((res) => {
                  img.onload = () => res();
                  img.onerror = () => res();
                }),
            ),
          );
        }

        // ---------- game state ----------
        const KEY = { LEFT: 37, RIGHT: 39, SPACE: 32, A: 65, D: 68, P: 80 };
        const input = {
          keys: {},
          touch: { left: false, right: false, shoot: false },
        };
        const state = {
          estado: "LOADING",
          score: 0,
          lives: 3,
          level: 1,
          high: 0,
          paused: false,
          combo: 0,
          comboTimer: 0,
          multiplier: 1,
          shake: 0,
        };
        const dom = {
          score: $("#score"),
          lives: $("#lives"),
          level: $("#level"),
          high: $("#high"),
          mult: $("#mult"),
        };

        try {
          state.high = parseInt(localStorage.getItem("naves_high") || "0", 10);
        } catch (e) {
          state.high = 0;
        }
        dom.high.textContent = state.high;

        // leaderboards
        function getLeaderboard() {
          try {
            return JSON.parse(localStorage.getItem("naves_lb") || "[]");
          } catch (e) {
            return [];
          }
        }
        function saveLeaderboard(lb) {
          try {
            localStorage.setItem("naves_lb", JSON.stringify(lb));
          } catch (e) {}
        }
        function renderLeaderboard() {
          const lb = getLeaderboard();
          const ol = $("#leaderboardList");
          ol.innerHTML = "";
          lb.slice(0, 5).forEach((item) => {
            const li = document.createElement("li");
            li.textContent = item.name + " — " + item.score;
            ol.appendChild(li);
          });
        }
        renderLeaderboard();

        // ---------- entities ----------
        class Player {
          constructor() {
            this.w = 56;
            this.h = 32;
            this.x = 480 - 28;
            this.y = 480;
            this.speed = 380;
            this.cool = 0;
            this.shield = 0;
            this.triple = false;
            this.rapid = false;
          }
          update(dt) {
            let dir = 0;
            if (input.keys[KEY.LEFT] || input.keys[KEY.A] || input.touch.left)
              dir = -1;
            if (input.keys[KEY.RIGHT] || input.keys[KEY.D] || input.touch.right)
              dir = 1;
            this.x += dir * this.speed * dt;
            if (this.x < 0) this.x = 0;
            if (this.x > canvas.width / DPR - this.w)
              this.x = canvas.width / DPR - this.w;
            const shootPressed = input.keys[KEY.SPACE] || input.touch.shoot;
            const fireRate = this.rapid ? 0.09 : 0.18;
            if (shootPressed && this.cool <= 0) {
              if (this.triple) {
                bullets.push(new Bullet(this.x + 6, this.y - 10, -520));
                bullets.push(
                  new Bullet(this.x + this.w / 2 - 3, this.y - 14, -520),
                );
                bullets.push(
                  new Bullet(this.x + this.w - 12, this.y - 10, -520),
                );
              } else
                bullets.push(
                  new Bullet(this.x + this.w / 2 - 3, this.y - 10, -520),
                );
              this.cool = fireRate;
              beep(880, 0.04, "square", 0.04);
            }
            this.cool -= dt;
          }
          draw() {
            if (assets.player) {
              ctx.drawImage(assets.player, this.x, this.y, this.w, this.h);
              if (this.shield > 0) {
                ctx.beginPath();
                ctx.strokeStyle = "rgba(100,200,255,0.6)";
                ctx.lineWidth = 2;
                ctx.arc(
                  this.x + this.w / 2,
                  this.y + this.h / 2,
                  36,
                  0,
                  Math.PI * 2,
                );
                ctx.stroke();
              }
            } else {
              ctx.save();
              ctx.translate(this.x + this.w / 2, this.y + this.h / 2);
              ctx.beginPath();
              ctx.moveTo(-22, 9);
              ctx.lineTo(0, -11);
              ctx.lineTo(22, 9);
              ctx.closePath();
              ctx.fillStyle = "#00ffd5";
              ctx.fill();
              ctx.restore();
            }
          }
        }

        class Bullet {
          constructor(x, y, vy, color = "#ffd400") {
            this.x = x;
            this.y = y;
            this.w = 6;
            this.h = 12;
            this.vy = vy;
            this.color = color;
            this.dead = false;
          }
          update(dt) {
            this.y += this.vy * dt;
            if (this.y < -40 || this.y > canvas.height / DPR + 40)
              this.dead = true;
          }
          draw() {
            ctx.fillStyle = this.color;
            ctx.fillRect(this.x, this.y, this.w, this.h);
          }
        }

        class Enemy {
          constructor(x, y, kind = 0) {
            this.baseX = x;
            this.x = x;
            this.y = y;
            this.w = 48;
            this.h = 32;
            this.kind = kind;
            this.dead = false;
            this.hp = kind === 0 ? 1 : kind === 1 ? 2 : 3;
            this.phase = Math.random() * Math.PI * 2;
          }
          update(dt) {
            if (this.kind === 1) {
              this.phase += dt * (1 + state.level * 0.05);
              this.x =
                this.baseX + Math.sin(this.phase) * (12 + state.level * 1.5);
            } else if (this.kind === 2) {
              if (Math.random() < 0.003) this.kam = true;
              if (this.kam && player) {
                const dx = player.x - this.x;
                this.x += Math.sign(dx) * 40 * dt;
                this.y += 70 * dt;
              } else
                this.x =
                  this.baseX +
                  Math.sin(this.phase + performance.now() / 1000) * 6;
            } else {
              this.x =
                this.baseX +
                Math.sin(this.phase + performance.now() / 1000) * 6;
            }
            const difficulty = $("#difficulty").value;
            let baseProb = 0.0009;
            if (difficulty === "Fácil") baseProb *= 0.6;
            if (difficulty === "Difícil") baseProb *= 1.6;
            if (Math.random() < baseProb * (1 + state.level * 0.18))
              enemyBullets.push(
                new Bullet(
                  this.x + this.w / 2 - 4,
                  this.y + this.h + 6,
                  260,
                  "#ff4b4b",
                ),
              );
          }
          draw() {
            if (assets.enemy)
              ctx.drawImage(assets.enemy, this.x, this.y, this.w, this.h);
            else {
              const grad = ctx.createLinearGradient(
                this.x,
                this.y,
                this.x + this.w,
                this.y + this.h,
              );
              grad.addColorStop(0, "#7fff7f");
              grad.addColorStop(1, "#1f7f1f");
              ctx.fillStyle = grad;
              ctx.fillRect(this.x, this.y, this.w, this.h);
            }
          }
        }

        class Boss {
          constructor(level) {
            this.w = 160;
            this.h = 64;
            this.x = (canvas.width / DPR - this.w) / 2;
            this.y = 40;
            this.hp = 10 + level * 6;
            this.maxHp = this.hp;
            this.dir = 1;
            this.cool = 1.2;
            this.dead = false;
          }
          update(dt) {
            this.x += this.dir * 60 * dt;
            if (this.x < 10) {
              this.x = 10;
              this.dir = 1;
            }
            if (this.x + this.w > canvas.width / DPR - 10) {
              this.x = canvas.width / DPR - this.w - 10;
              this.dir = -1;
            }
            this.cool -= dt;
            if (this.cool <= 0) {
              this.cool = 0.9;
              for (let i = -2; i <= 2; i++) {
                enemyBullets.push(
                  new Bullet(
                    this.x + this.w / 2 - 6,
                    this.y + this.h,
                    180 + i * 40,
                    "#ff7777",
                  ),
                );
              }
              beep(300 + Math.random() * 400, 0.08, "sawtooth", 0.06);
              state.shake = 6;
            }
          }
          draw() {
            ctx.fillStyle = "#7f3f3f";
            ctx.fillRect(this.x, this.y, this.w, this.h);
            const barW = this.w;
            const pct = Math.max(0, this.hp / this.maxHp);
            ctx.fillStyle = "#222";
            ctx.fillRect(this.x, this.y - 12, barW, 8);
            ctx.fillStyle = "#ff8a00";
            ctx.fillRect(this.x, this.y - 12, barW * pct, 8);
            ctx.fillStyle = "#fff";
            ctx.font = "12px monospace";
            ctx.textAlign = "center";
            ctx.fillText("BOSS", this.x + this.w / 2, this.y + this.h / 2 + 4);
          }
        }

        class PowerUp {
          constructor(x, y, type) {
            this.x = x;
            this.y = y;
            this.w = 18;
            this.h = 18;
            this.type = type;
            this.dead = false;
            this.vy = 80;
          }
          update(dt) {
            this.y += this.vy * dt;
            if (this.y > canvas.height / DPR + 20) this.dead = true;
          }
          draw() {
            ctx.save();
            let color = "#8af";
            if (this.type === "rapid") color = "#ff8";
            if (this.type === "shield") color = "#6ef";
            if (this.type === "life") color = "#8f8";
            ctx.fillStyle = color;
            ctx.fillRect(this.x, this.y, this.w, this.h);
            ctx.fillStyle = "#111";
            ctx.font = "10px monospace";
            ctx.textAlign = "center";
            ctx.fillText(
              this.type[0].toUpperCase(),
              this.x + this.w / 2,
              this.y + this.h / 1.4,
            );
            ctx.restore();
          }
        }

        class Explosion {
          constructor(x, y, scale = 1) {
            this.x = x;
            this.y = y;
            this.scale = scale;
            this.frame = 0;
            this.t = 0;
            this.frameTime = 0.06;
            this.dead = false;
          }
          update(dt) {
            this.t += dt;
            while (this.t > this.frameTime) {
              this.t -= this.frameTime;
              this.frame++;
              if (this.frame >= assets.explosionFrames.length) {
                this.dead = true;
                break;
              }
            }
          }
          draw() {
            if (this.dead) return;
            const img =
              assets.explosionFrames[
                Math.min(this.frame, assets.explosionFrames.length - 1)
              ];
            const size = (img._w || 64) * this.scale;
            const w = size;
            const h = size;
            ctx.drawImage(img, this.x - w / 2, this.y - h / 2, w, h);
          }
        }

        class FloatText {
          constructor(x, y, text, color = "#ffd27f") {
            this.x = x;
            this.y = y;
            this.text = text;
            this.color = color;
            this.life = 0.9;
          }
          update(dt) {
            this.y -= 30 * dt;
            this.life -= dt;
          }
          draw() {
            if (this.life <= 0) return;
            ctx.globalAlpha = Math.max(0, this.life / 0.9);
            ctx.fillStyle = this.color;
            ctx.font = "14px monospace";
            ctx.textAlign = "center";
            ctx.fillText(this.text, this.x, this.y);
            ctx.globalAlpha = 1;
          }
        }

        // ---------- arrays ----------
        let player,
          bullets = [],
          enemies = [],
          particles = [],
          enemyBullets = [],
          powerUps = [],
          floats = [],
          boss = null,
          explosions = [];

        function spawnEnemies(rows, cols, spacingX = 52, spacingY = 46) {
          enemies.length = 0;
          const startX = 60;
          const startY = 90;
          for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
              const kind = Math.random() < 0.12 ? 2 : r > rows - 2 ? 1 : 0;
              const e = new Enemy(
                startX + c * spacingX + (r % 2 ? 10 : 0),
                startY + r * spacingY,
                kind,
              );
              enemies.push(e);
            }
          }
        }
        function dropPower(x, y) {
          const p = Math.random();
          if (p < 0.12) {
            const types = ["triple", "rapid", "shield", "life"];
            powerUps.push(
              new PowerUp(
                x,
                y,
                types[Math.floor(Math.random() * types.length)],
              ),
            );
          }
        }

        function resetGame() {
          state.score = 0;
          state.lives = 3;
          state.level = 1;
          state.combo = 0;
          state.multiplier = 1;
          state.shake = 0;
          dom.score.textContent = 0;
          dom.lives.textContent = 3;
          dom.level.textContent = 1;
          dom.mult.textContent = "x1";
          player = new Player();
          bullets = [];
          enemyBullets = [];
          particles = [];
          powerUps = [];
          floats = [];
          boss = null;
          explosions = [];
          spawnEnemies(4, 10);
          state.estado = "JUGANDO";
        }

        function collide(a, b) {
          return (
            a.x < b.x + b.w &&
            a.x + a.w > b.x &&
            a.y < b.y + b.h &&
            a.y + a.h > b.y
          );
        }

        function explode(x, y, scale = 1) {
          explosions.push(new Explosion(x, y, scale));
          beep(260 + Math.random() * 600, 0.08, "sawtooth", 0.07);
          state.shake = Math.max(state.shake, 6);
        }

        // ---------- update/draw ----------
        let last = 0;
        let fps = 0;
        let fpsAcc = 0;
        let fpsCount = 0;
        function update(dt) {
          if (state.paused || state.estado !== "JUGANDO") return;
          if (state.comboTimer > 0) {
            state.comboTimer -= dt;
            if (state.comboTimer <= 0) {
              state.combo = 0;
              state.multiplier = 1;
              dom.mult.textContent = "x1";
            }
          }
          player.update(dt);
          bullets.forEach((b) => b.update(dt));
          enemyBullets.forEach((b) => b.update(dt));
          enemies.forEach((e) => e.update(dt));
          particles.forEach((p) => {
            p.life -= dt;
            p.x += p.vx * dt;
            p.y += p.vy * dt;
          });
          powerUps.forEach((p) => p.update(dt));
          floats.forEach((f) => f.update(dt));
          explosions.forEach((ex) => ex.update(dt));
          if (boss) boss.update(dt);

          bullets.forEach((b) => {
            enemies.forEach((e) => {
              if (!b.dead && !e.dead && collide(b, e)) {
                b.dead = true;
                e.hp--;
                if (e.hp <= 0) {
                  e.dead = true;
                  state.score += 10 * state.multiplier;
                  explode(e.x + e.w / 2, e.y + e.h / 2, 1.2);
                  dropPower(e.x, e.y);
                  floats.push(
                    new FloatText(
                      e.x + e.w / 2,
                      e.y,
                      "+" + 10 * state.multiplier,
                    ),
                  );
                  state.combo++;
                  state.comboTimer = 2.5;
                  state.multiplier = 1 + Math.floor(state.combo / 5);
                  dom.mult.textContent = "x" + state.multiplier;
                } else {
                  state.score += 4 * state.multiplier;
                  floats.push(
                    new FloatText(
                      e.x + e.w / 2,
                      e.y,
                      "+" + 4 * state.multiplier,
                      "#fff",
                    ),
                  );
                }
              }
            });
          });

          if (boss) {
            bullets.forEach((b) => {
              if (!b.dead && !boss.dead && collide(b, boss)) {
                b.dead = true;
                boss.hp--;
                state.score += 20 * state.multiplier;
                floats.push(new FloatText(boss.x + boss.w / 2, boss.y, "+20"));
                if (boss.hp <= 0) {
                  boss.dead = true;
                  explode(boss.x + boss.w / 2, boss.y + boss.h / 2, 2.2);
                  state.score += 200 * state.multiplier;
                  boss = null;
                }
              }
            });
          }

          enemyBullets.forEach((b) => {
            if (!b.dead && collide(b, player)) {
              b.dead = true;
              if (player.shield > 0) {
                player.shield -= 1;
                floats.push(
                  new FloatText(
                    player.x + player.w / 2,
                    player.y,
                    "ESCUDO",
                    "#6ef",
                  ),
                );
              } else {
                state.lives--;
                floats.push(
                  new FloatText(
                    player.x + player.w / 2,
                    player.y,
                    "-1 Vida",
                    "#ff7f7f",
                  ),
                );
                explode(player.x + player.w / 2, player.y + player.h / 2, 1.4);
                if (state.lives <= 0) {
                  state.estado = "GAMEOVER";
                  handleGameOver();
                }
              }
            }
          });

          enemies.forEach((e) => {
            if (e.y + e.h >= player.y) {
              state.estado = "GAMEOVER";
              handleGameOver();
            }
          });

          powerUps.forEach((p) => {
            if (!p.dead && collide(p, player)) {
              p.dead = true;
              applyPower(p.type);
              floats.push(
                new FloatText(
                  player.x + player.w / 2,
                  player.y - 20,
                  p.type.toUpperCase(),
                  "#8ff",
                ),
              );
            }
          });

          bullets = bullets.filter((b) => !b.dead);
          enemyBullets = enemyBullets.filter((b) => !b.dead);
          particles = particles.filter((p) => p.life > 0);
          powerUps = powerUps.filter((p) => !p.dead);
          floats = floats.filter((f) => f.life > 0);
          enemies = enemies.filter((e) => !e.dead);
          explosions = explosions.filter((ex) => !ex.dead);

          if (enemies.length) {
            let leftMost = Math.min(...enemies.map((e) => e.baseX - 20));
            let rightMost = Math.max(
              ...enemies.map(
                (e) => e.baseX + 20 + (enemies[0] ? enemies[0].w : 0),
              ),
            );
            if (leftMost <= 10 || rightMost >= canvas.width / DPR - 10) {
              enemies.forEach((e) => {
                e.y += 12;
                e.phase += 1.2;
                e.baseX += e.baseX < canvas.width / DPR / 2 ? -6 : 6;
              });
            }
          }

          if (!boss && enemies.length === 0) {
            if (state.level % 5 === 0) {
              boss = new Boss(state.level);
            } else {
              state.level++;
              dom.level.textContent = state.level;
              spawnEnemies(
                3 + Math.min(6, state.level),
                7 + Math.min(6, Math.floor(state.level / 2)),
              );
              player.cool = 0.2;
              beep(1100, 0.12, "triangle", 0.06);
            }
          }

          state.shake = Math.max(0, state.shake - 30 * dt);
          dom.score.textContent = state.score;
          dom.lives.textContent = state.lives;
          dom.high.textContent = state.high;
        }

        function applyPower(type) {
          if (type === "triple") {
            player.triple = true;
            setTimeout(() => (player.triple = false), 10000);
          }
          if (type === "rapid") {
            player.rapid = true;
            setTimeout(() => (player.rapid = false), 10000);
          }
          if (type === "shield") {
            player.shield = Math.max(player.shield, 2);
          }
          if (type === "life") {
            state.lives++;
            dom.lives.textContent = state.lives;
          }
        }

        function drawIntro() {
          ctx.fillStyle = "#fff";
          ctx.textAlign = "center";
          ctx.font = "24px monospace";
          ctx.fillText(
            "Toca / Haz click o ENTER para jugar",
            canvas.width / (2 * DPR),
            canvas.height / (2 * DPR),
          );
          ctx.font = "14px monospace";
          ctx.fillText(
            "Controles: ← → o A/D  —  SPACE para disparar  —  P pausar",
            canvas.width / (2 * DPR),
            canvas.height / (2 * DPR) + 30,
          );
        }

        function draw() {
          ctx.clearRect(0, 0, canvas.width / DPR, canvas.height / DPR);
          ctx.save();
          if (state.shake > 0) {
            const sx = (Math.random() - 0.5) * state.shake;
            const sy = (Math.random() - 0.5) * state.shake;
            ctx.translate(sx, sy);
          }
          for (let i = 0; i < 80; i++) {
            const x = (i * 47) % (canvas.width / DPR);
            ctx.fillStyle = "rgba(255,255,255," + (0.01 + (i % 6) / 120) + ")";
            ctx.fillRect(
              (x + i * 13) % (canvas.width / DPR),
              (i * 23) % (canvas.height / DPR),
              2,
              2,
            );
          }
          enemies.forEach((e) => e.draw());
          if (boss) boss.draw();
          bullets.forEach((b) => b.draw());
          enemyBullets.forEach((b) => b.draw());
          powerUps.forEach((p) => p.draw());
          particles.forEach((p) => {
            if (p.life > 0) {
              ctx.globalAlpha = Math.max(0, p.life);
              ctx.fillStyle = p.color;
              ctx.fillRect(p.x, p.y, 2, 2);
              ctx.globalAlpha = 1;
            }
          });
          explosions.forEach((ex) => ex.draw());
          floats.forEach((f) => f.draw());
          if (player) player.draw();
          if (state.estado === "INTRO") {
            drawIntro();
          }
          if (state.estado === "GAMEOVER") {
            ctx.fillStyle = "white";
            ctx.textAlign = "center";
            ctx.font = "36px monospace";
            ctx.fillText(
              "GAME OVER",
              canvas.width / (2 * DPR),
              canvas.height / (2 * DPR) - 20,
            );
            ctx.font = "18px monospace";
            ctx.fillText(
              "Puntos: " + state.score + "  —  ENTER para reiniciar",
              canvas.width / (2 * DPR),
              canvas.height / (2 * DPR) + 20,
            );
          }
          if (state.paused) {
            ctx.fillStyle = "rgba(0,0,0,0.45)";
            ctx.fillRect(0, 0, canvas.width / DPR, canvas.height / DPR);
            ctx.fillStyle = "white";
            ctx.textAlign = "center";
            ctx.font = "28px monospace";
            ctx.fillText(
              "PAUSADO",
              canvas.width / (2 * DPR),
              canvas.height / (2 * DPR),
            );
          }
          ctx.restore();
          if ($("#showFps").checked) {
            ctx.fillStyle = "#fff";
            ctx.font = "12px monospace";
            ctx.fillText("FPS: " + fps, 12, 14);
          }
        }

        function loop(ts) {
          if (!last) last = ts;
          const dt = Math.min(0.05, (ts - last) / 1000);
          last = ts;
          update(dt);
          draw();
          requestAnimationFrame(loop);
        }

        // ---------- input ----------
        window.addEventListener("keydown", (e) => {
          input.keys[e.keyCode] = true;
          if (
            (e.keyCode === 13 || e.keyCode === 32) &&
            state.estado !== "JUGANDO"
          ) {
            if (state.estado === "INTRO" || state.estado === "GAMEOVER")
              resetGame();
          }
          if (e.keyCode === KEY.P) {
            state.paused = !state.paused;
            $("#btnPause").textContent = state.paused
              ? "Continuar (P)"
              : "Pausar (P)";
          }
        });
        window.addEventListener("keyup", (e) => {
          input.keys[e.keyCode] = false;
        });
        canvas.addEventListener("click", () => {
          if (state.estado !== "JUGANDO") resetGame();
        });

        const leftBtn = $("#leftBtn"),
          rightBtn = $("#rightBtn"),
          shootBtn = $("#shootBtn");
        function bindTouch(el, key) {
          el.addEventListener("touchstart", (e) => {
            e.preventDefault();
            if (key === "left") input.touch.left = true;
            if (key === "right") input.touch.right = true;
            if (key === "shoot") input.touch.shoot = true;
          });
          el.addEventListener("touchend", (e) => {
            e.preventDefault();
            if (key === "left") input.touch.left = false;
            if (key === "right") input.touch.right = false;
            if (key === "shoot") input.touch.shoot = false;
          });
          el.addEventListener("mousedown", (e) => {
            if (key === "left") input.touch.left = true;
            if (key === "right") input.touch.right = true;
            if (key === "shoot") input.touch.shoot = true;
          });
          el.addEventListener("mouseup", (e) => {
            if (key === "left") input.touch.left = false;
            if (key === "right") input.touch.right = false;
            if (key === "shoot") input.touch.shoot = false;
          });
        }
        bindTouch(leftBtn, "left");
        bindTouch(rightBtn, "right");
        bindTouch(shootBtn, "shoot");

        // ---------- utils ----------
        function saveHigh() {
          if (state.score > state.high) {
            state.high = state.score;
            try {
              localStorage.setItem("naves_high", state.high);
            } catch (e) {}
            dom.high.textContent = state.high;
          }
        }

        function handleGameOver() {
          saveHigh();
          try {
            const name =
              prompt(
                "Game Over — ingresa tu nombre para el ranking (o deja vacío)",
              ) || "Anon";
            const lb = getLeaderboard();
            lb.push({ name: name.substring(0, 12), score: state.score });
            lb.sort((a, b) => b.score - a.score);
            saveLeaderboard(lb.slice(0, 10));
            renderLeaderboard();
          } catch (e) {}
        }

        $("#btnMute").addEventListener("click", () => {
          muted = !muted;
          $("#btnMute").textContent = muted ? "🔈" : "🔊";
          if (audioCtx && audioCtx.state === "suspended") audioCtx.resume();
          if (muted) {
            if (master) master.gain.value = 0;
          } else {
            if (master) master.gain.value = parseFloat($("#vol").value);
          }
        });
        $("#btnPause").addEventListener("click", () => {
          state.paused = !state.paused;
          $("#btnPause").textContent = state.paused
            ? "Continuar (P)"
            : "Pausar (P)";
        });
        $("#btnReset").addEventListener("click", () => {
          resetGame();
        });
        $("#btnFullscreen").addEventListener("click", () => {
          if (document.fullscreenElement) document.exitFullscreen();
          else document.documentElement.requestFullscreen();
        });

        // ---------- init: load sprites then start
        loadSprites().then(() => {
          // ensure audio graph volume reflects control
          try {
            if (master) master.gain.value = parseFloat($("#vol").value);
          } catch (e) {}
          state.estado = "INTRO";
          player = new Player();
          draw();
          requestAnimationFrame(loop);
        });
      })();