/* Glitched 15 Puzzle — original PewPlay sliding puzzle.
   Fifteen patterned data shards on a bright, buggy 4x4 memory bank:
   slide them into order 1-15 while periodic glitches shake the board
   and slide tiles by themselves. Glitch slides are always legal moves,
   so every board stays solvable. Zero bars: mode top-left, home count
   big top-centre with the glitch timer underneath, red fullscreen
   top-right (also in the menu). Graphics/sounds generated from code. */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var PREFIX = 'glitched-15-puzzle:';
  var store = {
    get: function (k, d) {
      try { var v = localStorage.getItem(PREFIX + k); return v === null ? d : JSON.parse(v); }
      catch (e) { return d; }
    },
    set: function (k, v) { try { localStorage.setItem(PREFIX + k, JSON.stringify(v)); } catch (e) {} }
  };

  var MODES = {
    calm:    { label: 'Calm',    scramble: 36,  glitchMin: 34, glitchMax: 48, glitchSlides: 0, undos: Infinity, mult: 1 },
    classic: { label: 'Classic', scramble: 85,  glitchMin: 23, glitchMax: 35, glitchSlides: 2, undos: 5,        mult: 1 },
    surge:   { label: 'Surge',   scramble: 135, glitchMin: 15, glitchMax: 23, glitchSlides: 3, undos: 2,        mult: 1.5 }
  };
  var SOLVED = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 0];
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var mode = store.get('mode', 'classic');
  if (!MODES[mode]) mode = 'classic';
  var soundOn = store.get('sound', true);

  var board = SOLVED.slice();
  var moves = 0, seconds = 0, started = false, playing = false, paused = false, over = false;
  var frozen = false;               // true while a glitch is running
  var undoStack = [], undosLeft = 0;
  var glitchIn = 0, glitchSpan = 1, glitches = 0;
  var lastTick = 0, timer = null;
  var tileEls = {};                 // value -> button

  /* ---------- sound (WebAudio, from code) ---------- */
  var AC = null;
  function beep(freq, dur, type, vol, slideTo) {
    if (!soundOn) return;
    try {
      AC = AC || new (window.AudioContext || window.webkitAudioContext)();
      if (AC.state === 'suspended') AC.resume();
      var o = AC.createOscillator(), g = AC.createGain(), t = AC.currentTime;
      o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
      g.gain.setValueAtTime(vol || 0.12, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(g); g.connect(AC.destination); o.start(t); o.stop(t + dur + 0.02);
    } catch (e) {}
  }
  function sndSlide(home) { beep(home ? 880 : 420, 0.09, 'triangle', 0.1, home ? 1180 : 330); }
  function sndBad() { beep(140, 0.14, 'square', 0.06, 90); }
  function sndGlitch() { beep(90, 0.5, 'sawtooth', 0.1, 1400); beep(1500, 0.4, 'square', 0.04, 120); }
  function sndWin() { [523, 659, 784, 1046].forEach(function (f, i) { setTimeout(function () { beep(f, 0.22, 'triangle', 0.12); }, i * 120); }); }

  /* ---------- board logic ---------- */
  function gapIndex() { return board.indexOf(0); }
  function rowOf(i) { return Math.floor(i / 4); }
  function colOf(i) { return i % 4; }
  function homeCount() {
    var n = 0;
    for (var i = 0; i < 15; i++) if (board[i] === i + 1) n++;
    return n;
  }
  function isSolved() { return homeCount() === 15 && board[15] === 0; }
  function manhattan() {
    var s = 0;
    for (var i = 0; i < 16; i++) {
      var v = board[i]; if (!v) continue;
      s += Math.abs(rowOf(i) - rowOf(v - 1)) + Math.abs(colOf(i) - colOf(v - 1));
    }
    return s;
  }
  /* Slide the tile at index i (and everything between it and the gap).
     Returns how many tiles moved, 0 if not in the gap's row/column. */
  function slideAt(i) {
    var g = gapIndex();
    if (i === g) return 0;
    var step = 0;
    if (rowOf(i) === rowOf(g)) step = i < g ? 1 : -1;
    else if (colOf(i) === colOf(g)) step = i < g ? 4 : -4;
    else return 0;
    var count = 0, j = g;
    while (j !== i) { board[j] = board[j - step]; j -= step; count++; }
    board[i] = 0;
    return count;
  }
  function neighbours(g) {
    var out = [];
    if (rowOf(g) > 0) out.push(g - 4);
    if (rowOf(g) < 3) out.push(g + 4);
    if (colOf(g) > 0) out.push(g - 1);
    if (colOf(g) < 3) out.push(g + 1);
    return out;
  }
  /* Scramble with random legal slides: always solvable by construction. */
  function scramble(n) {
    board = SOLVED.slice();
    var prevGap = -1, guard = 0;
    do {
      board = SOLVED.slice(); prevGap = -1;
      for (var k = 0; k < n; k++) {
        var g = gapIndex();
        var opts = neighbours(g).filter(function (i) { return i !== prevGap; });
        var pick = opts[Math.floor(Math.random() * opts.length)];
        prevGap = g;
        slideAt(pick);
      }
      guard++;
    } while ((isSolved() || manhattan() < n / 4) && guard < 60);
  }

  /* ---------- rendering ---------- */
  function buildBoard() {
    var el = $('board');
    el.innerHTML = '';
    tileEls = {};
    for (var s = 0; s < 16; s++) {
      var slot = document.createElement('div');
      slot.className = 'slot';
      slot.style.transform = 'translate(' + colOf(s) * 100 + '%,' + rowOf(s) * 100 + '%)';
      slot.textContent = s < 15 ? String(s + 1) : '★';
      el.appendChild(slot);
    }
    for (var v = 1; v <= 15; v++) {
      (function (value) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'tile g' + Math.floor((value - 1) / 4);
        b.dataset.value = value;
        b.innerHTML = '<span class="tile-face"><span class="num">' + value + '</span><span class="check" aria-hidden="true">✓</span></span>';
        b.addEventListener('click', function () { onTileTap(value); });
        el.appendChild(b);
        tileEls[value] = b;
      })(v);
    }
    render();
  }
  function render() {
    for (var i = 0; i < 16; i++) {
      var v = board[i];
      if (!v) continue;
      var el = tileEls[v];
      el.style.transform = 'translate(' + colOf(i) * 100 + '%,' + rowOf(i) * 100 + '%)';
      var home = v === i + 1;
      el.classList.toggle('home', home);
      el.setAttribute('aria-label', 'Tile ' + v + ', row ' + (rowOf(i) + 1) + ' column ' + (colOf(i) + 1) + (home ? ', home' : ''));
    }
    $('stat-moves').textContent = moves;
    $('stat-home').textContent = homeCount() + '/15';
    $('stat-time').textContent = fmtTime(seconds);
    $('undo-count').textContent = undosLeft === Infinity ? '(∞)' : '(' + undosLeft + ')';
    $('btn-undo').disabled = !playing || over || frozen || undoStack.length === 0 || undosLeft <= 0;
    renderGlitch();
  }
  function renderGlitch() {
    var stat = document.querySelector('.glitch-stat');
    if (!started || over) {
      $('stat-glitch').textContent = over ? '—' : 'ready';
      $('glitch-fill').style.transform = 'scaleX(1)';
      stat.classList.remove('warn');
      return;
    }
    $('stat-glitch').textContent = Math.ceil(glitchIn) + 's';
    $('glitch-fill').style.transform = 'scaleX(' + Math.max(0, Math.min(1, glitchIn / glitchSpan)) + ')';
    stat.classList.toggle('warn', glitchIn <= 3.05);
  }
  function fmtTime(s) {
    s = Math.floor(s);
    return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2);
  }
  function say(msg) { $('live').textContent = msg; }
  var bannerTimer = null;
  function banner(text, ms) {
    var b = $('banner');
    b.textContent = text;
    b.classList.add('show');
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(function () { b.classList.remove('show'); }, ms || 900);
  }

  /* ---------- game flow ---------- */
  function armGlitch() {
    var cfg = MODES[mode];
    glitchSpan = cfg.glitchMin + Math.random() * (cfg.glitchMax - cfg.glitchMin);
    glitchIn = glitchSpan;
  }
  function newGame() {
    var cfg = MODES[mode];
    scramble(cfg.scramble);
    moves = 0; seconds = 0; started = false; over = false; paused = false; frozen = false;
    undoStack = []; undosLeft = cfg.undos; glitches = 0;
    armGlitch();
    playing = true;
    $('start').classList.add('hidden');
    $('play').classList.remove('hidden');
    $('hud-mode').classList.remove('hidden');
    $('scoreboard').classList.remove('hidden');
    syncHudMode();
    $('overlay').classList.add('hidden');
    $('board').classList.remove('glitching', 'peek');
    buildBoard();
    say('New ' + cfg.label + ' board. Slide the tiles into order from 1 to 15.');
    startTimer();
  }
  function startTimer() {
    stopTimer();
    lastTick = Date.now();
    timer = setInterval(tick, 200);
  }
  function stopTimer() { if (timer) { clearInterval(timer); timer = null; } }
  function tick() {
    var now = Date.now(), dt = (now - lastTick) / 1000;
    lastTick = now;
    if (!playing || paused || over || !started) return;
    seconds += dt;
    if (!frozen) {
      glitchIn -= dt;
      if (glitchIn <= 0) { runGlitch(); return; }
    }
    $('stat-time').textContent = fmtTime(seconds);
    renderGlitch();
  }

  function playerSlide(index) {
    if (!playing || paused || over || frozen) return false;
    var before = board.slice();
    var homeBefore = homeCount();
    var n = slideAt(index);
    if (!n) return false;
    undoStack.push(before);
    if (undoStack.length > 200) undoStack.shift();
    moves++;
    if (!started) { started = true; armGlitch(); }
    sndSlide(homeCount() > homeBefore);
    render();
    if (isSolved()) win();
    return true;
  }
  function onTileTap(value) {
    if (!playing || paused || over || frozen) return;
    var i = board.indexOf(value);
    if (!playerSlide(i)) {
      var el = tileEls[value];
      el.classList.remove('wiggle');
      void el.offsetWidth;
      el.classList.add('wiggle');
      sndBad();
      say('Tile ' + value + ' cannot slide: it is not in the gap row or column.');
    }
  }
  /* Arrow/WASD: slide one tile in that direction into the gap. */
  function slideDirection(dx, dy) {
    var g = gapIndex();
    var r = rowOf(g) - dy, c = colOf(g) - dx;
    if (r < 0 || r > 3 || c < 0 || c > 3) { sndBad(); return; }
    playerSlide(r * 4 + c);
  }
  function undo() {
    if (!playing || paused || over || frozen || !undoStack.length || undosLeft <= 0) return;
    board = undoStack.pop();
    if (undosLeft !== Infinity) undosLeft--;
    moves = Math.max(0, moves - 1);
    beep(520, 0.09, 'triangle', 0.09, 380);
    render();
    say('Undone. ' + (undosLeft === Infinity ? 'Unlimited undos.' : undosLeft + ' undos left.'));
  }

  /* ---------- the glitch ---------- */
  function runGlitch() {
    var cfg = MODES[mode];
    frozen = true;
    glitches++;
    $('board').classList.add('glitching');
    banner('⚡ GLITCH ⚡', reduced ? 500 : 950);
    sndGlitch();
    say(cfg.glitchSlides
      ? 'Glitch! The board shakes and slides ' + cfg.glitchSlides + ' tiles by itself.'
      : 'Glitch! The board only flickers in Calm mode.');
    render();
    var slides = cfg.glitchSlides, done = 0, prevGap = -1;
    function step() {
      if (done >= slides) { finish(); return; }
      var g = gapIndex();
      var opts = neighbours(g).filter(function (i) { return i !== prevGap; });
      var pick = opts[Math.floor(Math.random() * opts.length)];
      prevGap = g;
      slideAt(pick);
      done++;
      beep(200 + done * 160, 0.08, 'square', 0.05);
      render();
      setTimeout(step, reduced ? 60 : 190);
    }
    function finish() {
      setTimeout(function () {
        $('board').classList.remove('glitching');
        frozen = false;
        armGlitch();
        render();
        if (!over && isSolved()) win();
      }, reduced ? 80 : 260);
    }
    setTimeout(step, reduced ? 120 : 420);
  }

  function score() {
    var cfg = MODES[mode];
    return Math.max(150, Math.round((2600 - moves * 5 - seconds * 4) * cfg.mult)) + glitches * 25;
  }
  function win() {
    over = true;
    sndWin();
    banner('★ SOLVED ★', 1400);
    var sc = score();
    var best = store.get('best-' + mode, null);
    var isBest = !best || sc > best.score;
    if (isBest) store.set('best-' + mode, { score: sc, moves: moves, time: Math.floor(seconds) });
    say('Solved in ' + fmtTime(seconds) + ' with ' + moves + ' moves. Score ' + sc + '.');
    setTimeout(function () {
      showPanel('Memory bank restored', 'Solved!',
        'You ordered all fifteen shards in <strong>' + fmtTime(seconds) + '</strong> with <strong>' + moves +
        ' moves</strong>, riding <strong>' + glitches + (glitches === 1 ? ' glitch' : ' glitches') + '</strong> on ' +
        MODES[mode].label + '. Score: <strong>' + sc + '</strong>' +
        (isBest ? ' — a new best for this mode!' : ' (best: ' + best.score + ').'),
        'Play again', function () { newGame(); });
    }, reduced ? 150 : 900);
    render();
    updateRecord();
  }

  /* ---------- panels / menu ---------- */
  var primaryAction = null;
  function showPanel(eyebrow, title, html, primaryLabel, action) {
    $('ov-title').textContent = eyebrow;
    $('ov-name').textContent = title;
    $('ov-text').innerHTML = html;
    $('ov-primary').textContent = primaryLabel;
    primaryAction = action;
    $('overlay').classList.remove('hidden');
    $('ov-primary').focus();
  }
  function pauseGame() {
    if (!playing || over || paused) return;
    paused = true;
    showPanel('Paused', 'Board frozen',
      'Time <strong>' + fmtTime(seconds) + '</strong> · Moves <strong>' + moves + '</strong> · Home <strong>' +
      homeCount() + '/15</strong> · Glitches ridden <strong>' + glitches + '</strong>.<br>The glitch timer is paused too.',
      'Resume', function () { paused = false; $('overlay').classList.add('hidden'); });
  }
  function toMenu() {
    playing = false; paused = false;
    stopTimer();
    $('overlay').classList.add('hidden');
    $('play').classList.add('hidden');
    $('hud-mode').classList.add('hidden');
    $('scoreboard').classList.add('hidden');
    $('start').classList.remove('hidden');
    updateRecord();
  }
  function updateRecord() {
    var parts = [];
    Object.keys(MODES).forEach(function (m) {
      var b = store.get('best-' + m, null);
      if (b) parts.push(MODES[m].label + ' best ' + b.score + ' (' + fmtTime(b.time) + ', ' + b.moves + ' moves)');
    });
    $('record').textContent = parts.length ? '🏆 ' + parts.join(' · ') : 'No solved boards yet — your best scores will live here.';
  }

  /* ---------- input ---------- */
  var MODE_SUB = {
    calm: 'Glitches only flicker · ∞ undo',
    classic: 'Glitches slide 2 tiles · 5 undos',
    surge: 'Glitches slide 3 tiles · 2 undos · 1.5×'
  };
  function syncHudMode() {
    $('hud-mode-name').textContent = MODES[mode].label + (mode === 'surge' ? ' ×1.5' : '');
    $('hud-mode-sub').textContent = MODE_SUB[mode];
  }
  function setMode(m) {
    mode = m;
    store.set('mode', m);
    document.querySelectorAll('.pp-seg button').forEach(function (b) {
      var on = b.dataset.mode === m;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  document.querySelectorAll('.pp-seg button').forEach(function (b) {
    b.addEventListener('click', function () { setMode(b.dataset.mode); beep(660, 0.06, 'triangle', 0.07); });
  });
  $('btn-play').addEventListener('click', newGame);
  $('btn-new').addEventListener('click', function () { if (playing) newGame(); });
  $('btn-undo').addEventListener('click', undo);
  $('btn-pause').addEventListener('click', function () {
    if (paused) { paused = false; $('overlay').classList.add('hidden'); }
    else pauseGame();
  });
  $('ov-primary').addEventListener('click', function () { if (primaryAction) primaryAction(); });
  $('ov-secondary').addEventListener('click', toMenu);

  function setSound(on) {
    soundOn = on;
    store.set('sound', on);
    $('btn-sound').setAttribute('aria-pressed', on ? 'true' : 'false');
    $('btn-sound').setAttribute('aria-label', on ? 'Sound on' : 'Sound off');
  }
  $('btn-sound').addEventListener('click', function () { setSound(!soundOn); if (soundOn) beep(760, 0.08, 'triangle', 0.09); });

  function setPeek(on) {
    $('board').classList.toggle('peek', on);
    $('btn-peek').setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  var peekBtn = $('btn-peek');
  peekBtn.addEventListener('pointerdown', function (e) { e.preventDefault(); setPeek(true); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (ev) {
    peekBtn.addEventListener(ev, function () { setPeek(false); });
  });

  /* Swipe on a tile toward the gap slides it (multi-tile included). */
  var swipe = null;
  $('board').addEventListener('pointerdown', function (e) {
    var t = e.target.closest ? e.target.closest('.tile') : null;
    swipe = t ? { value: +t.dataset.value, x: e.clientX, y: e.clientY } : null;
  });
  $('board').addEventListener('pointerup', function (e) {
    if (!swipe) return;
    var dx = e.clientX - swipe.x, dy = e.clientY - swipe.y, value = swipe.value;
    swipe = null;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 26) return; // plain tap: click handles it
    var i = board.indexOf(value), g = gapIndex();
    var towardX = Math.sign(colOf(g) - colOf(i)), towardY = Math.sign(rowOf(g) - rowOf(i));
    var horiz = Math.abs(dx) >= Math.abs(dy);
    if ((horiz && towardX === Math.sign(dx) && rowOf(i) === rowOf(g)) ||
        (!horiz && towardY === Math.sign(dy) && colOf(i) === colOf(g))) {
      playerSlide(i);
      e.preventDefault();
    }
  });

  document.addEventListener('keydown', function (e) {
    var k = e.key;
    if (k === 'm' || k === 'M') { setSound(!soundOn); return; }
    if (!playing) return;
    if (k === 'Escape' && fsElement()) return; /* Esc leaves fullscreen, no pause */
    if (k === 'Escape' || k === 'p' || k === 'P') {
      if (paused) { paused = false; $('overlay').classList.add('hidden'); }
      else pauseGame();
      return;
    }
    if (paused || over) return;
    var dirs = {
      ArrowLeft: [-1, 0], a: [-1, 0], A: [-1, 0],
      ArrowRight: [1, 0], d: [1, 0], D: [1, 0],
      ArrowUp: [0, -1], w: [0, -1], W: [0, -1],
      ArrowDown: [0, 1], s: [0, 1], S: [0, 1]
    };
    if (dirs[k]) { e.preventDefault(); slideDirection(dirs[k][0], dirs[k][1]); }
    else if (k === 'u' || k === 'U') undo();
    else if (k === 'h' || k === 'H') setPeek(true);
    else if (k === 'n' || k === 'N') newGame();
  });
  document.addEventListener('keyup', function (e) {
    if (e.key === 'h' || e.key === 'H') setPeek(false);
  });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && playing && started && !over && !paused) pauseGame();
  });


  /* ---------- fullscreen: red button in-game, also in the menu ----------
     iPhone Safari has no element fullscreen: button hidden. If the
     request is refused (iframe without allowfullscreen) it hides too. */
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  var btnFs = $('btn-fullscreen');
  function syncFs() { btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  btnFs.addEventListener('click', function () {
    try {
      var pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        var el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(function () { btnFs.classList.add('hidden'); });
      btnFs.blur();
    } catch (err) { btnFs.classList.add('hidden'); }
  });

  /* ---------- boot + test hooks ---------- */
  setMode(mode);
  setSound(soundOn);
  updateRecord();
  buildBoard();

  window.Glitched15 = {
    state: function () {
      return {
        board: board.slice(), moves: moves, seconds: Math.floor(seconds), started: started,
        playing: playing, paused: paused, over: over, frozen: frozen, mode: mode,
        home: homeCount(), glitches: glitches, glitchIn: Math.round(glitchIn * 10) / 10,
        undosLeft: undosLeft === Infinity ? 'inf' : undosLeft, undoDepth: undoStack.length,
        manhattan: manhattan(), solved: isSolved()
      };
    },
    setBoard: function (arr) { board = arr.slice(); buildBoard(); },
    tap: function (value) { onTileTap(value); },
    glitchNow: function () { if (playing && started && !frozen && !over) runGlitch(); },
    arrange: function (scene) {
      mode = scene === 'surge' ? 'surge' : 'classic';
      setMode(mode);
      newGame();
      if (scene === 'glitch') {
        board = [1, 2, 7, 4, 5, 6, 3, 8, 9, 14, 11, 12, 13, 10, 0, 15];
        moves = 57; seconds = 96; started = true; glitches = 2; glitchIn = 0.4; glitchSpan = 30;
        buildBoard(); render();
        $('board').classList.add('glitching');
        banner('⚡ GLITCH ⚡', 4000);
      } else if (scene === 'peek') {
        board = [5, 1, 2, 4, 9, 6, 3, 8, 13, 10, 7, 12, 0, 14, 11, 15];
        moves = 23; seconds = 41; started = true; glitchIn = 18; glitchSpan = 30;
        buildBoard(); render();
        setPeek(true);
      } else {
        board = [1, 2, 3, 4, 5, 10, 7, 8, 9, 6, 11, 12, 13, 14, 0, 15];
        moves = 42; seconds = 83; started = true; glitches = 1; glitchIn = 9; glitchSpan = 30;
        buildBoard(); render();
      }
    }
  };
})();
