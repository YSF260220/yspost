// 주최자 첫 화면: 워크숍 만들기, 내 워크숍 목록, QR·링크
import {
  configured, db, signIn, errMsg, randomCode, randomKey, validCode, boardUrl, ensureAdmin, deleteWorkshop,
  myWorkshops, rememberWorkshop, forgetWorkshop, $, toast, qrSvg, copy,
  doc, getDoc, setDoc, collection, getCountFromServer,
} from './common.js';

let uid = null;

function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

function showQR(w) {
  const url = boardUrl(w.code);
  $('qrT').textContent = w.title; $('qrQ').textContent = w.question || '휴대폰 카메라로 QR을 찍으면 바로 참여할 수 있어요';
  $('qrImg').innerHTML = qrSvg(url); $('qrUrl').textContent = url;
  $('qrCopy').onclick = () => copy(url, '참여 링크를 복사했어요');
  $('qrv').classList.add('on'); $('qrClose').focus();
}
$('qrClose').onclick = () => $('qrv').classList.remove('on');
document.addEventListener('keydown', e => { if (e.key === 'Escape') { $('qrv').classList.remove('on'); $('veil').classList.remove('on'); } });

function showResult(w) {
  const join = boardUrl(w.code), admin = boardUrl(w.code, w.key);
  $('rTitle').textContent = w.title;
  $('rQr').innerHTML = qrSvg(join);
  $('rJoin').value = join; $('rAdmin').value = admin;
  $('rJoinCopy').onclick = () => copy(join, '참여 링크를 복사했어요');
  $('rAdminCopy').onclick = () => copy(admin, '관리 링크를 복사했어요. 안전한 곳에 보관하세요.');
  $('rQrBig').onclick = () => showQR(w);
  $('rOpen').href = admin;
  $('result').hidden = false;
}

$('createForm').onsubmit = async e => {
  e.preventDefault();
  const title = $('cTitle').value.trim(), question = $('cQ').value.trim();
  if (!title) return;
  $('cBtn').disabled = true;
  try {
    let code;
    for (let i = 0; i < 5; i++) { code = randomCode(); if (!(await getDoc(doc(db, 'workshops', code))).exists()) break; }
    const key = randomKey(), createdAt = Date.now();
    await setDoc(doc(db, 'workshops', code), { title, question, owner: uid, locked: false, createdAt });
    await setDoc(doc(db, 'workshops', code, 'secret', 'key'), { key });
    const w = { code, key, title, question, createdAt };
    rememberWorkshop(w);
    $('cTitle').value = ''; $('cQ').value = '';
    showResult(w); render(); toast('워크숍을 만들었어요');
  } catch (err) { toast(errMsg(err)); }
  $('cBtn').disabled = false;
};

$('importForm').onsubmit = async e => {
  e.preventDefault();
  let u;
  try { u = new URL($('importUrl').value.trim()); } catch (err) { toast('관리 링크 전체를 붙여 넣어 주세요'); return; }
  const code = (u.searchParams.get('w') || '').toUpperCase(), key = u.searchParams.get('k') || '';
  if (!validCode(code) || !key) { toast('관리 링크가 아니에요. 참여 링크가 아닌 관리 링크를 붙여 넣어 주세요.'); return; }
  try {
    const snap = await getDoc(doc(db, 'workshops', code));
    if (!snap.exists()) { toast('삭제되었거나 없는 워크숍이에요'); return; }
    if (!(await ensureAdmin(uid, code, key))) { toast('관리 키가 맞지 않아요'); return; }
    const d = snap.data();
    rememberWorkshop({ code, key, title: d.title, question: d.question, createdAt: d.createdAt });
    $('importUrl').value = ''; render(); toast('내 워크숍에 추가했어요');
  } catch (err) { toast(errMsg(err)); }
};

$('joinForm').onsubmit = e => {
  e.preventDefault();
  const c = $('joinCode').value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (validCode(c)) location.href = boardUrl(c); else toast('코드를 다시 확인해 주세요');
};

let pendingDelete = null;
$('dCancel').onclick = () => $('veil').classList.remove('on');
$('veil').addEventListener('click', e => { if (e.target === $('veil')) $('veil').classList.remove('on'); });
$('dOk').onclick = async () => {
  const w = pendingDelete; if (!w) return;
  $('dOk').disabled = true;
  try {
    if (!(await ensureAdmin(uid, w.code, w.key))) throw { code: 'permission-denied' };
    await deleteWorkshop(w.code);
    forgetWorkshop(w.code); toast('워크숍을 삭제했어요');
  } catch (err) { toast(errMsg(err)); }
  $('dOk').disabled = false; $('veil').classList.remove('on'); render();
};

function render() {
  const list = $('list'); list.textContent = '';
  const items = myWorkshops();
  $('empty').hidden = items.length > 0;
  for (const w of items) {
    const c = el('article', 'card');
    const h = el('h3', null, w.title);
    const qn = el('p', 'qn', w.question || ''); qn.hidden = !w.question;
    const st = el('div', 'stats');
    const notes = el('span', null, '의견 …');
    st.append(el('span', null, new Date(w.createdAt || Date.now()).toLocaleDateString('ko-KR')), notes);
    const a = el('div', 'acts');
    const qr = el('button', 'b1', 'QR'); qr.onclick = () => showQR(w);
    const open = el('a', 'btn b2', '보드 열기'); open.href = boardUrl(w.code, w.key); open.target = '_blank'; open.rel = 'noopener';
    const cp = el('button', 'ghost', '참여 링크'); cp.onclick = () => copy(boardUrl(w.code), '참여 링크를 복사했어요');
    const ak = el('button', 'ghost', '관리 링크'); ak.onclick = () => copy(boardUrl(w.code, w.key), '관리 링크를 복사했어요. 안전한 곳에 보관하세요.');
    const del = el('button', 'del', '삭제');
    del.onclick = () => { pendingDelete = w; $('dP').textContent = `‘${w.title}’의 의견과 그룹이 모두 지워지고 되돌릴 수 없어요.`; $('veil').classList.add('on'); $('dCancel').focus(); };
    a.append(qr, open, cp, ak, del);
    c.append(el('span', 'code', w.code), h, qn, st, a);
    list.append(c);
    // 최신 상태(이름·잠금·의견 수) 불러오기
    getDoc(doc(db, 'workshops', w.code)).then(async snap => {
      if (!snap.exists()) {
        notes.textContent = '삭제된 워크숍';
        const rm = el('button', 'ghost', '목록에서 빼기'); rm.onclick = () => { forgetWorkshop(w.code); render(); };
        a.replaceChildren(rm); return;
      }
      const d = snap.data();
      h.textContent = d.title; qn.textContent = d.question || ''; qn.hidden = !d.question;
      if (d.locked) st.append(el('span', 'lock', '잠김'));
      if (d.title !== w.title || d.question !== w.question) rememberWorkshopQuiet(w.code, { title: d.title, question: d.question });
      try { const cnt = await getCountFromServer(collection(db, 'workshops', w.code, 'notes')); notes.textContent = ''; notes.append('의견 ', el('b', null, cnt.data().count)); }
      catch (e) { notes.textContent = ''; }
    }).catch(() => { notes.textContent = ''; });
  }
}
function rememberWorkshopQuiet(code, patch) {
  const list = myWorkshops(); const i = list.findIndex(x => x.code === code);
  if (i >= 0) { list[i] = { ...list[i], ...patch }; try { localStorage.setItem('pwb.mine', JSON.stringify(list)); } catch (e) {} }
}

(async () => {
  $('loading').hidden = true;
  if (!configured) { $('setup').hidden = false; return; }
  $('app').hidden = false;
  try { uid = await signIn(); } catch (err) { toast(errMsg(err)); return; }
  render();
})();
