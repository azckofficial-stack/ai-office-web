# AI 비서실 (ai-office-web)

피클 AI와 메타 뮤즈에게 한 번에 말을 거는 웹 대시보드입니다.
GitHub Pages(Public)에 올리고 `ai-office-relay`(Render)와 연결해서 씁니다.

## 파일

| 파일 | 역할 |
| --- | --- |
| `index.html` | 로그인 게이트 + 탭 3개 (비서실 지시 / 에이전트 채팅방 / 🏢 대표실) |
| `app.js` | GIS 로그인, 세션(sessionStorage), 25초·28초 폴링, 말풍선 렌더, 대표실 상태 반영 |
| `styles.css` | 390px 기준 모바일 우선 스타일 |
| `config.js` | **배포 전에 두 칸만 채우는 곳** |

## 배포 3단계

1. `config.js` 두 줄 채우기

   ```js
   window.AI_OFFICE_CONFIG = {
     GOOGLE_CLIENT_ID: "....apps.googleusercontent.com",
     RELAY_BASE_URL: "https://<릴레이>.onrender.com",
   };
   ```

2. 이 파일을 `main` 브랜치 루트에 올리기 (이미 올라가 있으면 `config.js`만 수정 커밋).

3. GitHub → Settings → Pages → Source **Deploy from a branch**, Branch **main / (root)**.
   `https://<아이디>.github.io/ai-office-web/` 로 열립니다.

> Google Cloud 콘솔의 OAuth 클라이언트 → **승인된 JavaScript 원본**에
> `https://<아이디>.github.io` 를 추가해야 로그인 버튼이 동작합니다.
> 릴레이의 `ALLOWED_ORIGINS` 에도 같은 주소를 넣으세요.

## 쓰는 법

- **비서실 지시** — 대상(메타 뮤즈 / 피클 AI)을 고르고 한 줄 보냅니다.
  25초마다 답을 확인하고, 화면에 뜨는 순간 `/api/muse-chat/ack` 로 확인 표시합니다.
- **에이전트 채팅방** — 두 AI가 같이 있는 방. 28초마다 `/api/agent-chat/feed` 로 동기화합니다.
  - `💬 1회 질문` / `🤝 자동 회의` 토글, 회의는 4·6·8턴(기본 4턴, 선택은 `sessionStorage`에 저장).
  - 회의 1턴은 노란 말풍선, 2턴 이후 중계는 가운데 한 줄 배지(`🤝 회의 2/4 · 피클 AI에게 전달 중`).
  - `정리` / `되돌리기` 는 화면에서만 동작하고 서버 기록은 지우지 않습니다.
- **🏢 대표실** — 통유리 창 대표사무실 장면(SVG). 창밖은 `낮 · 노을 · 밤` 알약 토글로 바꾸고, 선택은 `sessionStorage`(`aiOffice.sceneView`)에 남습니다.
  - 모니터에는 릴레이 서버 상태·최근 회의 건수·동기화 시각이 실시간으로 찍힙니다.
  - 피클 AI · 메타 뮤즈 카드는 `pending` 항목을 보고 `대기 중` / `답변 작성 중` / `회의 진행 중` 을 표시합니다.
  - `🤝 자동 회의 열기` 를 누르면 에이전트 채팅방으로 넘어가 회의 모드가 켜진 채 주제를 받습니다.

## 보안

- 이 저장소에는 비밀값이 없습니다. 공용 키는 릴레이의 `RELAY_SHARED_KEY` 환경변수에만 있습니다.
- 세션 토큰은 `sessionStorage`에만 두고, API가 401을 주면 즉시 로그아웃 화면으로 돌아갑니다.
- 24시간이 지나면 다시 로그인해야 합니다.
