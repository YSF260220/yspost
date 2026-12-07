// 워크숍 보드 — 참여자·진행자 공용 화면 (Firebase Firestore 실시간 동기화)
import {
  configured, db, signIn, errMsg, validCode, boardUrl, ensureAdmin, rememberWorkshop, $, toast, qrSvg, copy,
  doc, getDoc, addDoc, updateDoc, deleteDoc, collection, onSnapshot, writeBatch, arrayUnion, arrayRemove,
} from './common.js';

const W = 1800, H = 1200, NW = 160, NH = 120;
const COLORS = ['#ffe27a', '#ffb3c7', '#a8e6c1', '#a9d4ff', '#ffc58f', '#d4c2ff'];
const stage = $('stage'), sizer = $('sizer'), paper = $('paper');
const params = new URLSearchParams(location.search);
const code = (params.get('w') || '').toUpperCase();
const adminKey = params.get('k') || '';

let uid = null, admin = false, workshop = null, joined = false;
let scale = 1, view = 'board', focusAuthor = null, dragging = null;
const notes = new Map(), groups = new Map();
const els = new Map(), gels = new Map(), fresh = new Set();

const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
};
let myName = store.get('pwb.name') || '';

function hash(s) { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); }
const autoColor = key => COLORS[hash(key) % COLORS.length];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const status = t => { const e = $('status'); e.textContent = t || ''; e.classList.toggle('on', !!t); };
const canWrite = () => joined && workshop && (!workshop.locked || admin);
const mayModify = item => canWrite() && (admin || item.author === uid);
const nameOf = n => (n.author === uid ? (n.name || '나') + ' (나)' : n.name || '익명');
const maxZ = () => Math.max(0, ...[...notes.values()].map(n => n.z || 0));
const votesOf = n => (Array.isArray(n.votes) ? n.votes.length : 0);
const mine = n => Array.isArray(n.votes) && n.votes.includes(uid);
const ws = () => doc(db, 'workshops', code);
const noteRef = id => doc(db, 'workshops', code, 'notes', id);
const groupRef = id => doc(db, 'workshops', code, 'groups', id);

async function run(p) { try { await p; return true; } catch (e) { toast(errMsg(e)); return false; } }

// ---------- 그룹 판정 ----------
function inGroup(n, g) { const cx = n.x + NW / 2, cy = n.y + NH / 2; return cx > g.x && cx < g.x + g.w && cy > g.y + 46 && cy < g.y + g.h; }
function groupOf(n) { let best = null; for (const g of groups.values()) if (inGroup(n, g) && (!best || g.w * g.h < best.w * best.h)) best = g; return best; }

// ---------- 그리기 ----------
function render() {
  document.body.classList.toggle('ro-board', !canWrite());
  for (const [id, el] of gels) if (!groups.has(id)) { el.remove(); gels.delete(id); }
  for (const g of groups.values()) {
    let el = gels.get(g.id);
    if (!el) {
      el = document.createElement('div'); el.className = 'grp';
      el.innerHTML = '<div class="gh" role="button" tabindex="0"><b></b><em></em></div><div class="rz" aria-label="크기 조절"></div>';
      paper.prepend(el); gels.set(g.id, el); bindGroup(el, g.id);
    }
    if (!(dragging && dragging.gid === g.id)) Object.assign(el.style, { left: g.x + 'px', top: g.y + 'px', width: g.w + 'px', height: g.h + 'px' });
    el.querySelector('b').textContent = g.title || '이름 없는 그룹';
    el.querySelector('em').textContent = [...notes.values()].filter(n => groupOf(n) === g).length;
  }
  for (const [id, el] of els) if (!notes.has(id)) { el.remove(); els.delete(id); }
  for (const n of notes.values()) {
    let el = els.get(n.id);
    if (!el) {
      el = document.createElement('div'); el.className = 'note'; el.tabIndex = 0; el.setAttribute('role', 'button');
      const dot = document.createElement('span'); dot.className = 'dot';
      el.append(document.createElement('span'), document.createElement('small'), dot);
      paper.append(el); els.set(n.id, el); bindNote(el, n.id);
      if (fresh.delete(n.id)) el.classList.add('new');
    }
    el.style.zIndex = 10 + Math.min(n.z || 0, 900000);
    if (!(dragging && dragging.ids && dragging.ids.includes(n.id))) { el.style.left = n.x + 'px'; el.style.top = n.y + 'px'; }
    el.style.background = n.color || autoColor(n.author);
    el.children[0].textContent = n.text;
    el.children[1].textContent = nameOf(n);
    const dot = el.children[2], v = votesOf(n);
    dot.hidden = !v; dot.textContent = v || ''; dot.classList.toggle('mine', mine(n));
    el.classList.toggle('dim', !!focusAuthor && n.author !== focusAuthor);
    el.classList.toggle('ro', !canWrite());
    el.setAttribute('aria-label', `${n.text} — ${nameOf(n)}${v ? `, 공감 ${v}` : ''}`);
  }
  $('empty').hidden = notes.size > 0;
  const authors = new Map();
  for (const n of [...notes.values()].sort((a, b) => a.createdAt - b.createdAt)) authors.set(n.author, n.name);
  $('meta').textContent = `의견 ${notes.size} · 그룹 ${groups.size} · 참여 ${authors.size}명`;
  renderPeople(authors);
  $('addNote').hidden = $('addGroup').hidden = !canWrite();
  if (view === 'list') renderList();
}
function renderPeople(authors) {
  const box = $('people'); box.textContent = '';
  if (uid && !authors.has(uid)) authors = new Map([[uid, myName], ...authors]);
  for (const [key, name] of authors) {
    const b = document.createElement('button'); b.className = 'chip'; b.setAttribute('aria-pressed', focusAuthor === key);
    const i = document.createElement('i'); i.style.background = autoColor(key);
    const cnt = [...notes.values()].filter(n => n.author === key).length;
    b.append(i, document.createTextNode(`${key === uid ? (myName || '나') + ' (나)' : name || '익명'} ${cnt}`));
    b.title = '이 사람의 의견만 강조';
    b.onclick = () => { focusAuthor = focusAuthor === key ? null : key; render(); };
    box.append(b);
  }
}
function buckets() {
  const out = [], used = new Set();
  for (const g of [...groups.values()].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const items = [...notes.values()].filter(n => groupOf(n) === g).sort((a, b) => votesOf(b) - votesOf(a) || a.y - b.y);
    items.forEach(n => used.add(n.id)); out.push({ title: g.title || '이름 없는 그룹', items });
  }
  const rest = [...notes.values()].filter(n => !used.has(n.id)).sort((a, b) => votesOf(b) - votesOf(a) || a.createdAt - b.createdAt);
  if (rest.length || !out.length) out.push({ title: '별개 의견 (그룹 밖)', items: rest, un: true });
  return out;
}
function renderList() {
  const body = $('listBody'); body.textContent = '';
  for (const b of buckets()) {
    const s = document.createElement('div'); s.className = 'lg' + (b.un ? ' un' : '');
    const h = document.createElement('h3'); h.textContent = b.title;
    const sp = document.createElement('span'); sp.textContent = `${b.items.length}개 · 공감 ${b.items.reduce((a, n) => a + votesOf(n), 0)}`; h.append(sp);
    const ul = document.createElement('ul');
    for (const n of b.items) {
      const li = document.createElement('li'); li.style.background = n.color || autoColor(n.author); li.textContent = n.text;
      li.tabIndex = 0; li.setAttribute('role', 'button');
      const sm = document.createElement('small'); sm.textContent = nameOf(n); li.append(sm);
      const v = votesOf(n);
      if (v) { const d = document.createElement('span'); d.className = 'dot' + (mine(n) ? ' mine' : ''); d.textContent = v; li.append(d); }
      li.onclick = () => openNote(n.id);
      li.onkeydown = e => { if (e.key === 'Enter') openNote(n.id); };
      ul.append(li);
    }
    s.append(h, ul); body.append(s);
  }
}
function summaryText() {
  const lines = [workshop?.title || '워크숍', workshop?.question || '', ''];
  for (const b of buckets()) {
    lines.push(`■ ${b.title} (${b.items.length})`);
    for (const n of b.items) lines.push(`- ${n.text.replace(/\n/g, ' ')}${votesOf(n) ? ` [공감 ${votesOf(n)}]` : ''}`);
    lines.push('');
  }
  return lines.join('\n');
}
function downloadCsv() {
  const esc = v => `"${String(v).replace(/"/g, '""')}"`;
  const rows = [['그룹', '의견', '작성자', '공감 수', '작성 시각']];
  for (const b of buckets()) for (const n of b.items) rows.push([b.un ? '(별개 의견)' : b.title, n.text, n.name || '익명', votesOf(n), new Date(n.createdAt).toLocaleString('ko-KR')]);
  const blob = new Blob(['﻿' + rows.map(r => r.map(esc).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `${(workshop?.title || '워크숍').replace(/[\\/:*?"<>|]/g, ' ')}.csv`;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---------- 끌기 ----------
function toPaper(e) { const r = paper.getBoundingClientRect(); return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale }; }
function bindNote(el, id) {
  el.addEventListener('pointerdown', e => {
    if (e.button > 0) return;
    const n = notes.get(id); if (!n) return;
    const p = toPaper(e);
    dragging = { ids: [id], sx: p.x, sy: p.y, ox: n.x, oy: n.y, moved: false };
    el.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointermove', e => {
    if (!dragging || dragging.gid || dragging.ids[0] !== id) return;
    const p = toPaper(e), dx = p.x - dragging.sx, dy = p.y - dragging.sy;
    if (!dragging.moved && Math.hypot(dx, dy) * scale < 6) return;
    if (!canWrite()) return;
    if (!dragging.moved) { dragging.moved = true; el.classList.add('drag'); }
    const nx = clamp(dragging.ox + dx, 0, W - NW), ny = clamp(dragging.oy + dy, 0, H - NH);
    el.style.left = nx + 'px'; el.style.top = ny + 'px'; dragging.nx = nx; dragging.ny = ny;
    const g = groupOf({ x: nx, y: ny });
    for (const [gid, ge] of gels) ge.classList.toggle('hot', !!g && g.id === gid);
  });
  const end = e => {
    if (!dragging || dragging.gid || dragging.ids[0] !== id) return;
    const d = dragging; dragging = null; el.classList.remove('drag');
    for (const ge of gels.values()) ge.classList.remove('hot');
    if (e.type === 'pointercancel') { render(); return; }
    if (!d.moved) { openNote(id); return; }
    const n = notes.get(id); if (!n) return;
    const patch = { x: Math.round(d.nx), y: Math.round(d.ny), z: maxZ() + 1 };
    Object.assign(n, patch); render();
    run(updateDoc(noteRef(id), patch));
  };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openNote(id); } });
}
function bindGroup(el, id) {
  const gh = el.querySelector('.gh'), rz = el.querySelector('.rz');
  gh.addEventListener('pointerdown', e => {
    const g = groups.get(id); if (!g) return; const p = toPaper(e);
    const members = [...notes.values()].filter(n => groupOf(n) === g);
    dragging = { gid: id, mode: 'move', ids: members.map(n => n.id), start: members.map(n => ({ x: n.x, y: n.y })), sx: p.x, sy: p.y, ox: g.x, oy: g.y, moved: false, dx: 0, dy: 0 };
    gh.setPointerCapture(e.pointerId);
  });
  gh.addEventListener('pointermove', e => {
    if (!dragging || dragging.gid !== id || dragging.mode !== 'move') return;
    const g = groups.get(id), p = toPaper(e);
    let dx = p.x - dragging.sx, dy = p.y - dragging.sy;
    if (!dragging.moved && Math.hypot(dx, dy) * scale < 6) return;
    if (!canWrite()) return;
    dragging.moved = true;
    dx = clamp(dx, -dragging.ox, W - g.w - dragging.ox); dy = clamp(dy, -dragging.oy, H - g.h - dragging.oy);
    dragging.dx = dx; dragging.dy = dy;
    el.style.left = dragging.ox + dx + 'px'; el.style.top = dragging.oy + dy + 'px';
    dragging.ids.forEach((nid, i) => {
      const ne = els.get(nid);
      if (ne) { ne.style.left = clamp(dragging.start[i].x + dx, 0, W - NW) + 'px'; ne.style.top = clamp(dragging.start[i].y + dy, 0, H - NH) + 'px'; }
    });
  });
  const gend = e => {
    if (!dragging || dragging.gid !== id || dragging.mode !== 'move') return;
    const d = dragging; dragging = null;
    if (e.type === 'pointercancel') { render(); return; }
    if (!d.moved) { openGroup(id); return; }
    const g = groups.get(id); if (!g) return;
    g.x = Math.round(d.ox + d.dx); g.y = Math.round(d.oy + d.dy);
    const b = writeBatch(db);
    b.update(groupRef(id), { x: g.x, y: g.y });
    d.ids.forEach((nid, i) => {
      const n = notes.get(nid); if (!n) return;
      n.x = Math.round(clamp(d.start[i].x + d.dx, 0, W - NW)); n.y = Math.round(clamp(d.start[i].y + d.dy, 0, H - NH));
      b.update(noteRef(nid), { x: n.x, y: n.y });
    });
    render(); run(b.commit());
  };
  gh.addEventListener('pointerup', gend); gh.addEventListener('pointercancel', gend);
  gh.addEventListener('keydown', e => { if (e.key === 'Enter') openGroup(id); });
  rz.addEventListener('pointerdown', e => {
    if (!canWrite()) return; e.stopPropagation();
    const g = groups.get(id); const p = toPaper(e);
    dragging = { gid: id, mode: 'size', sx: p.x, sy: p.y, ow: g.w, oh: g.h }; rz.setPointerCapture(e.pointerId);
  });
  rz.addEventListener('pointermove', e => {
    if (!dragging || dragging.gid !== id || dragging.mode !== 'size') return;
    const g = groups.get(id), p = toPaper(e);
    dragging.w = clamp(dragging.ow + p.x - dragging.sx, 220, W - g.x); dragging.h = clamp(dragging.oh + p.y - dragging.sy, 180, H - g.y);
    el.style.width = dragging.w + 'px'; el.style.height = dragging.h + 'px';
  });
  const rend = e => {
    if (!dragging || dragging.gid !== id || dragging.mode !== 'size') return;
    const d = dragging; dragging = null;
    if (e.type === 'pointercancel' || d.w == null) { render(); return; }
    const g = groups.get(id); if (!g) return;
    g.w = Math.round(d.w); g.h = Math.round(d.h); render();
    run(updateDoc(groupRef(id), { w: g.w, h: g.h }));
  };
  rz.addEventListener('pointerup', rend); rz.addEventListener('pointercancel', rend);
}

// ---------- 시트 ----------
let sheetOk = null, sheetDel = null, lastFocus = null;
function openSheet({ title, sub, body, ok, del, okLabel = '저장' }) {
  lastFocus = document.activeElement;
  $('shT').textContent = title; $('shP').textContent = sub || ''; $('shP').hidden = !sub;
  const b = $('shBody'); b.textContent = ''; b.append(body);
  sheetOk = ok; sheetDel = del;
  $('shOk').textContent = okLabel; $('shOk').hidden = !ok; $('shDel').hidden = !del;
  $('shDel').dataset.arm = ''; $('shDel').textContent = '삭제';
  $('veil').classList.add('on');
  setTimeout(() => { const f = b.querySelector('textarea:not([readonly]),input'); (f || $('shCancel')).focus(); }, 30);
}
function closeSheet() { $('veil').classList.remove('on'); sheetOk = sheetDel = null; if (lastFocus && lastFocus.focus) lastFocus.focus(); }
$('shCancel').onclick = closeSheet;
$('veil').addEventListener('click', e => { if (e.target === $('veil')) closeSheet(); });
$('shOk').onclick = async () => {
  if (!sheetOk) return;
  $('shOk').disabled = true;
  const r = await sheetOk();
  $('shOk').disabled = false;
  if (r !== false) closeSheet();
};
$('shDel').onclick = () => {
  if (!sheetDel) return;
  const b = $('shDel');
  if (b.dataset.arm !== '1') { b.dataset.arm = '1'; b.textContent = '정말 삭제'; return; }
  sheetDel(); closeSheet();
};
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if ($('qrv').classList.contains('on')) $('qrv').classList.remove('on');
  else if ($('veil').classList.contains('on')) closeSheet();
});

function noteEditor(n, editable) {
  const wrap = document.createElement('div');
  const ta = document.createElement('textarea'); ta.maxLength = 200; ta.placeholder = '의견을 한 장에 하나씩 적어 주세요';
  ta.value = n ? n.text : ''; ta.readOnly = !editable;
  let color = n ? n.color : autoColor(uid || 'me'); ta.style.background = color;
  wrap.append(ta);
  if (editable) {
    const sw = document.createElement('div'); sw.className = 'swatch'; sw.setAttribute('aria-label', '색상');
    for (const c of COLORS) {
      const b = document.createElement('button'); b.type = 'button'; b.style.background = c; b.setAttribute('aria-label', '색상 선택'); b.setAttribute('aria-pressed', c === color);
      b.onclick = () => { color = c; ta.style.background = c; sw.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); };
      sw.append(b);
    }
    wrap.append(sw);
    ta.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) $('shOk').click(); });
  }
  return { wrap, ta, get color() { return color; } };
}
function visibleCenter() { return { x: (stage.scrollLeft + stage.clientWidth / 2 - sizer.offsetLeft) / scale, y: (stage.scrollTop + stage.clientHeight / 2) / scale }; }
// 화면 가운데에서 가까운 빈자리 찾기: 새 그룹이 기존 의견을 덮어 엉뚱하게 묶지 않도록
function spawnPoint(w, h, isGroup) {
  const c = view === 'board' ? visibleCenter() : { x: W / 2, y: H / 2 };
  const free = (x, y) => {
    for (const n of notes.values()) if (n.x < x + w + 10 && n.x + NW + 10 > x && n.y < y + h + 10 && n.y + NH + 10 > y) return false;
    if (isGroup) for (const g of groups.values()) if (g.x < x + w + 10 && g.x + g.w + 10 > x && g.y < y + h + 10 && g.y + g.h + 10 > y) return false;
    return true;
  };
  const sx = c.x - w / 2, sy = c.y - h / 2;
  for (let r = 0; r <= 1600; r += 40) {
    for (let a = 0; a < 16; a++) {
      const x = clamp(sx + Math.cos(a / 16 * 2 * Math.PI) * r, 0, W - w), y = clamp(sy + Math.sin(a / 16 * 2 * Math.PI) * r, 0, H - h);
      if (free(x, y)) return { x: Math.round(x), y: Math.round(y) };
      if (r === 0) break;
    }
  }
  return { x: Math.round(clamp(sx + Math.random() * 80 - 40, 0, W - w)), y: Math.round(clamp(sy + Math.random() * 60 - 30, 0, H - h)) };
}
function addNote() {
  if (!canWrite()) return;
  const ed = noteEditor(null, true);
  openSheet({
    title: '새 의견', sub: '한 장에 의견 하나. 붙인 뒤 보드에서 자유롭게 옮길 수 있어요.', body: ed.wrap, okLabel: '붙이기',
    ok: async () => {
      const t = ed.ta.value.trim(); if (!t) { ed.ta.focus(); return false; }
      const p = spawnPoint(NW, NH);
      try {
        const ref = await addDoc(collection(db, 'workshops', code, 'notes'), {
          text: t, color: ed.color, author: uid, name: (myName || '익명').slice(0, 20), x: p.x, y: p.y, z: maxZ() + 1, createdAt: Date.now(), votes: [],
        });
        fresh.add(ref.id); toast('의견을 붙였어요');
      } catch (e) { toast(errMsg(e)); return false; }
    },
  });
}
function openNote(id) {
  const n = notes.get(id); if (!n) return;
  const mod = mayModify(n);
  const ed = noteEditor(n, mod);
  if (canWrite()) {
    const vb = document.createElement('button'); vb.type = 'button'; vb.className = 'votebtn';
    const paint = () => {
      const cur = notes.get(id) || n, on = mine(cur);
      vb.setAttribute('aria-pressed', on); vb.textContent = '';
      vb.append(document.createElement('i'), document.createTextNode(`${on ? '공감함' : '공감하기'} · ${votesOf(cur)}`));
    };
    paint();
    vb.onclick = async () => {
      const cur = notes.get(id); if (!cur) return;
      vb.disabled = true;
      await run(updateDoc(noteRef(id), { votes: mine(cur) ? arrayRemove(uid) : arrayUnion(uid) }));
      vb.disabled = false; paint();
    };
    ed.wrap.append(vb);
  }
  const g = groupOf(n);
  openSheet({
    title: mod ? '의견 수정' : '의견', sub: `${nameOf(n)} · ${g ? '그룹: ' + (g.title || '이름 없는 그룹') : '그룹 밖'}`, body: ed.wrap,
    ok: mod ? async () => {
      const t = ed.ta.value.trim(); if (!t) return false;
      if (t === n.text && ed.color === n.color) return;
      if (!(await run(updateDoc(noteRef(id), { text: t, color: ed.color })))) return false;
    } : null,
    del: mod ? () => run(deleteDoc(noteRef(id))) : null,
  });
}
function textInput(value, placeholder, max) {
  const inp = document.createElement('input'); inp.maxLength = max; inp.placeholder = placeholder; inp.value = value || '';
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') $('shOk').click(); });
  return inp;
}
function addGroup() {
  if (!canWrite()) return;
  const inp = textInput('', '예: 소통 방식 개선', 60);
  openSheet({
    title: '새 그룹', sub: '공통·유사한 의견을 모을 상자입니다. 만든 뒤 포스트잇을 상자 안으로 끌어 넣으세요.', body: inp, okLabel: '만들기',
    ok: async () => {
      const w = 440, h = 340, p = spawnPoint(w, h, true);
      const ok = await run(addDoc(collection(db, 'workshops', code, 'groups'), { title: inp.value.trim() || '새 그룹', author: uid, x: p.x, y: p.y, w, h, createdAt: Date.now() }));
      if (!ok) return false;
    },
  });
}
function openGroup(id) {
  const g = groups.get(id); if (!g) return;
  if (!canWrite()) { toast(g.title || '그룹'); return; }
  const inp = textInput(g.title, '그룹 이름', 60);
  openSheet({
    title: '그룹 이름', sub: '그룹을 지워도 안의 의견은 그대로 남습니다.', body: inp,
    ok: async () => { const t = inp.value.trim() || '이름 없는 그룹'; if (t === g.title) return; if (!(await run(updateDoc(groupRef(id), { title: t })))) return false; },
    del: mayModify(g) ? () => run(deleteDoc(groupRef(id))) : null,
  });
}
function changeName() {
  const inp = textInput(myName === '익명' ? '' : myName, '예: 김민지', 20);
  openSheet({
    title: '내 이름', sub: '앞으로 붙이는 의견부터 바뀐 이름이 표시됩니다.', body: inp,
    ok: () => { myName = inp.value.trim() || '익명'; store.set('pwb.name', myName); render(); },
  });
}

// ---------- 확대·보기·버튼 ----------
function setScale(s, keep = true) {
  const c = keep ? visibleCenter() : null;
  scale = clamp(Math.round(s * 100) / 100, 0.25, 1.6);
  paper.style.width = W + 'px'; paper.style.height = H + 'px'; paper.style.transform = `scale(${scale})`;
  sizer.style.width = W * scale + 'px'; sizer.style.height = H * scale + 'px';
  $('zVal').textContent = Math.round(scale * 100) + '%';
  if (c) { stage.scrollLeft = c.x * scale + sizer.offsetLeft - stage.clientWidth / 2; stage.scrollTop = c.y * scale - stage.clientHeight / 2; }
}
$('zIn').onclick = () => setScale(scale + 0.1);
$('zOut').onclick = () => setScale(scale - 0.1);
$('zFit').onclick = () => { setScale(Math.min(stage.clientWidth / W, (stage.clientHeight - 24) / H), false); stage.scrollTo(0, 0); };
stage.addEventListener('wheel', e => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); setScale(scale * (e.deltaY < 0 ? 1.08 : 0.93)); } }, { passive: false });
function setView(v) {
  view = v; $('vBoard').setAttribute('aria-pressed', v === 'board'); $('vList').setAttribute('aria-pressed', v === 'list');
  stage.style.display = v === 'board' ? '' : 'none'; $('list').classList.toggle('on', v === 'list');
  $('zoomBox').style.visibility = v === 'board' ? '' : 'hidden';
  if (v === 'list') renderList();
}
$('vBoard').onclick = () => setView('board'); $('vList').onclick = () => setView('list');
$('addNote').onclick = addNote; $('addGroup').onclick = addGroup; $('meBtn').onclick = changeName;
$('copyTxt').onclick = () => copy(summaryText(), '정리 내용을 복사했어요');
$('csvBtn').onclick = downloadCsv;
$('qrBtn').onclick = () => {
  const url = boardUrl(code);
  $('qrT').textContent = workshop?.title || ''; $('qrImg').innerHTML = qrSvg(url); $('qrUrl').textContent = url;
  $('qrv').classList.add('on'); $('qrClose').focus();
};
$('qrClose').onclick = () => $('qrv').classList.remove('on');
$('qrCopy').onclick = () => copy(boardUrl(code), '참여 링크를 복사했어요');
$('lockBtn').onclick = () => run(updateDoc(ws(), { locked: !workshop.locked }));

// ---------- 연결 ----------
function setWorkshop(w) {
  workshop = w; $('title').textContent = w.title; document.title = w.title;
  if (admin) { const t = document.createElement('span'); t.className = 'admin-tag'; t.textContent = '진행자'; $('title').append(t); }
  $('question').textContent = w.question || ''; $('question').hidden = !w.question;
  $('lockBtn').hidden = !admin; $('csvBtn').hidden = !admin; $('homeLink').hidden = !admin;
  $('lockBtn').textContent = w.locked ? '잠금 해제' : '잠그기'; $('lockBtn').setAttribute('aria-pressed', !!w.locked);
  if (w.locked && !admin) status('진행자가 보드를 잠갔어요. 지금은 보기만 할 수 있습니다.');
  else if (w.locked) status('보드가 잠겨 있어요. 참여자는 보기만 할 수 있고, 진행자는 계속 정리할 수 있습니다.');
  else status('');
}
function showEnded(t, p) { $('endT').textContent = t; $('endP').textContent = p; $('ended').hidden = false; $('joinVeil').classList.remove('on'); }

let started = false;
function start() {
  if (started) return; started = true;
  joined = true; $('joinVeil').classList.remove('on');
  const slow = setTimeout(() => status('보드에 연결하는 중이에요. 인터넷 연결을 확인해 주세요.'), 8000);
  onSnapshot(ws(), snap => {
    clearTimeout(slow);
    if (!snap.exists()) { showEnded('워크숍이 종료되었어요', '진행자가 이 워크숍을 삭제했습니다.'); return; }
    setWorkshop(snap.data()); render();
  }, e => { clearTimeout(slow); status(errMsg(e)); });
  const listen = (sub, map) => onSnapshot(collection(db, 'workshops', code, sub), snap => {
    for (const ch of snap.docChanges()) {
      if (ch.type === 'removed') map.delete(ch.doc.id);
      else {
        const d = ch.doc.data();
        if (sub === 'notes' && ch.type === 'added' && !snap.metadata.hasPendingWrites && map.size && d.author !== uid) fresh.add(ch.doc.id);
        map.set(ch.doc.id, { ...d, id: ch.doc.id, text: String(d.text ?? ''), title: String(d.title ?? ''), name: String(d.name ?? '') });
      }
    }
    render();
  }, e => status(errMsg(e)));
  listen('notes', notes); listen('groups', groups);
}

$('joinForm').onsubmit = e => { e.preventDefault(); myName = $('jName').value.trim() || '익명'; store.set('pwb.name', myName); start(); };
$('jAnon').onclick = () => { myName = '익명'; store.set('pwb.name', myName); start(); };

setScale(clamp(stage.clientWidth / 1100, 0.6, 1), false);
stage.scrollLeft = (W * scale - stage.clientWidth) / 2; stage.scrollTop = (H * scale - stage.clientHeight) / 2;
render();

(async () => {
  if (!configured) return showEnded('아직 준비 중이에요', '이 사이트에 Firebase 설정이 아직 연결되지 않았습니다.');
  if (!validCode(code)) return showEnded('워크숍을 찾을 수 없어요', '주소를 다시 확인해 주세요.');
  let info;
  try {
    uid = await signIn();
    info = await getDoc(ws());
  } catch (e) { return showEnded('연결할 수 없어요', errMsg(e)); }
  if (!info.exists()) return showEnded('워크숍을 찾을 수 없어요', '링크가 바뀌었거나 진행자가 워크숍을 삭제했습니다.');
  const d = info.data();
  admin = await ensureAdmin(uid, code, adminKey);
  if (adminKey) {
    if (admin) rememberWorkshop({ code, key: adminKey, title: d.title, question: d.question, createdAt: d.createdAt });
    else toast('관리 키가 맞지 않아 참여자로 들어왔어요');
    history.replaceState(null, '', boardUrl(code)); // 화면을 공유해도 관리 키가 보이지 않도록 주소에서 지움
  }
  $('jTitle').textContent = d.title; $('title').textContent = d.title; document.title = d.title;
  if (d.question) $('jQ').textContent = d.question + ' — 다른 참여자에게 보일 이름을 적어 주세요. 로그인은 필요 없습니다.';
  if (!myName && admin) { myName = '진행자'; store.set('pwb.name', myName); }
  if (myName) start();
  else $('jName').focus();
})();
