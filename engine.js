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
  // 실제 윷: 네 가락을 같이 던졌을 때 등이 나온 비율 0.421 (김·허 1995, 1,120회, 오창혁 2010 재인용)
  // → 가락마다 배(평평한 면)가 나올 확률 0.579. 도 17.3% · 개 35.7% · 걸 32.7% · 윷 11.2% · 모 3.1%
  const P_FLAT = 0.579;
  // 힘(0~1)이 셀수록 낙도 잘 나고, 낙이 아니면 윷·모도 잘 나온다
  function nakChance(pw) {
    if (pw == null || pw < 0.6) return 0;
    if (pw < 0.8) return (pw - 0.6) / 0.2 * 0.12;
    if (pw < 0.92) return 0.12 + (pw - 0.8) / 0.12 * 0.23;
    return Math.min(0.6, 0.35 + (pw - 0.92) / 0.08 * 0.25);
  }
  function bigBonus(pw) { return pw == null || pw <= 0.5 ? 0 : 0.3 * Math.pow((Math.min(1, pw) - 0.5) / 0.5, 1.5); }
  const SOLO_COLORS = ['#e5484d', '#3e7bfa', '#f5b700', '#2fa36b', '#9b5de5', '#12a4b5'];
  const TEAM_NAMES = ['홍팀', '청팀', '황팀'];
  const TEAM_COLORS = ['#e5484d', '#3e7bfa', '#f5b700'];

  const clone = (o) => JSON.parse(JSON.stringify(o));

  // ---- 캐릭터 능력 ----
  const ABIL = {
    taewon: { name: '햇빛 정수리', desc: '세게 던져도 낙이 덜 나와요. 낙 위험이 없으면 도가 25% 확률로 걸이 돼요.' },
    seoyoung: { name: '짐승 괴력', desc: '약하게 던져도 윷·모 보너스가 있고, 세게 던지면 조금 더 커져요.' },
    soyun: { name: '두 얼굴', desc: '빽도로 앞으로 1칸 갈 수도 있어요. 빽도를 끄면 빽도가 나올 때마다 걸로 바뀌어요.' },
    jinyoung: { name: '긴 코', desc: '참먹이에 딱 서도 나요. 모두 이 규칙을 쓰면 참먹이 한 칸 전부터 나요.' },
    gyeongmin: { name: '질긴 감자', desc: '한 판에 팀당 한 번, 잡힌 말 1개를 뒤로 물려 살려요. 출발 후 첫 두 칸에서는 발동하지 않아요.' },
    hanna: { name: '데굴데굴', desc: '한 판에 한 번, 도·개·걸로 새 말을 꺼낼 때 1칸 더 갈 수 있어요.' },
    yeppi: { name: '살금살금', desc: '한 판에 한 번, 판 위의 말을 걸 대신 개로 옮길 수 있어요.' },
  };
  const TUNE = { nakReduction: 0.35, nakCap: 0.025, safeDo: 0.25, bigMin: 0.012, bigMax: 0.018 };
  const abilOf = (st, pi) => (st.settings.ability && st.players[pi] ? st.players[pi].ch : null);

  // 회수는 이동한 사람별로 관리한다. 보호만 팀 전체가 공유한다.
  function usesLeft(st, pi) {
    const s = st.players[pi].side;
    switch (abilOf(st, pi)) {
      case 'gyeongmin': return Math.min(1, st.saves?.[s] || 0);
      case 'hanna': return st.rollByPlayer?.[pi] ?? Math.min(1, st.rolls?.[s] || 0);
      case 'yeppi': return st.sneak?.[pi] || 0;
      default: return null;
    }
  }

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
  // ab: 움직이는 사람의 능력 (hanna: 새 말 +1칸, jinyoung: 참먹이에 서도 남)
  function walk(pos, trail, r, settings, ab) {
    if (pos === 'D' || pos === 'X') return null;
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
    if (ab === 'jinyoung' && settings?.exactGoal && (cur === 'O19' || cur === 'B4')) {
      path.push('O0', 'END'); return { dest: 'END', trail: [], path, longNose: true };
    }
    if ((settings?.exactGoal || ab === 'jinyoung') && cur === 'O0') {
      path.push('END');
      if (!settings?.exactGoal) return { dest: 'END', trail: [], path, longNose: true };
      return { dest: 'END', trail: [], path };
    }
    return { dest: cur, trail: t.slice(-40), path };
  }

  // 편 s에서 지금 던질 사람(나간 사람은 건너뜀)
  function memberAt(st, s) {
    const m = st.sides[s].members;
    for (let k = 0; k < m.length; k++) {
      const i = (st.mp[s] + k) % m.length;
      if (!st.players[m[i]].out) return { idx: i, pi: m[i] };
    }
    const i = st.mp[s] % m.length;
    return { idx: i, pi: m[i] };
  }
  function current(st) {
    const s = st.order[st.ti];
    const side = st.sides[s];
    const { pi } = memberAt(st, s);
    return { s, pi, player: st.players[pi], side };
  }

  function usable(st, r) {
    const { s, pi } = current(st);
    const two = r < 0 && abilOf(st, pi) === 'soyun'; // 두 얼굴: 빽도를 앞으로도 쓸 수 있음
    return st.pieces.some((p) => p.s === s && p.pos !== 'D' && p.pos !== 'X' && (r > 0 || p.pos !== 'H' || two));
  }

  function log(st, msg) { st.log.push(msg); if (st.log.length > 10) st.log.splice(0, st.log.length - 10); }

  function nextTurn(st) {
    const s = st.order[st.ti];
    st.mp[s] = (memberAt(st, s).idx + 1) % st.sides[s].members.length;
    for (let k = 1; k <= st.order.length; k++) {
      const t = (st.ti + k) % st.order.length;
      if (!st.sides[st.order[t]].out) { st.ti = t; break; }
    }
    st.tl = 1; st.pend = []; st.phase = 'throw';
  }

  // 누가 나가면 그 사람만 빼고 계속. 편에 남은 사람이 없으면 그 편 말은 판에서 치운다
  function leave(st0, pid) {
    if (st0.win != null) return st0;
    const pi = st0.players.findIndex((p) => p.id === pid);
    if (pi < 0 || st0.players[pi].out) return st0;
    const st = clone(st0);
    const wasCurrent = current(st).pi === pi;
    const s = st.players[pi].side;
    st.players[pi].out = true;
    if (abilOf(st, pi) === 'gyeongmin' && st.saves &&
        !st.sides[s].members.some((m) => !st.players[m].out && abilOf(st, m) === 'gyeongmin')) st.saves[s] = 0;
    if (st.sides[s].members.every((m) => st.players[m].out)) {
      st.sides[s].out = true;
      st.pieces.forEach((p) => { if (p.s === s && p.pos !== 'D') { p.pos = 'X'; p.tr = []; } });
    }
    st.seq++;
    log(st, st.players[pi].name + ' 나감 — 빼고 계속해요');
    const alive = st.order.filter((x) => !st.sides[x].out);
    if (alive.length <= 1) {
      st.win = alive.length ? alive[0] : s; st.phase = 'over';
      log(st, st.sides[st.win].name + ' 승리! (남은 편)');
      return st;
    }
    if (wasCurrent) nextTurn(st);
    return st;
  }

  // 이동 단계에서 쓸 수 있는 결과가 없으면 차례를 넘긴다
  function settle(st) {
    if (st.phase !== 'move') return;
    if (st.pend.some((r) => usable(st, r))) return;
    if (st.pend.length) log(st, '움직일 말이 없어 ' + st.pend.map((r) => NAME[r]).join('·') + '은(는) 넘어가요');
    if (st.tl > 0) { st.phase = 'throw'; st.pend = []; return; }
    nextTurn(st);
  }

  // 순서 정하기: 편마다 윷을 한 번씩 던져 큰 값부터. 같으면 그 사람들끼리 다시 던진다
  function orderRoll(rand, backdo) {
    const sticks = [0, 1, 2, 3].map(() => rand() < P_FLAT);
    const n = sticks.filter(Boolean).length;
    let v = n === 0 ? 5 : n;
    if (n === 1 && sticks[0] && backdo) v = -1;
    return v;
  }
  function decideOrder(n, rand, backdo) {
    const rolls = Array.from({ length: n }, () => []);
    const solve = (grp, depth) => {
      grp.forEach((s) => rolls[s].push(orderRoll(rand, backdo)));
      const last = (s) => rolls[s][rolls[s].length - 1];
      const vals = [...new Set(grp.map(last))].sort((a, b) => b - a);
      const groups = vals.map((v) => grp.filter((s) => last(s) === v)); // 다시 던지기 전에 먼저 묶어 둔다
      const out = [];
      groups.forEach((tie) => out.push(...(tie.length > 1 && depth < 6 ? solve(tie, depth + 1) : tie)));
      return out;
    };
    return { order: solve(Array.from({ length: n }, (_, i) => i), 0), rolls };
  }
  // 남은 칸 수: 지금 자리에서 기본 길(모서리에 서 있으면 지름길)로 나갈 때까지
  function remain(p) {
    if (p.pos === 'D') return 0;
    if (p.pos === 'X') return 99;
    let cur = p.pos, prev = p.tr && p.tr.length ? p.tr[p.tr.length - 1] : null;
    for (let k = 1; k <= 60; k++) {
      const nx = step(cur, prev, k === 1);
      if (nx === 'END') return k;
      prev = cur; cur = nx;
    }
    return 60;
  }
  // 순위: 이긴 편 1등, 나머지는 난 말이 많은 순 → 남은 칸이 적은 순, 나간 편은 맨 뒤
  function rank(st) {
    const rows = st.sides.map((sd, s) => {
      const ps = st.pieces.filter((p) => p.s === s);
      return { s, done: ps.filter((p) => p.pos === 'D').length, total: ps.length, left: sd.out ? 0 : ps.reduce((a, p) => a + remain(p), 0), out: !!sd.out, win: s === st.win };
    });
    const key = (r) => [r.win ? 0 : 1, r.out ? 1 : 0, -r.done, r.left];
    const cmp = (a, b) => { const x = key(a), y = key(b); for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
    rows.sort(cmp);
    rows.forEach((r, i) => { r.place = i > 0 && cmp(rows[i - 1], r) === 0 ? rows[i - 1].place : i + 1; });
    return rows;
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
    // 능력 모드: 능력 있는 캐릭터를 안 고른 사람은 무작위로 받는다
    if (cfg.ability) {
      const ids = Object.keys(ABIL);
      players.forEach((p) => { if (!ABIL[p.ch]) p.ch = ids[Math.floor(rand() * ids.length)]; });
      if (cfg.mode !== 'team') sides.forEach((x, si) => { x.ch = players[si].ch; });
    }
    sides.forEach((x, si) => x.members.forEach((m) => { players[m].side = si; }));
    const pieces = [];
    sides.forEach((x, si) => { for (let k = 0; k < nPieces; k++) pieces.push({ s: si, pos: 'H', tr: [] }); });
    const dec = decideOrder(sides.length, rand, cfg.backdo !== false);
    const order = dec.order;
    const st = {
      id: Date.now().toString(36) + Math.floor(rand() * 1e6).toString(36),
      settings: { mode: cfg.mode === 'team' ? 'team' : 'solo', pieces: nPieces, backdo: cfg.backdo !== false, exactGoal: !!cfg.exactGoal, nak: cfg.nak !== false, ability: !!cfg.ability,
        timer: [0, 30, 60].includes(cfg.timer) ? cfg.timer : 30 }, // 한 번 던지기·옮기기 제한시간(초), 0 = 없음
      players, sides, pieces, order, ti: 0, mp: sides.map(() => 0),
      // 중복 선택해도 팀 보호는 한 번, 직접 쓰는 이동 능력은 각자 한 번.
      saves: sides.map((x) => cfg.ability && x.members.some((m) => players[m].ch === 'gyeongmin') ? 1 : 0),
      sneak: players.map((p) => cfg.ability && p.ch === 'yeppi' ? 1 : 0),
      rollByPlayer: players.map((p) => cfg.ability && p.ch === 'hanna' ? 1 : 0),
      tl: 1, pend: [], phase: 'throw', last: null, lm: null, log: [], win: null, seq: 0,
      ordr: dec.rolls, made: Date.now(),
      tt: Date.now() + (cfg.ability ? 6000 : 4000), // 지금 차례가 시작된 시각 (첫 판은 순서 정하기 보는 시간만큼 늦게)
    };
    log(st, '순서 정하기: ' + order.map((i) => sides[i].name + ' ' + dec.rolls[i].map((v) => NAME[v]).join('→')).join(', '));
    log(st, '순서: ' + order.map((i) => sides[i].name).join(' → '));
    return st;
  }

  // pw: 던진 힘 0~1 (없으면 낙 없이 던짐)
  function throwSticks(st0, rand, pw) {
    rand = rand || Math.random;
    if (st0.phase !== 'throw' || st0.win != null) return st0;
    const st = clone(st0);
    let sticks = [0, 1, 2, 3].map(() => rand() < P_FLAT); // true = 배(평평한 면)가 위
    const cur = current(st);
    const power = typeof pw === 'number' ? Math.max(0, Math.min(1, pw)) : null;
    const risky = st.settings.nak !== false; // 낙을 끄면 세기는 모양만 바뀐다
    const ab = abilOf(st, cur.pi);
    const risk = risky ? nakChance(power) : 0;
    const nakP = ab === 'taewon' ? risk - Math.min(risk * TUNE.nakReduction, TUNE.nakCap * (1 - risk)) : risk;
    const baseBig = risky ? bigBonus(power) : 0;
    const bigP = ab === 'seoyoung' ? baseBig + Math.min(TUNE.bigMax, TUNE.bigMin + baseBig * 0.06) : baseBig;
    const nakRoll = risky ? rand() : 1;
    let triggered = nakRoll < risk && nakRoll >= nakP;
    st.seq++;
    if (nakRoll < nakP) {
      st.tl -= 1;
      st.last = { st: sticks, v: 0, nak: true, pw: power, by: cur.pi, seq: st.seq };
      log(st, cur.player.name + ': 낙! 윷이 멍석 밖으로 나갔어요');
      if (st.tl <= 0) { st.tl = 0; st.phase = 'move'; settle(st); }
      return st;
    }
    const bigRoll = risky || bigP > 0 ? rand() : 1;
    if (bigRoll < bigP) {
      if (bigRoll >= baseBig && !sticks.every((x) => x === sticks[0])) triggered = true;
      const yut = rand() < 0.6;
      sticks = [yut, yut, yut, yut]; // 윷 = 넷 다 배, 모 = 넷 다 등
    }
    const n = sticks.filter(Boolean).length;
    let v = n === 0 ? 5 : n;
    if (n === 1 && sticks[0] && st.settings.backdo) v = -1;
    if (v === 1 && ((ab === 'taewon' && risk === 0 && rand() < TUNE.safeDo) ||
        (ab === 'soyun' && !st.settings.backdo && sticks[0]))) {
      v = 3; sticks = [true, true, true, false]; triggered = true;
    }
    st.pend.push(v);
    if (v < 4) st.tl -= 1;
    st.last = { st: sticks, v, pw: power, by: cur.pi, seq: st.seq };
    log(st, cur.player.name + ': ' + (triggered ? ABIL[ab].name + '! ' : '') + NAME[v] + (v >= 4 ? '! 한 번 더' : ''));
    if (st.tl <= 0) { st.tl = 0; st.phase = 'move'; settle(st); }
    return st;
  }

  // 선택지: {src, dest, path, n, alt} — alt: 능력으로 바꾼 이동
  //   +1은 두 얼굴 또는 데굴데굴, -1은 살금살금.
  function legal(st, ri) {
    const r = st.pend[ri];
    if (r == null || st.phase !== 'move') return [];
    const { s, pi } = current(st);
    const ab = abilOf(st, pi);
    const two = r < 0 && ab === 'soyun';
    const out = [], seen = new Set();
    st.pieces.forEach((p) => {
      if (p.s !== s || p.pos === 'D' || p.pos === 'X') return;
      if (seen.has(p.pos)) return;
      if (p.pos === 'H' && r < 0 && !two) return;
      seen.add(p.pos);
      const n = p.pos === 'H' ? 1 : st.pieces.filter((q) => q.s === s && q.pos === p.pos).length;
      const w = walk(p.pos, p.tr, r, st.settings, ab);
      if (w) out.push({ src: p.pos, dest: w.dest, path: w.path, n, alt: 0 });
      if (two) { const f = walk(p.pos, p.tr, 1, st.settings, ab); if (f) out.push({ src: p.pos, dest: f.dest, path: f.path, n, alt: 1 }); }
      if (ab === 'yeppi' && r === 3 && p.pos !== 'H' && w && w.dest !== 'END' && usesLeft(st, pi)) {
        const f = walk(p.pos, p.tr, r - 1, st.settings, ab);
        if (f) out.push({ src: p.pos, dest: f.dest, path: f.path, n, alt: -1 });
      }
      if (ab === 'hanna' && p.pos === 'H' && r > 0 && r <= 3 && usesLeft(st, pi)) {
        const f = walk('H', [], r + 1, st.settings, ab);
        out.push({ src: 'H', dest: f.dest, path: f.path, n, alt: 1 });
      }
    });
    return out;
  }

  // 출발점 O0은 결승 칸이기도 하므로 보호로 그 칸까지 거슬러 올라가면 안 된다.
  function potatoBack(st, victims, from, movers) {
    let t = st.pieces[victims[0]].tr.slice(), node = from;
    for (let k = 1; k <= 40; k++) {
      const cand = t.length ? t.pop() : (node === 'O0' ? 'H' : backDefault(node));
      if (!cand || cand === 'H' || cand === 'O0' || cand === 'O1') return null;
      node = cand;
      const vs = st.pieces[victims[0]].s;
      if (!st.pieces.some((p, i) => p.pos === cand && p.s !== vs && !movers.includes(i))) return { node: cand, trail: t };
    }
    return null;
  }

  function move(st0, ri, src, alt) {
    if (st0.phase !== 'move' || st0.win != null) return st0;
    const st = clone(st0);
    const r0 = st.pend[ri];
    if (r0 == null) return st0;
    const { s, pi, player } = current(st);
    const ab = abilOf(st, pi);
    let r = r0;
    if (alt) {
      if (!legal(st, ri).some((o) => o.src === src && o.alt === alt)) return st0;
      r = r0 < 0 ? 1 : r0 + alt;
      if (ab === 'yeppi') st.sneak[pi] = 0;
      if (ab === 'hanna') {
        if (st.rollByPlayer) st.rollByPlayer[pi] = 0;
        else st.rolls[s] = 0; // 이전 버전에서 시작한 방
      }
    }
    let movers;
    if (src === 'H') {
      const i = st.pieces.findIndex((p) => p.s === s && p.pos === 'H');
      movers = i >= 0 && r > 0 ? [i] : [];
    } else {
      movers = [];
      st.pieces.forEach((p, i) => { if (p.s === s && p.pos === src) movers.push(i); });
    }
    if (!movers.length) return st0;
    const w = walk(src, st.pieces[movers[0]].tr, r, st.settings, ab);
    if (!w) return st0;
    st.pend.splice(ri, 1);
    let cap = 0;
    const capNames = new Set(), vics = [];
    let joined = 0;
    const notes = [];
    if (r0 < 0 && r > 0) notes.push('두 얼굴! 빽도를 앞으로 썼어요');
    if (r0 > 0 && r < r0) notes.push('살금살금! ' + NAME[r0] + '에서 1칸 덜 갔어요');
    if (r0 > 0 && r > r0) notes.push(`데굴데굴! ${r - r0}칸 더 굴렀어요`);
    if (w.longNose) notes.push(st.settings.exactGoal ? '긴 코! 참먹이 한 칸 전에서 났어요' : '긴 코! 참먹이에서 바로 났어요');
    if (w.dest === 'END') {
      movers.forEach((i) => { st.pieces[i].pos = 'D'; st.pieces[i].tr = []; });
    } else {
      const bySide = {};
      st.pieces.forEach((p, i) => { if (p.pos === w.dest && p.s !== s) (bySide[p.s] = bySide[p.s] || []).push(i); });
      Object.keys(bySide).forEach((vs) => {
        const vic = bySide[vs];
        cap += vic.length; capNames.add(st.sides[vs].name);
        const back = st.saves && st.saves[vs] > 0 ? potatoBack(st, vic, w.dest, movers) : null;
        vics.push({ s: +vs, n: vic.length, to: back ? back.node : 'H' });
        if (back) {
          st.saves[vs] = 0;
          vic.forEach((i, k) => { st.pieces[i].pos = k === 0 ? back.node : 'H'; st.pieces[i].tr = k === 0 ? back.trail : []; });
          notes.push(`질긴 감자! ${st.sides[vs].name} 말 1개만 뒤로 물려 살렸어요`);
        } else vic.forEach((i) => { st.pieces[i].pos = 'H'; st.pieces[i].tr = []; });
      });
      joined = st.pieces.filter((p) => p.s === s && p.pos === w.dest).length;
      movers.forEach((i) => { st.pieces[i].pos = w.dest; st.pieces[i].tr = w.trail.slice(); });
      st.pieces.forEach((p) => { if (p.s === s && p.pos === w.dest) p.tr = w.trail.slice(); });
    }
    st.seq++;
    st.lm = { path: [src].concat(w.path), s, cap: cap > 0, seq: st.seq, n: movers.length, dest: w.dest, vic: vics };
    const cnt = movers.length > 1 ? '말 ' + movers.length + '개' : '말';
    notes.forEach((m) => log(st, m)); // 능력 알림을 먼저 (기록은 최신이 위라서 결과 줄 바로 밑에 보임)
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

  // 뭔가 바뀔 때마다 '이번 차례 시작 시각'을 새로 찍는다 (제한시간용)
  const stamped = (f) => function (st0) { const r = f.apply(null, arguments); if (r && r !== st0) r.tt = Date.now(); return r; };
  const api = { XY, BIG, NAME, ABIL, TUNE, usesLeft, nakChance, bigBonus, P_FLAT, leave: stamped(leave), SOLO_COLORS, TEAM_NAMES, TEAM_COLORS, walk, step, newGame,
    throwSticks: stamped(throwSticks), legal, move: stamped(move), skip: stamped(skip), current, usable, rank, remain, decideOrder };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.YutEngine = api;
})(typeof self !== 'undefined' ? self : this);
