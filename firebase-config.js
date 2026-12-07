// ▼▼▼ Firebase 콘솔에서 복사한 내용으로 아래 'const firebaseConfig = { ... };' 부분을 통째로 바꿔 넣으세요 ▼▼▼
rules_version = '2';
// 포스트잇 워크숍 보드 — Firestore 보안 규칙
// Firebase 콘솔 > Firestore Database > 규칙(Rules) 탭에 이 내용을 통째로 붙여 넣고 '게시'를 누르세요.
//
// 원칙
// - 워크숍 목록은 아무도 볼 수 없고, 워크숍 코드를 아는 사람만 그 워크숍에 들어올 수 있습니다.
// - 워크숍을 만든 사람(또는 관리 링크로 들어온 사람)만 잠금·이름 변경·삭제를 할 수 있습니다.
// - 의견은 작성자 본인과 주최자만 고치거나 지울 수 있고, 위치 이동과 공감은 누구나 할 수 있습니다.
// - 보드가 잠기면 주최자 외에는 아무것도 바꿀 수 없습니다.
service cloud.firestore {
  match /databases/{database}/documents {

    function signedIn() { return request.auth != null; }
    function wsPath(w) { return /databases/$(database)/documents/workshops/$(w); }
    function ws(w) { return get(wsPath(w)).data; }
    function isAdmin(w) {
      return signedIn() && (
        ws(w).owner == request.auth.uid ||
        exists(/databases/$(database)/documents/workshops/$(w)/admins/$(request.auth.uid)));
    }
    function writable(w) { return signedIn() && (ws(w).locked == false || isAdmin(w)); }
    function text(v, max) { return v is string && v.size() > 0 && v.size() <= max; }
    function optText(v, max) { return v is string && v.size() <= max; }
    function num(v, lo, hi) { return v is number && v >= lo && v <= hi; }
    function changed() { return request.resource.data.diff(resource.data).affectedKeys(); }

    match /workshops/{w} {
      allow get: if signedIn();
      allow list: if false;
      allow create: if signedIn()
        && request.resource.data.keys().hasOnly(['title', 'question', 'owner', 'locked', 'createdAt'])
        && request.resource.data.owner == request.auth.uid
        && text(request.resource.data.title, 80)
        && optText(request.resource.data.question, 200)
        && request.resource.data.locked == false
        && request.resource.data.createdAt is number;
      allow update: if isAdmin(w)
        && changed().hasOnly(['title', 'question', 'locked'])
        && text(request.resource.data.title, 80)
        && optText(request.resource.data.question, 200)
        && request.resource.data.locked is bool;
      allow delete: if isAdmin(w);

      // 관리 링크의 비밀 키: 만든 사람만 읽을 수 있음
      match /secret/{docId} {
        allow get: if signedIn() && ws(w).owner == request.auth.uid;
        allow create: if signedIn() && docId == 'key' && ws(w).owner == request.auth.uid
          && request.resource.data.keys().hasOnly(['key'])
          && request.resource.data.key is string && request.resource.data.key.size() >= 20;
        allow delete: if signedIn() && ws(w).owner == request.auth.uid;
        allow list, update: if false;
      }

      // 관리 링크로 들어온 사람: 비밀 키가 맞아야 등록됨
      match /admins/{uid} {
        allow get: if signedIn() && request.auth.uid == uid;
        allow create: if signedIn() && request.auth.uid == uid
          && request.resource.data.keys().hasOnly(['key', 'at'])
          && request.resource.data.key == get(/databases/$(database)/documents/workshops/$(w)/secret/key).data.key;
        allow delete: if signedIn() && request.auth.uid == uid;
        allow list, update: if false;
      }

      match /notes/{n} {
        allow read: if signedIn();
        allow create: if writable(w)
          && request.resource.data.keys().hasOnly(['text', 'color', 'author', 'name', 'x', 'y', 'z', 'createdAt', 'votes'])
          && request.resource.data.author == request.auth.uid
          && text(request.resource.data.text, 200)
          && text(request.resource.data.color, 9)
          && text(request.resource.data.name, 20)
          && num(request.resource.data.x, 0, 1640)
          && num(request.resource.data.y, 0, 1080)
          && num(request.resource.data.z, 0, 1000000000)
          && request.resource.data.createdAt is number
          && request.resource.data.votes == [];
        allow update: if writable(w) && (
          // 위치 이동: 누구나
          (changed().hasOnly(['x', 'y', 'z'])
            && num(request.resource.data.x, 0, 1640)
            && num(request.resource.data.y, 0, 1080)
            && num(request.resource.data.z, 0, 1000000000))
          // 공감: 내 표 하나만 더하거나 뺄 수 있음
          || (changed().hasOnly(['votes'])
            && request.resource.data.votes is list
            && request.resource.data.votes.size() <= 2000
            && ((request.resource.data.votes.toSet().difference(resource.data.votes.toSet()) == [request.auth.uid].toSet()
                 && request.resource.data.votes.size() == resource.data.votes.size() + 1)
             || (resource.data.votes.toSet().difference(request.resource.data.votes.toSet()) == [request.auth.uid].toSet()
                 && request.resource.data.votes.size() == resource.data.votes.size() - 1)))
          // 내용 수정: 작성자 본인이나 주최자
          || ((resource.data.author == request.auth.uid || isAdmin(w))
            && changed().hasOnly(['text', 'color'])
            && text(request.resource.data.text, 200)
            && text(request.resource.data.color, 9))
        );
        allow delete: if writable(w) && (resource.data.author == request.auth.uid || isAdmin(w));
      }

      match /groups/{g} {
        allow read: if signedIn();
        allow create: if writable(w)
          && request.resource.data.keys().hasOnly(['title', 'author', 'x', 'y', 'w', 'h', 'createdAt'])
          && request.resource.data.author == request.auth.uid
          && text(request.resource.data.title, 60)
          && num(request.resource.data.w, 220, 1800)
          && num(request.resource.data.h, 180, 1200)
          && num(request.resource.data.x, 0, 1800)
          && num(request.resource.data.y, 0, 1200)
          && request.resource.data.createdAt is number;
        allow update: if writable(w)
          && changed().hasOnly(['title', 'x', 'y', 'w', 'h'])
          && text(request.resource.data.title, 60)
          && num(request.resource.data.w, 220, 1800)
          && num(request.resource.data.h, 180, 1200)
          && num(request.resource.data.x, 0, 1800)
          && num(request.resource.data.y, 0, 1200);
        allow delete: if writable(w) && (resource.data.author == request.auth.uid || isAdmin(w));
      }
    }
  }
}

// ▲▲▲ 여기까지 바꾸고, 아래 줄은 그대로 두세요 ▲▲▲

export default firebaseConfig;
