// 공통: Firebase 연결, 익명 로그인, 관리 링크, QR, 화면 도우미
import firebaseConfig from './firebase-config.js';
import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import { getAuth, signInAnonymously, connectAuthEmulator } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import {
  getFirestore, connectFirestoreEmulator, doc, getDoc, setDoc, getDocs, collection, writeBatch,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';
export {
  doc, getDoc, setDoc, getDocs, addDoc, updateDoc, deleteDoc, collection, onSnapshot, writeBatch,
  arrayUnion, arrayRemove, getCountFromServer,
} from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js';

export const configured = !!(firebaseConfig && typeof firebaseConfig.apiKey === 'string'
  && firebaseConfig.apiKey && !firebaseConfig.apiKey.includes('붙여넣기') && firebaseConfig.projectId);

let app = null, auth = null;
export let db = null;
if (configured) {
  app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  db = getFirestore(app);
  if (String(firebaseConfig.projectId).startsWith('demo-')) { // 테스트용 에뮬레이터
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
  }
}

/** 로그인 없이 쓰기 위해 브라우저마다 익명 계정을 자동으로 만듭니다. */
export async function signIn() {
  await auth.authStateReady();
  if (!auth.currentUser) await signInAnonymously(auth);
  return auth.currentUser.uid;
}

/** Firebase 오류를 사람이 읽을 수 있는 말로 */
export function errMsg(e) {
  const c = (e && e.code) || '';
  if (c.includes('operation-not-allowed') || c.includes('admin-restricted-operation'))
    return 'Firebase에서 ‘익명 로그인’이 꺼져 있어요. 설치 안내서의 Authentication 단계를 확인해 주세요.';
  if (c.includes('permission-denied'))
    return '권한이 없어요. 보드가 잠겼거나, Firebase 보안 규칙이 아직 게시되지 않았을 수 있어요.';
  if (c.includes('unavailable') || c.includes('network'))
    return '인터넷 연결을 확인해 주세요.';
  if (c.includes('not-found')) return 'Firestore 데이터베이스가 아직 만들어지지 않았어요. 설치 안내서를 확인해 주세요.';
  if (c.includes('resource-exhausted')) return '오늘 무료 사용량을 다 썼어요. 내일 다시 시도하거나 요금제를 확인해 주세요.';
  return '처리하지 못했어요. 잠시 후 다시 시도해 주세요.' + (c ? ` (${c})` : '');
}

// ---------- 워크숍 코드·관리 키 ----------
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function randomCode(n = 8) {
  const a = new Uint8Array(n); crypto.getRandomValues(a);
  return [...a].map(b => CODE_CHARS[b % CODE_CHARS.length]).join('');
}
export function randomKey() {
  const a = new Uint8Array(18); crypto.getRandomValues(a);
  return btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export const validCode = c => /^[A-Z0-9]{6,12}$/.test(c);

export function boardUrl(code, key) {
  const u = new URL('board.html', location.href);
  u.search = ''; u.hash = '';
  u.searchParams.set('w', code);
  if (key) u.searchParams.set('k', key);
  return u.href;
}

/** 관리 링크(비밀 키)로 이 브라우저를 주최자로 등록 */
export async function ensureAdmin(uid, code, key) {
  const w = await getDoc(doc(db, 'workshops', code));
  if (!w.exists()) return false;
  if (w.data().owner === uid) return true;
  const ref = doc(db, 'workshops', code, 'admins', uid);
  try { if ((await getDoc(ref)).exists()) return true; } catch (e) { /* 아래에서 등록 시도 */ }
  if (!key) return false;
  try { await setDoc(ref, { key, at: Date.now() }); return true; } catch (e) { return false; }
}

/** 의견·그룹·비밀 키를 먼저 지우고 워크숍을 지웁니다 (Firestore는 하위 문서를 자동으로 지우지 않음) */
export async function deleteWorkshop(code) {
  for (const sub of ['notes', 'groups']) {
    const snap = await getDocs(collection(db, 'workshops', code, sub));
    for (let i = 0; i < snap.docs.length; i += 400) {
      const b = writeBatch(db);
      snap.docs.slice(i, i + 400).forEach(d => b.delete(d.ref));
      await b.commit();
    }
  }
  const b = writeBatch(db);
  b.delete(doc(db, 'workshops', code, 'secret', 'key'));
  b.delete(doc(db, 'workshops', code));
  await b.commit();
}

// ---------- 내가 만든 워크숍 (이 브라우저에만 저장) ----------
const MINE = 'pwb.mine';
export function myWorkshops() { try { return JSON.parse(localStorage.getItem(MINE) || '[]'); } catch (e) { return []; } }
export function saveMine(list) { try { localStorage.setItem(MINE, JSON.stringify(list)); } catch (e) { /* 저장 불가 */ } }
export function rememberWorkshop(item) {
  const list = myWorkshops().filter(x => x.code !== item.code);
  list.unshift({ ...item }); saveMine(list);
}
export function forgetWorkshop(code) { saveMine(myWorkshops().filter(x => x.code !== code)); }

// ---------- 화면 도우미 ----------
export const $ = id => document.getElementById(id);
export function toast(t) {
  const e = $('toast'); if (!e) return;
  e.textContent = t; e.classList.add('on');
  clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove('on'), 2600);
}
export function qrSvg(text) {
  if (typeof window.qrcode !== 'function') return '';
  const q = window.qrcode(0, 'M'); q.addData(text); q.make();
  return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
}
export async function copy(text, okMsg) {
  try { await navigator.clipboard.writeText(text); toast(okMsg || '복사했어요'); }
  catch (e) { toast('복사가 막혀 있어요. 주소를 길게 눌러 직접 복사해 주세요.'); }
}
