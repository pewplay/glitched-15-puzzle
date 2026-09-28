/*
 * Glitched 15 Puzzle (originally "Glitched 15")
 * Original game by Sergey Chernykh (serglider) for js13kGames 2016, MIT License.
 * Rebuilt for PewPlay: responsive full-screen layout, HiDPI canvas, pointer/touch
 * controls (tap and swipe), live timer, move counter and best time.
 */
(function () {
  'use strict';

  var STORAGE_PREFIX = 'glitched-15-puzzle:';
  var COLORS = {
    bg: '#91AA9D',
    tile: '#193441',
    hover: '#3E606F',
    soft: '#D1DBBD',
    light: '#FCFFF5'
  };
  var NUMBER_FONT = 'Georgia, "Times New Roman", serif';
  var SLIDE_MS = 160;
  var GLITCH_CHANCE = 0.1;

  /* ------------------------------------------------------------------ */
  /* Puzzle logic (ported from the original game.js)                     */
  /* ------------------------------------------------------------------ */

  function Puzzle() {
    // pos[n] = { col, row } for every tile n (1..15) and the hole (0)
    this.pos = {};
  }

  Puzzle.prototype.init = function (layout) {
    var numbers = layout || shuffledNumbers();
    this.pos = {};
    for (var i = 0; i < 16; i++) {
      this.pos[numbers[i]] = { col: i % 4, row: Math.floor(i / 4) };
    }
  };

  Puzzle.prototype.tileAt = function (col, row) {
    for (var n = 1; n <= 15; n++) {
      var p = this.pos[n];
      if (p.col === col && p.row === row) return n;
    }
    return 0;
  };

  Puzzle.prototype.inLine = function (n) {
    var p = this.pos[n], hole = this.pos[0];
    return p.col === hole.col || p.row === hole.row;
  };

  // Direction in which tile n would slide towards the hole (or null).
  Puzzle.prototype.directionOf = function (n) {
    var p = this.pos[n], hole = this.pos[0];
    if (p.col === hole.col) return hole.row > p.row ? 'down' : 'up';
    if (p.row === hole.row) return hole.col > p.col ? 'right' : 'left';
    return null;
  };

  // Slide tile n and every tile between it and the hole (click/tap).
  Puzzle.prototype.slideTile = function (n) {
    var dir = this.directionOf(n);
    if (!dir) return null;
    var hole = this.pos[0], p = this.pos[n];
    var moved = [];
    var axis = (dir === 'up' || dir === 'down') ? 'row' : 'col';
    var other = axis === 'row' ? 'col' : 'row';
    var step = (dir === 'down' || dir === 'right') ? 1 : -1;
    var from = Math.min(p[axis], hole[axis]), to = Math.max(p[axis], hole[axis]);
    for (var k = 1; k <= 15; k++) {
      var t = this.pos[k];
      if (t[other] === hole[other] && t[axis] >= from && t[axis] <= to) moved.push(k);
    }
    moved.forEach(function (k) { this.pos[k][axis] += step; }, this);
    hole[axis] = p[axis] - step;
    return moved;
  };

  // Keyboard/swipe move: slide the tile next to the hole in direction dir,
  // or (full = true) the whole row/column on that side of the hole.
  Puzzle.prototype.move = function (dir, full) {
    var hole = this.pos[0];
    var col = hole.col, row = hole.row;
    var d = { up: [0, 1], down: [0, -1], left: [1, 0], right: [-1, 0] }[dir];
    var c = col + d[0], r = row + d[1];
    if (c < 0 || c > 3 || r < 0 || r > 3) return null;
    if (full) {
      // farthest tile in that direction
      while (c + d[0] >= 0 && c + d[0] <= 3 && r + d[1] >= 0 && r + d[1] <= 3) {
        c += d[0];
        r += d[1];
      }
    }
    return this.slideTile(this.tileAt(c, r));
  };

  Puzzle.prototype.isSolved = function () {
    for (var n = 1; n <= 15; n++) {
      var p = this.pos[n];
      if (p.col !== (n - 1) % 4 || p.row !== Math.floor((n - 1) / 4)) return false;
    }
    return true;
  };

  function shuffledNumbers() {
    var nums;
    do {
      var pool = [];
      for (var i = 1; i <= 15; i++) pool.push(i);
      for (var j = pool.length - 1; j > 0; j--) {
        var k = Math.floor(Math.random() * (j + 1));
        var tmp = pool[j]; pool[j] = pool[k]; pool[k] = tmp;
      }
      // With the hole in the last cell the puzzle is solvable only when the
      // number of inversions is even; swapping the first two tiles fixes parity.
      var inversions = 0;
      for (var a = 0; a < 15; a++) {
        for (var b = a + 1; b < 15; b++) if (pool[a] > pool[b]) inversions++;
      }
      if (inversions % 2) { var t = pool[0]; pool[0] = pool[1]; pool[1] = t; }
      nums = pool.concat(0);
    } while (isSolvedLayout(nums));
    return nums;
  }

  function isSolvedLayout(nums) {
    for (var i = 0; i < 15; i++) if (nums[i] !== i + 1) return false;
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* Storage (every key is prefixed with the game id)                    */
  /* ------------------------------------------------------------------ */

  function load(key) {
    try { return window.localStorage.getItem(STORAGE_PREFIX + key); } catch (e) { return null; }
  }
  function save(key, value) {
    try { window.localStorage.setItem(STORAGE_PREFIX + key, String(value)); } catch (e) { /* ignore */ }
  }

  /* ------------------------------------------------------------------ */
  /* State                                                               */
  /* ------------------------------------------------------------------ */

  var canvas = document.getElementById('board');
  var ctx = canvas.getContext('2d');
  var hud = document.getElementById('hud');
  var help = document.getElementById('help');
  var elTime = document.getElementById('time');
  var elMoves = document.getElementById('moves');
  var elBest = document.getElementById('best');
  var btnNew = document.getElementById('btn-new');
  var btnHelp = document.getElementById('btn-help');
  var btnClose = document.getElementById('btn-close');

  var puzzle = new Puzzle();
  var view = { w: 0, h: 0, dpr: 1 };
  var board = { x: 0, y: 0, size: 0, gap: 0, tile: 0 };
  var sprites = {};            // n -> { x, y, fx, fy, t0 } in grid units
  var hovered = 0;
  var moves = 0;
  var solved = false;
  var solvedAt = 0;
  var newBest = false;
  var pendingSolve = false;
  var glitch = null;           // { t0, speed } while the board is glitching
  var rafId = 0;
  var justMoved = false;       // a move finished animating -> maybe glitch/solve

  // Timer: counts only while the page is visible and the help is closed.
  var clock = { running: false, elapsed: 0, since: 0 };
  var best = parseInt(load('best'), 10) || 0;

  function clockNow() {
    return clock.elapsed + (clock.running ? performance.now() - clock.since : 0);
  }
  function clockStart() {
    if (!clock.running) { clock.running = true; clock.since = performance.now(); }
  }
  function clockPause() {
    if (clock.running) { clock.elapsed += performance.now() - clock.since; clock.running = false; }
  }
  var clockStarted = false;    // the clock starts with the first move
  function clockShouldRun() {
    return clockStarted && !solved && !document.hidden && help.hidden;
  }
  function syncClock() {
    if (clockShouldRun()) clockStart(); else clockPause();
  }

  function formatTime(ms) {
    var s = Math.floor(ms / 1000);
    var h = Math.floor(s / 3600);
    var m = Math.floor(s / 60) % 60;
    var sec = s % 60;
    var mm = (m < 10 ? '0' : '') + m, ss = (sec < 10 ? '0' : '') + sec;
    return h ? h + ':' + mm + ':' + ss : mm + ':' + ss;
  }

  /* ------------------------------------------------------------------ */
  /* Game flow                                                           */
  /* ------------------------------------------------------------------ */

  function newGame(layout) {
    puzzle.init(layout);
    sprites = {};
    for (var n = 1; n <= 15; n++) {
      var p = puzzle.pos[n];
      sprites[n] = { x: p.col, y: p.row, fx: p.col, fy: p.row, t0: 0 };
    }
    moves = 0;
    solved = false;
    pendingSolve = false;
    newBest = false;
    glitch = null;
    hovered = 0;
    clock.running = false;
    clock.elapsed = 0;
    clockStarted = false;
    btnNew.classList.remove('pulse');
    updateHud();
    requestRender();
  }

  function applyMove(moved) {
    if (!moved || !moved.length) return;
    var now = performance.now();
    moved.forEach(function (n) {
      var s = sprites[n], p = puzzle.pos[n];
      s.fx = s.x; s.fy = s.y;        // animate from wherever it is now
      s.tx = p.col; s.ty = p.row;
      s.t0 = now;
    });
    moves++;
    justMoved = true;              // lets the render loop run post-move logic
    clockStarted = true;
    if (puzzle.isSolved()) pendingSolve = true;
    syncClock();
    updateHud();
    requestRender();
  }

  function canPlay() {
    return !solved && !pendingSolve && !glitch && help.hidden;
  }

  function slideTile(n) {
    if (canPlay() && n) applyMove(puzzle.slideTile(n));
  }

  function moveDir(dir, full) {
    if (canPlay()) applyMove(puzzle.move(dir, full));
  }

  function onAnimationsDone() {
    if (pendingSolve) {
      pendingSolve = false;
      solved = true;
      solvedAt = performance.now();
      clockPause();
      var total = clock.elapsed;
      newBest = !best || total < best;
      if (newBest) { best = Math.round(total); save('best', best); }
      btnNew.classList.add('pulse');
      updateHud();
    } else if (!solved && Math.random() < GLITCH_CHANCE) {
      startGlitch();
    }
  }

  // The "unfixed bug": the whole board spins around once, input is blocked.
  function startGlitch() {
    var dir = Math.random() > 0.5 ? 1 : -1;
    // original: 0.2..0.5 radians per frame at 60 fps
    glitch = { t0: performance.now(), speed: dir * (0.2 + Math.random() * 0.3) * 60 / 1000 };
    hovered = 0;
    requestRender();
  }

  function updateHud() {
    elTime.textContent = formatTime(clockNow());
    elMoves.textContent = String(moves);
    elBest.textContent = best ? formatTime(best) : '--:--';
  }

  /* ------------------------------------------------------------------ */
  /* Layout                                                              */
  /* ------------------------------------------------------------------ */

  function layout() {
    var w = window.innerWidth, h = window.innerHeight;
    var dpr = Math.min(window.devicePixelRatio || 1, 3);
    view.w = w; view.h = h; view.dpr = dpr;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);

    var m = Math.round(Math.max(12, Math.min(w, h) * 0.04));
    var size;
    var landscape = w > h * 1.05;

    hud.className = 'hud ' + (landscape ? 'side' : 'top');
    hud.style.width = '';

    if (landscape) {
      var hudW = hud.offsetWidth;
      var gap = Math.max(m, 16);
      size = Math.min(h - 2 * m, w - hudW - gap - 2 * m);
      var left = Math.round((w - (hudW + gap + size)) / 2);
      board.x = left + hudW + gap;
      board.y = Math.round((h - size) / 2);
      hud.style.left = left + 'px';
      hud.style.top = Math.max(m, Math.round((h - hud.offsetHeight) / 2)) + 'px';
    } else {
      hud.style.width = Math.min(w - 2 * m, 640) + 'px';
      var hudH = hud.offsetHeight;
      size = Math.min(w - 2 * m, h - hudH - 3 * m);
      hud.style.width = Math.max(size, Math.min(w - 2 * m, 300)) + 'px';
      hudH = hud.offsetHeight;
      var top = Math.round((h - (hudH + m + size)) / 2);
      hud.style.left = Math.round((w - hud.offsetWidth) / 2) + 'px';
      hud.style.top = top + 'px';
      board.x = Math.round((w - size) / 2);
      board.y = top + hudH + m;
    }

    // Same proportions as the original: 4 tiles of 10 units + 5 gaps of 1 unit.
    board.size = Math.max(100, size);
    board.gap = board.size / 45;
    board.tile = board.gap * 10;
    requestRender();
  }

  /* ------------------------------------------------------------------ */
  /* Rendering                                                           */
  /* ------------------------------------------------------------------ */

  function requestRender() {
    if (!rafId) rafId = requestAnimationFrame(render);
  }

  function ease(t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }

  function roundRect(x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function render() {
    rafId = 0;
    var now = performance.now();
    var animating = false;

    // advance tile animations
    for (var n = 1; n <= 15; n++) {
      var s = sprites[n];
      if (s.t0) {
        var t = Math.min(1, (now - s.t0) / SLIDE_MS);
        var k = ease(t);
        s.x = s.fx + (s.tx - s.fx) * k;
        s.y = s.fy + (s.ty - s.fy) * k;
        if (t >= 1) { s.x = s.tx; s.y = s.ty; s.t0 = 0; } else animating = true;
      }
    }

    var angle = 0;
    if (glitch) {
      angle = (now - glitch.t0) * glitch.speed;
      if (Math.abs(angle) >= Math.PI * 2) { angle = 0; glitch = null; }
    }

    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.clearRect(0, 0, view.w, view.h);

    var cx = board.x + board.size / 2, cy = board.y + board.size / 2;
    ctx.save();
    if (angle) {
      ctx.translate(cx, cy);
      ctx.rotate(angle);
      ctx.translate(-cx, -cy);
    }
    drawTiles();
    ctx.restore();
    if (solved) drawSolved();

    if (animating || glitch) {
      requestRender();
    } else if (pendingSolve || justMoved) {
      justMoved = false;
      onAnimationsDone();
      requestRender();
    }
  }
  var justMoved = false;

  function drawTiles() {
    var g = board.gap, ts = board.tile;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 ' + Math.round(ts / 2) + 'px ' + NUMBER_FONT;
    ctx.lineWidth = Math.max(1, ts / 60);
    ctx.lineJoin = 'round';
    for (var n = 1; n <= 15; n++) {
      var s = sprites[n];
      var x = board.x + g + s.x * (ts + g);
      var y = board.y + g + s.y * (ts + g);
      roundRect(x, y, ts, ts, g);
      ctx.fillStyle = solved ? COLORS.light : (n === hovered ? COLORS.hover : COLORS.tile);
      ctx.fill();
      ctx.strokeStyle = COLORS.bg;
      ctx.strokeText(String(n), x + ts / 2, y + ts / 2 + ts * 0.03);
    }
  }

  // Win screen: the board darkens and the final time is cut out of it,
  // just like the original.
  function drawSolved() {
    var b = board, size = b.size, cx = b.x + size / 2, cy = b.y + size / 2;
    // let the finished light board show for a moment, then fade the overlay in
    var fade = Math.max(0, Math.min(1, (performance.now() - solvedAt - 450) / 450));
    if (fade < 1) requestRender();
    if (!fade) return;
    ctx.save();
    ctx.globalAlpha = fade;
    ctx.save();
    ctx.globalAlpha = 0.9 * fade;
    ctx.fillStyle = COLORS.tile;
    roundRect(b.x, b.y, size, size, b.gap * 1.5);
    ctx.fill();
    ctx.restore();

    var text = formatTime(clock.elapsed);
    var fs = size / (text.length > 5 ? 6 : 4.6);
    ctx.font = '700 ' + Math.round(fs) + 'px ' + NUMBER_FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillText(text, cx, cy - size * 0.04);
    ctx.restore();
    ctx.lineWidth = Math.max(1, size / 300);
    ctx.strokeStyle = COLORS.tile;
    ctx.strokeText(text, cx, cy - size * 0.04);

    var small = Math.max(14, Math.round(size / 18));
    ctx.font = '700 ' + small + 'px ' + NUMBER_FONT;
    ctx.fillStyle = COLORS.light;
    ctx.fillText('Solved!', cx, b.y + size * 0.2);
    ctx.fillStyle = COLORS.soft;
    ctx.font = '700 ' + Math.round(small * 0.8) + 'px ' + NUMBER_FONT;
    ctx.fillText(moves + (moves === 1 ? ' move' : ' moves') + (newBest ? '  •  New best time!' : ''),
      cx, cy + size * 0.14);
    ctx.fillStyle = COLORS.soft;
    ctx.font = '700 ' + Math.round(small * 0.72) + 'px ' + NUMBER_FONT;
    ctx.fillText('Tap or press Space to play again', cx, b.y + size * 0.82);
    ctx.restore();
  }

  /* ------------------------------------------------------------------ */
  /* Input                                                               */
  /* ------------------------------------------------------------------ */

  // Tile under a screen point, using the logical grid.
  function tileAtPoint(px, py) {
    var g = board.gap, ts = board.tile;
    var col = Math.floor((px - board.x - g / 2) / (ts + g));
    var row = Math.floor((py - board.y - g / 2) / (ts + g));
    if (col < 0 || col > 3 || row < 0 || row > 3) return 0;
    return puzzle.tileAt(col, row);
  }

  function onBoard(px, py) {
    return px >= board.x && px <= board.x + board.size && py >= board.y && py <= board.y + board.size;
  }

  var pointer = null;

  canvas.addEventListener('pointerdown', function (e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    pointer = { id: e.pointerId, x: e.clientX, y: e.clientY };
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  });

  canvas.addEventListener('pointerup', function (e) {
    if (!pointer || pointer.id !== e.pointerId) return;
    var start = pointer;
    pointer = null;
    var dx = e.clientX - start.x, dy = e.clientY - start.y;
    var dist = Math.sqrt(dx * dx + dy * dy);

    if (solved) {
      if (performance.now() - solvedAt > 900) newGame();
      return;
    }
    if (!canPlay()) return;

    var n = onBoard(start.x, start.y) ? tileAtPoint(start.x, start.y) : 0;
    if (dist < Math.max(10, board.tile * 0.25)) {
      // tap / click
      if (n) slideTile(n);
      return;
    }
    // swipe
    var dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
    if (n && puzzle.inLine(n)) {
      if (puzzle.directionOf(n) === dir) slideTile(n);
    } else {
      moveDir(dir, false);
    }
  });

  canvas.addEventListener('pointercancel', function () { pointer = null; });

  canvas.addEventListener('pointermove', function (e) {
    if (e.pointerType !== 'mouse') return;
    var n = 0;
    if (canPlay() && onBoard(e.clientX, e.clientY)) {
      n = tileAtPoint(e.clientX, e.clientY);
      if (n && !puzzle.inLine(n)) n = 0;
    }
    canvas.style.cursor = n || solved ? 'pointer' : 'default';
    if (n !== hovered) { hovered = n; requestRender(); }
  });

  canvas.addEventListener('pointerleave', function () {
    if (hovered) { hovered = 0; requestRender(); }
  });

  document.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  var KEYS = {
    ArrowUp: ['up', false], ArrowDown: ['down', false],
    ArrowLeft: ['left', false], ArrowRight: ['right', false],
    KeyW: ['up', true], KeyS: ['down', true], KeyA: ['left', true], KeyD: ['right', true]
  };

  window.addEventListener('keydown', function (e) {
    if (e.code === 'Escape') { toggleHelp(); e.preventDefault(); return; }
    if (e.code === 'Space') {
      e.preventDefault();
      if (!e.repeat) { if (!help.hidden) toggleHelp(false); newGame(); }
      return;
    }
    var k = KEYS[e.code];
    if (k) {
      e.preventDefault();
      if (hovered) hovered = 0;
      moveDir(k[0], k[1]);
    }
  });

  function toggleHelp(show) {
    if (typeof show !== 'boolean') show = help.hidden;
    help.hidden = !show;
    if (show) btnClose.focus(); else btnHelp.blur();
    syncClock();
  }

  btnNew.addEventListener('click', function () { btnNew.blur(); newGame(); });
  btnHelp.addEventListener('click', function () { toggleHelp(true); });
  btnClose.addEventListener('click', function () { toggleHelp(false); });
  help.addEventListener('click', function (e) { if (e.target === help) toggleHelp(false); });

  document.addEventListener('visibilitychange', syncClock);
  window.addEventListener('resize', layout);
  window.addEventListener('orientationchange', function () { setTimeout(layout, 120); });
  if (window.ResizeObserver) new ResizeObserver(function () { layout(); }).observe(document.documentElement);

  setInterval(function () { if (clock.running) updateHud(); }, 250);

  // Tiny hook used to stage store screenshots; also handy for testing.
  window.glitched15 = {
    newGame: newGame,
    glitch: function () { if (canPlay()) startGlitch(); },
    slide: slideTile
  };

  newGame();
  layout();
})();
