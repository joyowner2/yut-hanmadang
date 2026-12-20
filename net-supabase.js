/* claude.ai 밖(GitHub Pages 등)에서 온라인 방을 돌리는 저장소 — Supabase.
   게임 화면이 쓰는 db.doc()/db.collection() 모양을 그대로 흉내 낸다.
   표 하나(yut_docs)에 경로(path)마다 JSON 한 덩어리를 저장한다. */
(function () {
  'use strict';
  if (window.claude && typeof window.claude.use === 'function') return; // claude.ai 안에서는 기본 저장소를 쓴다
  const cfg = window.YUT_CONFIG || {};
  const url = String(cfg.SUPABASE_URL || '').trim(), key = String(cfg.SUPABASE_KEY || '').trim();
  if (!/^https:\/\/.+/.test(url) || !key) { window.YUT_NET = { missing: true }; return; }

  const LIB = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/dist/umd/supabase.js';
  const T = 'yut_docs';
  const meta = { fromCache: false, hasPendingWrites: false };
  const parentOf = (p) => p.split('/').slice(0, -1).join('/');
  const snapOf = (p, d) => ({ id: p.split('/').pop(), exists: d != null, data: () => (d == null ? undefined : d), metadata: meta });
  const colSnap = (docs) => ({ docs, size: docs.length, empty: !docs.length, metadata: meta, docChanges: () => [] });
  const toErr = (e) => {
    const c = e && (e.code || ''), m = (e && e.message) || '';
    const denied = c === '42501' || /permission|policy|denied|JWT|apikey|Invalid API key/i.test(m);
    const noTable = c === '42P01' || c === 'PGRST205' || /does not exist|Could not find the table/i.test(m);
    return { code: denied ? 'invalid_argument' : noTable ? 'not_set_up' : 'unavailable', message: m };
  };

  function loadLib() {
    return new Promise((res, rej) => {
      if (window.supabase && window.supabase.createClient) return res();
      const s = document.createElement('script');
      s.src = LIB; s.onload = () => res(); s.onerror = () => rej(new Error('lib'));
      document.head.appendChild(s);
    });
  }

  function makeDb(sb) {
    const subs = new Set();
    async function readDoc(p) {
      const { data, error } = await sb.from(T).select('data').eq('path', p).maybeSingle();
      if (error) throw toErr(error);
      return data ? data.data : null;
    }
    async function readCol(c) {
      const { data, error } = await sb.from(T).select('path,data').eq('parent', c);
      if (error) throw toErr(error);
      return (data || []).map((r) => snapOf(r.path, r.data));
    }
    function refreshNear(p) { subs.forEach((s) => { if (s.path === p || s.path === parentOf(p)) s.refresh(); }); }
    async function write(p, d) {
      const { error } = await sb.from(T).upsert({ path: p, parent: parentOf(p), data: d, updated_at: new Date().toISOString() });
      if (error) throw toErr(error);
      refreshNear(p);
    }
    function subscribe(path, isCol, next, onErr) {
      let alive = true, last = null, busy = false, again = false, reported = false;
      const s = {
        path,
        async refresh() {
          if (!alive) return;
          if (busy) { again = true; return; }
          busy = true;
          try {
            if (isCol) {
              const docs = await readCol(path);
              const k = JSON.stringify(docs.map((d) => [d.id, d.data()]).sort());
              if (alive && k !== last) { last = k; next(colSnap(docs)); }
            } else {
              const d = await readDoc(path);
              const k = JSON.stringify(d);
              if (alive && k !== last) { last = k; next(snapOf(path, d)); }
            }
          } catch (e) {
            if (e && e.code === 'not_set_up' && !reported && onErr) { reported = true; onErr(e); }
          }
          busy = false;
          if (again) { again = false; s.refresh(); }
        },
      };
      subs.add(s);
      s.refresh();
      const timer = setInterval(() => s.refresh(), 5000); // 실시간 연결이 끊겨도 5초마다 맞춘다
      let ch = null;
      try {
        ch = sb.channel('yut-' + Math.random().toString(36).slice(2, 10))
          .on('postgres_changes', { event: '*', schema: 'public', table: T, filter: (isCol ? 'parent' : 'path') + '=eq.' + path }, () => s.refresh())
          .on('postgres_changes', { event: 'DELETE', schema: 'public', table: T }, (pl) => {
            const op = pl && pl.old && pl.old.path;
            if (!op || op === path || parentOf(op) === path) s.refresh();
          })
          .subscribe();
      } catch (e) {}
      return () => { alive = false; subs.delete(s); clearInterval(timer); if (ch) { try { sb.removeChannel(ch); } catch (e) {} } };
    }
    const docRef = (p) => ({
      id: p.split('/').pop(), path: p,
      get: async () => snapOf(p, await readDoc(p)),
      set: (d) => write(p, d),
      update: async (d) => {
        const cur = await readDoc(p);
        if (cur == null) throw { code: 'invalid_argument', message: 'missing' };
        await write(p, Object.assign({}, cur, d));
      },
      delete: async () => {
        const { error } = await sb.from(T).delete().eq('path', p);
        if (error) throw toErr(error);
        refreshNear(p);
      },
      onSnapshot: (next, onErr) => subscribe(p, false, next, onErr),
      collection: (c) => colRef(p + '/' + c),
    });
    const colRef = (c) => ({
      path: c,
      doc: (id) => docRef(c + '/' + (id || Math.random().toString(36).slice(2, 12))),
      get: async () => colSnap(await readCol(c)),
      onSnapshot: (next, onErr) => subscribe(c, true, next, onErr),
    });
    return { doc: docRef, collection: colRef };
  }

  function localId() {
    let id = null;
    try { id = localStorage.getItem('yut.id'); } catch (e) {}
    if (!id) { id = 'g' + Math.random().toString(36).slice(2, 10); try { localStorage.setItem('yut.id', id); } catch (e) {} }
    return id;
  }

  window.YUT_NET = {
    kind: 'supabase',
    ready: loadLib().then(() => {
      const sb = window.supabase.createClient(url, key, { auth: { persistSession: false } });
      const id = localId();
      // 회원·돈 함수 부르기 (supabase-money.sql 의 함수들)
      const rpc = async (fn, args) => {
        const { data, error } = await sb.rpc(fn, args || {});
        if (error) {
          const m = String(error.message || ''), c = String(error.code || '');
          const missing = c === 'PGRST202' || c === '42883' || /Could not find the function|does not exist/i.test(m);
          throw { code: missing ? 'not_set_up' : (m.match(/^[a-z_]+$/) ? m : 'unavailable'), message: m };
        }
        if (data && data.error) throw { code: data.error, message: data.error };
        return data;
      };
      return { db: makeDb(sb), rpc, user: { id: async () => id, can: async () => true, isOwner: async () => false, canEdit: async () => false } };
    }),
  };
})();
