/* 윷놀이 규칙 엔진 — 화면과 무관한 순수 함수. 상태는 JSON으로 저장·공유된다. */
(function (root) {
  'use strict';

  // ---- 윷판 좌표 (viewBox 0~100) ----
  // 참먹이 O0 = 오른쪽 아래. 오른쪽 변을 올라가 모(O5), 위 변을 지나 뒷모(O10),
  // 왼쪽 변을 내려가 찌모(O15), 아래 변을 지나 다시 참먹이로.
  // A줄: 모(O5) → 방(C) → 찌모(O15). B줄: 뒷모(O10) → 방(C) → 참먹이(O0).
  const L = 8, R = 92, S = (R - L) / 5, D = (R - 50) / 3;
  const XY = {};
  for (let k = 0; k <= 5; k++) XY['O' + k] = [R, R - S * k];
  for (let k = 1; k <= 5; k++) XY['O' + (5 + k)] = [R - S * k, L];
  for (let k = 1; k <= 5; k++) XY['O' + (10 + k)] = [L, L + S * k];
  for (let k = 1; k <= 4; k++) XY['O' + (15 + k)] = [L + S * k, R];
  XY.A1 = [R - D, L + D]; XY.A2 = [R - 2 * D, L + 2 * D]; XY.C = [50, 50];
  XY.A3 = [L + 2 * D, R - 2 * D]; XY.A4 = [L + D, R - D];
  XY.B1 = [L + D, L + D]; XY.B2 = [L + 2 * D, L + 2 * D];
  XY.B3 = [R - 2 * D, R - 2 * D]; XY.B4 = [R - D, R - D];

  const BIG = { O0: '참먹이', O5: '모', O10: '뒷모', O15: '찌모', C: '방' };
  const NAME = { '-1': '빽도', 0: '낙', 1: '도', 2: '개', 3: '걸', 4: '윷', 5: '모' };
  // 힘(0~1)에 따른 낙 확률: 너무 세게 던지면 윷이 멍석 밖으로 나간다
  function nakChance(pw) { return pw == null ? 0 : pw >= 0.92 ? 0.6 : pw >= 0.8 ? 0.25 : 0; }
  const SOLO_COLORS = ['#e5484d', '#3e7bfa', '#f5b700', '#2fa36b', '#9b5de5', '#12a4b5'];
  const TEAM_NAMES = ['홍팀', '청팀', '황팀'];
  const TEAM_COLORS = ['#e5484d', '#3e7bfa', '#f5b700'];

  const clone = (o) => JSON.parse(JSON.stringify(o));

  // 한 칸 앞으로. isStart: 이번 이동의 첫걸음인지(지름길은 멈춘 자리에서만 꺾는다)
  function step(node, prev, isStart) {
    if (node === 'H') return 'O1';
    if (isStart) {
      if (node === 'O5') return 'A1';
      if (node === 'O10') return 'B1';
      if (node === 'C') return 'B3';
    }
    if (node === 'O0') return 'END';
    if (node[0] === 'O') { const n = +node.slice(1); return n === 19 ? 'O0' : 'O' + (n + 1); }
    switch (node) {
      case 'A1': return 'A2';
      case 'A2': return 'C';
      case 'C': return prev === 'B2' ? 'B3' : 'A3'; // 방을 지나칠 때는 오던 줄 그대로
      case 'A3': return 'A4';
      case 'A4': return 'O15';
      case 'B1': return 'B2';
      case 'B2': return 'C';
      case 'B3': return 'B4';
      case 'B4': return 'O0';
    }
    return 'END';
  }

  function backDefault(pos) {
    if (pos[0] === 'O') { const n = +pos.slice(1); return n === 0 ? 'O19' : 'O' + (n - 1); }
    return { A1: 'O5', A2: 'A1', C: 'A2', A3: 'C', A4: 'A3', B1: 'O10', B2: 'B1', B3: 'C', B4: 'B3' }[pos];
  }

  // pos에서 r만큼 이동. trail = 지나온 칸(빽도용). 결과 {dest, trail, path} 또는 null
  function walk(pos, trail, r, settings) {
    if (pos === 'D') return null;
    if (r < 0) {
      if (pos === 'H') return null;
      const t = trail.slice();
      const dest = t.length ? t.pop() : backDefault(pos);
      return { dest, trail: t, path: [dest] };
    }
    let cur = pos, prev = trail.length ? trail[trail.length - 1] : null;
    let t = trail.slice();
    const path = [];
    for (let i = 0; i < r; i++) {
      const nx = step(cur, prev, i === 0);
      if (nx === 'END') { path.push('END'); return { dest: 'END', trail: [], path }; }
      if (cur === 'H') t = ['O0']; else t.push(cur);
      prev = cur; cur = nx; path.push(nx);
    }
    if (settings && settings.exactGoal && cur === 'O0') { path.push('END'); return { dest: 'END', trail: [], path }; }
    return { dest: cur, trail: t.slice(-40), path };
  }

  function current(st) {
    const s = st.order[st.ti];
    const side = st.sides[s];
    const pi = side.members[st.mp[s] % side.members.length];
    return { s, pi, player: st.players[pi], side };
  }

  function usable(st, r) {
    const { s } = current(st);
    return st.pieces.some((p) => p.s === s && p.pos !== 'D' && (r > 0 || p.pos !== 'H'));
  }

  function log(st, msg) { st.log.push(msg); if (st.log.length > 10) st.log.splice(0, st.log.length - 10); }

  function nextTurn(st) {
    const s = st.order[st.ti];
    st.mp[s] = (st.mp[s] + 1) % st.sides[s].members.length;
    st.ti = (st.ti + 1) % st.order.length;
    st.tl = 1; st.pend = []; st.phase = 'throw';
  }

  // 이동 단계에서 쓸 수 있는 결과가 없으면 차례를 넘긴다
  function settle(st) {
    if (st.phase !== 'move') return;
    if (st.pend.some((r) => usable(st, r))) return;
    if (st.pend.length) log(st, '움직일 말이 없어 ' + st.pend.map((r) => NAME[r]).join('·') + '은(는) 넘어가요');
    if (st.tl > 0) { st.phase = 'throw'; st.pend = []; return; }
    nextTurn(st);
  }

  function newGame(cfg, rand) {
    rand = rand || Math.random;
    const ps = cfg.players.slice(0, 6);
    if (ps.length < 2) throw new Error('2명 이상 있어야 해요');
    const nPieces = Math.max(1, Math.min(4, cfg.pieces | 0 || 4));
    let sides = [];
    if (cfg.mode === 'team') {
      const n = Math.max(2, Math.min(3, cfg.teams | 0 || 2));
      for (let t = 0; t < n; t++) sides.push({ name: TEAM_NAMES[t], color: TEAM_COLORS[t], members: [] });
      ps.forEach((p, i) => {
        let t = cfg.teamOf ? cfg.teamOf[p.id] : undefined;
        if (!(t >= 0 && t < n)) t = i % n;
        sides[t].members.push(i);
      });
      sides = sides.filter((x) => x.members.length);
      if (sides.length < 2) throw new Error('팀이 둘 이상 있어야 해요');
    } else {
      ps.forEach((p, i) => sides.push({ name: p.name, color: SOLO_COLORS[i], members: [i], ch: p.ch ? String(p.ch).slice(0, 24) : null }));
    }
    const players = ps.map((p) => ({ id: String(p.id), name: String(p.name).slice(0, 12), side: -1, ch: p.ch ? String(p.ch).slice(0, 24) : null }));
    sides.forEach((x, si) => x.members.forEach((m) => { players[m].side = si; }));
    const pieces = [];
    sides.forEach((x, si) => { for (let k = 0; k < nPieces; k++) pieces.push({ s: si, pos: 'H', tr: [] }); });
    const order = sides.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    const st = {
      id: Date.now().toString(36) + Math.floor(rand() * 1e6).toString(36),
      settings: { mode: cfg.mode === 'team' ? 'team' : 'solo', pieces: nPieces, backdo: cfg.backdo !== false, exactGoal: !!cfg.exactGoal, nak: cfg.nak !== false },
      players, sides, pieces, order, ti: 0, mp: sides.map(() => 0),
      tl: 1, pend: [], phase: 'throw', last: null, lm: null, log: [], win: null, seq: 0,
    };
    log(st, '순서: ' + order.map((i) => sides[i].name).join(' → '));
    return st;
  }

  // pw: 던진 힘 0~1 (없으면 낙 없이 던짐)
  function throwSticks(st0, rand, pw) {
    rand = rand || Math.random;
    if (st0.phase !== 'throw' || st0.win != null) return st0;
    const st = clone(st0);
    const sticks = [0, 1, 2, 3].map(() => rand() < 0.5); // true = 배(평평한 면)가 위
    const cur = current(st);
    const power = typeof pw === 'number' ? Math.max(0, Math.min(1, pw)) : null;
    st.seq++;
    if (st.settings.nak !== false && rand() < nakChance(power)) {
      st.tl -= 1;
      st.last = { st: sticks, v: 0, nak: true, pw: power, by: cur.pi, seq: st.seq };
      log(st, cur.player.name + ': 낙! 윷이 멍석 밖으로 나갔어요');
      if (st.tl <= 0) { st.tl = 0; st.phase = 'move'; settle(st); }
      return st;
    }
    const n = sticks.filter(Boolean).length;
    let v = n === 0 ? 5 : n;
    if (n === 1 && sticks[0] && st.settings.backdo) v = -1;
    st.pend.push(v);
    if (v < 4) st.tl -= 1;
    st.last = { st: sticks, v, pw: power, by: cur.pi, seq: st.seq };
    log(st, cur.player.name + ': ' + NAME[v] + (v >= 4 ? '! 한 번 더' : ''));
    if (st.tl <= 0) { st.tl = 0; st.phase = 'move'; settle(st); }
    return st;
  }

  function legal(st, ri) {
    const r = st.pend[ri];
    if (r == null || st.phase !== 'move') return [];
    const { s } = current(st);
    const out = [], seen = new Set();
    st.pieces.forEach((p) => {
      if (p.s !== s || p.pos === 'D') return;
      if (seen.has(p.pos)) return;
      if (p.pos === 'H' && r < 0) return;
      seen.add(p.pos);
      const w = walk(p.pos, p.tr, r, st.settings);
      if (!w) return;
      const n = p.pos === 'H' ? 1 : st.pieces.filter((q) => q.s === s && q.pos === p.pos).length;
      out.push({ src: p.pos, dest: w.dest, path: w.path, n });
    });
    return out;
  }

  function move(st0, ri, src) {
    if (st0.phase !== 'move' || st0.win != null) return st0;
    const st = clone(st0);
    const r = st.pend[ri];
    if (r == null) return st0;
    const { s, player } = current(st);
    let movers;
    if (src === 'H') {
      const i = st.pieces.findIndex((p) => p.s === s && p.pos === 'H');
      movers = i >= 0 && r > 0 ? [i] : [];
    } else {
      movers = [];
      st.pieces.forEach((p, i) => { if (p.s === s && p.pos === src) movers.push(i); });
    }
    if (!movers.length) return st0;
    const w = walk(src, st.pieces[movers[0]].tr, r, st.settings);
    if (!w) return st0;
    st.pend.splice(ri, 1);
    let cap = 0;
    const capNames = new Set();
    let joined = 0;
    if (w.dest === 'END') {
      movers.forEach((i) => { st.pieces[i].pos = 'D'; st.pieces[i].tr = []; });
    } else {
      st.pieces.forEach((p) => {
        if (p.pos === w.dest && p.s !== s) { p.pos = 'H'; p.tr = []; cap++; capNames.add(st.sides[p.s].name); }
      });
      joined = st.pieces.filter((p) => p.s === s && p.pos === w.dest).length;
      movers.forEach((i) => { st.pieces[i].pos = w.dest; st.pieces[i].tr = w.trail.slice(); });
      st.pieces.forEach((p) => { if (p.s === s && p.pos === w.dest) p.tr = w.trail.slice(); });
    }
    st.seq++;
    st.lm = { path: [src].concat(w.path), s, cap: cap > 0, seq: st.seq };
    const cnt = movers.length > 1 ? '말 ' + movers.length + '개' : '말';
    if (w.dest === 'END') log(st, player.name + ': ' + cnt + ' 났어요!');
    else if (cap) log(st, player.name + ': ' + [...capNames].join('·') + ' 말 ' + cap + '개 잡았다! 한 번 더');
    else if (joined) log(st, player.name + ': ' + NAME[r] + '로 업었어요');
    if (st.pieces.filter((p) => p.s === s).every((p) => p.pos === 'D')) {
      st.win = s; st.phase = 'over';
      log(st, st.sides[s].name + ' 승리!');
      return st;
    }
    if (cap) { st.tl += 1; st.phase = 'throw'; } else settle(st);
    return st;
  }

  function skip(st0) {
    if (st0.win != null) return st0;
    const st = clone(st0);
    log(st, current(st).player.name + ' 차례를 넘겼어요');
    nextTurn(st);
    return st;
  }

  const api = { XY, BIG, NAME, nakChance, SOLO_COLORS, TEAM_NAMES, TEAM_COLORS, walk, step, newGame, throwSticks, legal, move, skip, current, usable };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.YutEngine = api;
})(typeof self !== 'undefined' ? self : this);
