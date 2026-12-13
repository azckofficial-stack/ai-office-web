/* AI 비서실 — 프런트엔드
 * Google 로그인(GIS) → 세션 토큰(sessionStorage) → 릴레이 API.
 * 비밀값 없음. 모든 값은 config.js(공개 정보)에서만 읽습니다.
 */
(function () {
  'use strict';

  var CFG = window.AI_OFFICE_CONFIG || {};
  var CLIENT_ID = String(CFG.GOOGLE_CLIENT_ID || '').trim();
  var BASE_URL = String(CFG.RELAY_BASE_URL || '').trim().replace(/\/+$/, '');

  var SESSION_KEY = 'aiOffice.session';
  var TURNS_KEY = 'aiOffice.meetingTurns';
  var DIRECTIVES_KEY = 'aiOffice.directives';
  var HIDDEN_KEY = 'aiOffice.hiddenBefore';
  var VIEW_KEY = 'aiOffice.sceneView';

  var TABS = ['directive', 'room', 'ceo'];
  var VIEWS = ['day', 'sunset', 'night'];
  var PICKLE_SOURCES = ['pickle'];
  var MUSE_SOURCES = ['web', 'agent-room'];

  var DIRECTIVE_POLL_MS = 25000;
  var ROOM_POLL_MS = 28000;

  var PEOPLE = {
    'agent-room': { name: '메타 뮤즈', initial: '🎨', cls: 'muse' },
    web: { name: '메타 뮤즈', initial: '🎨', cls: 'muse' },
    pickle: { name: '피클 AI', initial: '🥒', cls: 'pickle' },
  };

  var TURN_HINTS = {
    4: '4턴이면 기획 → 검토 → 보완 → 정리로 이어져요.',
    6: '6턴이면 기획 → 검토 → 보완 → 확장 → 검토 → 정리로 이어져요.',
    8: '8턴이면 기획과 검토를 두 바퀴 돌고, 마지막에 피클이 정리해요.',
  };

  var $ = function (id) { return document.getElementById(id); };

  var el = {
    loginScreen: $('login-screen'),
    appScreen: $('app-screen'),
    googleButton: $('google-signin'),
    loginFallback: $('login-fallback'),
    loginMessage: $('login-message'),
    serverStatus: $('server-status'),
    userEmail: $('user-email'),
    logout: $('logout-button'),

    tabDirective: $('tab-directive-button'),
    tabRoom: $('tab-room-button'),
    tabCeo: $('tab-ceo-button'),
    panelDirective: $('tab-directive'),
    panelRoom: $('tab-room'),
    panelCeo: $('tab-ceo'),

    scene: $('office-scene'),
    sceneBubble: $('scene-bubble'),
    sceneBubbleBox: $('scene-bubble-box'),
    sceneDot: $('scene-dot'),
    sceneServer: $('scene-server'),
    sceneMeetings: $('scene-meetings'),
    sceneTime: $('scene-time'),
    viewPills: Array.prototype.slice.call(document.querySelectorAll('.view-pill')),
    execPickle: $('exec-pickle'),
    execMuse: $('exec-muse'),
    execPickleText: $('exec-pickle-text'),
    execMuseText: $('exec-muse-text'),
    execPickleNote: $('exec-pickle-note'),
    execMuseNote: $('exec-muse-note'),
    ceoMeeting: $('ceo-meeting'),
    ceoDirective: $('ceo-directive'),
    ceoSync: $('ceo-sync'),

    targetButtons: Array.prototype.slice.call(document.querySelectorAll('.target')),
    directiveThread: $('directive-thread'),
    directiveEmpty: $('directive-empty'),
    directiveInput: $('directive-input'),
    directiveSend: $('directive-send'),
    directiveStatus: $('directive-status'),

    roomGuide: $('room-guide'),
    chatLog: $('chat-log'),
    chatStatus: $('chat-status'),
    chatStatusText: $('chat-status-text'),
    clearRoom: $('clear-room'),
    undoClear: $('undo-clear'),

    modeButtons: Array.prototype.slice.call(document.querySelectorAll('.mode')),
    turnRow: $('turn-row'),
    turnPills: Array.prototype.slice.call(document.querySelectorAll('.pill')),
    turnHint: $('turn-hint'),
    roomInput: $('room-input'),
    roomSend: $('room-send'),

    toast: $('toast'),
  };

  var state = {
    session: null,
    tab: 'directive',
    view: 'day',
    serverUp: null,
    target: 'muse',
    mode: 'single',
    meetingTurns: 4,
    directives: [],
    dirTimer: null,
    roomTimer: null,
    roomItems: [],
    hiddenBefore: null,
    acked: {},
    starting: false,
  };

  /* ── 공통 유틸 ───────────────────────────────────────────── */

  function ApiError(status, message) {
    this.status = status;
    this.message = message;
  }

  function readJson(storage, key, fallback) {
    try {
      var raw = storage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function writeJson(storage, key, value) {
    try { storage.setItem(key, JSON.stringify(value)); } catch (e) { /* private mode */ }
  }

  function timeLabel(iso) {
    if (!iso) return '';
    var date = new Date(iso);
    if (isNaN(date.getTime())) return '';
    return date.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
  }

  var toastTimer = null;
  function toast(message) {
    if (!el.toast) return;
    el.toast.textContent = message;
    el.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.toast.hidden = true; }, 2600);
  }

  function autoGrow(textarea) {
    textarea.style.height = 'auto';
    textarea.style.height = Math.min(textarea.scrollHeight, 132) + 'px';
  }

  function make(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  /* ── API ─────────────────────────────────────────────────── */

  async function api(path, options) {
    options = options || {};
    if (!BASE_URL) throw new ApiError(0, 'config.js의 RELAY_BASE_URL이 비어 있어요.');
    var url = BASE_URL + path;
    if (options.query) {
      var params = Object.keys(options.query)
        .filter(function (key) { return options.query[key] !== undefined && options.query[key] !== null && options.query[key] !== ''; })
        .map(function (key) { return encodeURIComponent(key) + '=' + encodeURIComponent(options.query[key]); });
      if (params.length) url += (url.indexOf('?') === -1 ? '?' : '&') + params.join('&');
    }

    var headers = { Accept: 'application/json' };
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    if (state.session && state.session.token) headers.Authorization = 'Bearer ' + state.session.token;

    var response;
    try {
      response = await fetch(url, {
        method: options.method || 'GET',
        headers: headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        cache: 'no-store',
      });
    } catch (error) {
      throw new ApiError(0, '서버에 닿지 않았어요. 잠시 뒤 다시 해보세요.');
    }

    var data = null;
    try { data = await response.json(); } catch (e) { data = null; }

    if (response.status === 401) {
      forceLogout('세션이 끝났어요. 다시 로그인해 주세요.');
      throw new ApiError(401, '로그인이 필요해요.');
    }
    if (!response.ok) {
      var message = (data && (data.error || data.detail)) || ('요청 실패 (' + response.status + ')');
      if (typeof message !== 'string') message = '입력을 다시 확인해 주세요.';
      throw new ApiError(response.status, message);
    }
    return data;
  }

  /* ── 세션 ────────────────────────────────────────────────── */

  function loadSession() {
    var saved = readJson(sessionStorage, SESSION_KEY, null);
    if (!saved || !saved.token) return null;
    if (saved.expires_at && saved.expires_at * 1000 < Date.now()) {
      sessionStorage.removeItem(SESSION_KEY);
      return null;
    }
    return saved;
  }

  function saveSession(session) {
    state.session = session;
    writeJson(sessionStorage, SESSION_KEY, session);
  }

  function showLogin(message) {
    state.session = null;
    el.appScreen.hidden = true;
    el.loginScreen.hidden = false;
    if (message) {
      el.loginMessage.textContent = message;
      el.loginMessage.hidden = false;
    }
  }

  function forceLogout(message) {
    stopTimers();
    sessionStorage.removeItem(SESSION_KEY);
    state.directives = [];
    state.roomItems = [];
    el.directiveThread.innerHTML = '';
    el.chatLog.innerHTML = '';
    showLogin(message || '다시 로그인해 주세요.');
  }

  function enterApp(session) {
    saveSession(session);
    el.loginMessage.hidden = true;
    el.loginScreen.hidden = true;
    el.appScreen.hidden = false;
    el.userEmail.textContent = session.email || '';
    state.directives = readJson(sessionStorage, DIRECTIVES_KEY, []);
    state.hiddenBefore = sessionStorage.getItem(HIDDEN_KEY) || null;
    state.meetingTurns = normaliseTurns(readJson(sessionStorage, TURNS_KEY, 4));
    setView(state.view);
    renderDirectives();
    renderModeUI();
    updateCeo();
    syncRoom();
    startTimers();
    refreshDirectives();
  }

  function normaliseTurns(value) {
    var turns = parseInt(value, 10);
    return [4, 6, 8].indexOf(turns) >= 0 ? turns : 4;
  }

  function startTimers() {
    stopTimers();
    state.dirTimer = setInterval(function () {
      if (document.visibilityState === 'visible' && state.tab === 'directive') refreshDirectives();
    }, DIRECTIVE_POLL_MS);
    state.roomTimer = setInterval(function () {
      if (document.visibilityState !== 'visible') return;
      syncRoom();
      if (state.tab === 'ceo') checkServer();
    }, ROOM_POLL_MS);
  }

  function stopTimers() {
    clearInterval(state.dirTimer);
    clearInterval(state.roomTimer);
    state.dirTimer = null;
    state.roomTimer = null;
  }

  /* ── Google 로그인 ───────────────────────────────────────── */

  function loadGis() {
    return new Promise(function (resolve, reject) {
      if (window.google && window.google.accounts && window.google.accounts.id) return resolve();
      var script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.onload = function () { resolve(); };
      script.onerror = function () { reject(new Error('gis load failed')); };
      document.head.appendChild(script);
    });
  }

  async function exchangeCredential(credential) {
    if (state.starting) return;
    state.starting = true;
    setLoginBusy(true);
    try {
      var response = await fetch(BASE_URL + '/api/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credential: credential }),
      });
      var data = null;
      try { data = await response.json(); } catch (e) { data = null; }

      if (response.status === 403) throw new ApiError(403, '이 계정은 허용 목록에 없어요. 관리자에게 ALLOWED_EMAILS 추가를 부탁하세요.');
      if (response.status === 401) throw new ApiError(401, 'Google 인증에 실패했어요. 다시 시도해 주세요.');
      if (response.status === 503) throw new ApiError(503, '서버 환경변수가 아직 설정되지 않았어요. Render 설정을 확인하세요.');
      if (!response.ok || !data || !data.session_token) throw new ApiError(response.status, '로그인에 실패했어요.');

      enterApp({
        token: data.session_token,
        email: data.email,
        name: data.name,
        expires_at: data.expires_at,
      });
    } catch (error) {
      showLogin(error.message || '로그인에 실패했어요.');
    } finally {
      state.starting = false;
      setLoginBusy(false);
    }
  }

  function setLoginBusy(busy) {
    el.loginFallback.disabled = !!busy;
    el.loginFallback.textContent = busy ? '로그인 중…' : 'Google로 로그인';
  }

  async function setupLogin() {
    var missing = [];
    if (!CLIENT_ID) missing.push('GOOGLE_CLIENT_ID');
    if (!BASE_URL) missing.push('RELAY_BASE_URL');
    if (missing.length) {
      el.loginFallback.hidden = true;
      el.loginMessage.textContent = 'config.js에 ' + missing.join(' · ') + ' 값을 채워 주세요.';
      el.loginMessage.hidden = false;
      return;
    }

    el.loginFallback.hidden = false;
    try {
      await loadGis();
      window.google.accounts.id.initialize({
        client_id: CLIENT_ID,
        callback: function (response) { exchangeCredential(response.credential); },
        auto_select: false,
        cancel_on_tap_outside: true,
      });
      el.googleButton.hidden = false;
      el.loginFallback.hidden = true;
      window.google.accounts.id.renderButton(el.googleButton, {
        theme: 'outline',
        size: 'large',
        shape: 'pill',
        text: 'signin_with',
        locale: 'ko',
        width: 280,
      });
    } catch (error) {
      el.googleButton.hidden = true;
      el.loginFallback.hidden = false;
      el.loginFallback.addEventListener('click', function () {
        el.loginMessage.textContent = 'Google 로그인 스크립트를 불러오지 못했어요. 네트워크를 확인하고 새로고침해 주세요.';
        el.loginMessage.hidden = false;
      });
    }
  }

  async function checkServer() {
    if (!BASE_URL) {
      el.serverStatus.textContent = '주소 없음';
      state.serverUp = false;
      updateCeo();
      return;
    }
    try {
      var response = await fetch(BASE_URL + '/healthz', { cache: 'no-store' });
      var data = await response.json();
      if (data && data.ok) {
        el.serverStatus.textContent = '정상';
        el.serverStatus.className = 'server-dot is-up';
        state.serverUp = true;
      } else {
        throw new Error('unhealthy');
      }
    } catch (error) {
      el.serverStatus.textContent = '연결 안 됨';
      el.serverStatus.className = 'server-dot is-down';
      state.serverUp = false;
    }
    updateCeo();
  }

  /* ── 탭 ──────────────────────────────────────────────────── */

  var TAB_PARTS = {
    directive: { button: 'tabDirective', panel: 'panelDirective' },
    room: { button: 'tabRoom', panel: 'panelRoom' },
    ceo: { button: 'tabCeo', panel: 'panelCeo' },
  };

  function setTab(tab) {
    if (TABS.indexOf(tab) < 0) tab = 'directive';
    state.tab = tab;
    TABS.forEach(function (name) {
      var parts = TAB_PARTS[name];
      var button = el[parts.button];
      var panel = el[parts.panel];
      var active = name === tab;
      if (!button || !panel) return;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', active ? 'true' : 'false');
      panel.hidden = !active;
      panel.classList.toggle('is-active', active);
    });

    if (tab === 'directive') refreshDirectives();
    else if (tab === 'room') syncRoom();
    else {
      updateCeo();
      syncRoom();
      checkServer();
    }
  }

  /* ── 탭 3 · 대표실 ───────────────────────────────────────── */

  function autoView() {
    var hour = new Date().getHours();
    if (hour >= 19 || hour < 6) return 'night';
    if (hour >= 16) return 'sunset';
    return 'day';
  }

  function normaliseView(value) {
    return VIEWS.indexOf(value) >= 0 ? value : autoView();
  }

  function setView(view) {
    state.view = normaliseView(view);
    if (el.scene) el.scene.dataset.view = state.view;
    el.viewPills.forEach(function (pill) {
      var active = pill.dataset.view === state.view;
      pill.classList.toggle('is-active', active);
      pill.setAttribute('aria-checked', active ? 'true' : 'false');
    });
    try { sessionStorage.setItem(VIEW_KEY, state.view); } catch (e) { /* private mode */ }
  }

  function meetingCount(items) {
    var seen = {};
    var count = 0;
    (items || []).forEach(function (item) {
      if (!item.meeting_id || seen[item.meeting_id]) return;
      seen[item.meeting_id] = true;
      count += 1;
    });
    return count;
  }

  function agentStatus(items, sources) {
    var waiting = (items || []).filter(function (item) {
      return item.status === 'pending' && sources.indexOf(item.source) >= 0;
    });
    if (!waiting.length) return { label: '대기 중', busy: false, meeting: false };
    var meeting = waiting.some(function (item) { return !!item.meeting_id; });
    return { label: meeting ? '회의 진행 중' : '답변 작성 중', busy: true, meeting: meeting };
  }

  function updateCeo() {
    if (!el.scene) return;
    var items = state.roomItems || [];
    var meetings = meetingCount(items);
    var pending = items.filter(function (item) { return item.status === 'pending'; });
    var busy = pending.length > 0;
    var inMeeting = pending.some(function (item) { return !!item.meeting_id; });
    var pickle = agentStatus(items, PICKLE_SOURCES);
    var muse = agentStatus(items, MUSE_SOURCES);
    var countNote = '최근 회의 ' + meetings + '건';

    el.execPickleText.textContent = pickle.label;
    el.execPickleNote.textContent = pickle.busy ? '지금 답을 쓰는 중이에요' : countNote;
    el.execPickle.classList.toggle('is-busy', pickle.busy);
    el.execMuseText.textContent = muse.label;
    el.execMuseNote.textContent = muse.busy ? '지금 기획을 쓰는 중이에요' : countNote;
    el.execMuse.classList.toggle('is-busy', muse.busy);

    el.sceneBubble.textContent = inMeeting ? '회의 진행 중' : (busy ? '작업 중' : '대기 중');
    el.scene.classList.toggle('is-busy', busy);
    el.scene.classList.toggle('is-server-down', state.serverUp === false);
    layoutBubble();

    var serverLabel = state.serverUp === true ? '서버 정상' : (state.serverUp === false ? '서버 끊김' : '서버 확인');
    if (el.sceneServer) el.sceneServer.textContent = serverLabel;
    if (el.sceneMeetings) el.sceneMeetings.textContent = '최근 회의 ' + meetings + '건';
    if (el.sceneTime) el.sceneTime.textContent = timeLabel(new Date().toISOString()) + ' 동기화';
    if (el.ceoSync) {
      el.ceoSync.textContent = serverLabel + ' · ' + countNote + ' · ' + timeLabel(new Date().toISOString()) + ' 기준';
    }
  }

  function layoutBubble() {
    if (!el.sceneBubble || !el.sceneDot) return;
    var boxX = 212;
    var boxW = 120;
    var width = 0;
    try { width = el.sceneBubble.getComputedTextLength(); } catch (e) { width = 0; }
    if (!width) return;
    var start = boxX + Math.max(8, (boxW - (7 + 6 + width)) / 2);
    el.sceneDot.setAttribute('cx', (start + 3.4).toFixed(1));
    el.sceneBubble.setAttribute('text-anchor', 'start');
    el.sceneBubble.setAttribute('x', (start + 12.8).toFixed(1));
  }

  function openMeetingFromCeo() {
    state.mode = 'meeting';
    renderModeUI();
    setTab('room');
    el.roomInput.placeholder = '회의 주제를 입력하세요 (' + state.meetingTurns + '턴)';
    try { el.roomInput.focus({ preventScroll: true }); } catch (e) { /* older browsers */ }
    toast('주제를 적고 ↑ 를 누르면 ' + state.meetingTurns + '턴 회의가 열려요');
  }

  /* ── 탭 1 · 비서실 지시 ──────────────────────────────────── */

  function renderDirectives() {
    el.directiveThread.innerHTML = '';
    if (!state.directives.length) {
      el.directiveThread.appendChild(el.directiveEmpty);
      el.directiveEmpty.hidden = false;
      return;
    }
    state.directives.forEach(function (entry) {
      var person = PEOPLE[entry.source] || PEOPLE.web;

      var question = make('div', 'msg from-user');
      var qCol = make('div', 'bubble-col');
      var qMeta = make('div', 'name-line');
      qMeta.appendChild(make('strong', null, '나'));
      qMeta.appendChild(make('span', 'msg-time', timeLabel(entry.created_at)));
      qCol.appendChild(qMeta);
      qCol.appendChild(make('div', 'bubble', entry.message));
      question.appendChild(qCol);
      el.directiveThread.appendChild(question);

      if (entry.reply) {
        var answer = make('div', 'msg from-agent');
        answer.appendChild(make('span', 'avatar ' + person.cls, person.initial));
        var aCol = make('div', 'bubble-col');
        var aMeta = make('div', 'name-line');
        aMeta.appendChild(make('strong', null, person.name));
        aMeta.appendChild(make('span', 'msg-time', timeLabel(entry.replied_at)));
        aCol.appendChild(aMeta);
        aCol.appendChild(make('div', 'bubble ' + person.cls, entry.reply));
        answer.appendChild(aCol);
        el.directiveThread.appendChild(answer);
      } else {
        var waiting = make('div', 'waiting');
        waiting.appendChild(make('span', 'dot'));
        waiting.appendChild(make('span', null, person.name + '가 보는 중…'));
        el.directiveThread.appendChild(waiting);
      }
    });
    scrollToEnd(el.directiveThread);
  }

  function scrollToEnd(container) {
    if (!container) return;
    container.scrollTop = container.scrollHeight;
  }

  async function sendDirective() {
    var message = el.directiveInput.value.trim();
    if (!message) return;
    if (!state.session) { showLogin('먼저 로그인해 주세요.'); return; }

    el.directiveSend.disabled = true;
    try {
      var data = await api('/api/muse-chat/send', {
        method: 'POST',
        body: { message: message, target: state.target, meeting_turns: 1 },
      });
      var item = data.item;
      state.directives.push({
        id: item.id,
        message: item.message,
        source: item.source,
        created_at: item.created_at,
        reply: null,
        replied_at: null,
      });
      persistDirectives();
      renderDirectives();
      el.directiveInput.value = '';
      autoGrow(el.directiveInput);
      el.directiveStatus.textContent = '보냈어요. 답이 오면 25초 안에 알려드릴게요.';
    } catch (error) {
      toast(error.message);
    } finally {
      el.directiveSend.disabled = false;
    }
  }

  function persistDirectives() {
    writeJson(sessionStorage, DIRECTIVES_KEY, state.directives.slice(-50));
  }

  async function refreshDirectives() {
    if (!state.session) return;
    var waiting = state.directives.filter(function (entry) { return !entry.reply; });
    if (!waiting.length) {
      el.directiveStatus.textContent = '답을 기다리는 지시가 없어요.';
      return;
    }

    try {
      var data = await api('/api/muse-chat/replies', { query: { limit: 100 } });
      var byId = {};
      (data.items || []).forEach(function (item) { byId[item.id] = item; });

      var changed = false;
      var toAck = [];
      state.directives.forEach(function (entry) {
        var found = byId[entry.id];
        if (!entry.reply && found && found.status === 'done' && found.reply) {
          entry.reply = found.reply;
          entry.replied_at = found.replied_at;
          entry.source = found.source;
          changed = true;
          toAck.push(entry.id);
        }
      });

      if (changed) {
        persistDirectives();
        renderDirectives();
        el.directiveStatus.textContent = '답이 도착했어요 (' + timeLabel(new Date().toISOString()) + ')';
      } else {
        el.directiveStatus.textContent = '아직 답을 기다리는 중이에요. 25초마다 확인해요.';
      }

      if (toAck.length) await ackDirectives(toAck);
    } catch (error) {
      if (error.status !== 401) el.directiveStatus.textContent = '확인 실패: ' + error.message;
    }
  }

  async function ackDirectives(ids) {
    var fresh = ids.filter(function (id) { return !state.acked[id]; });
    if (!fresh.length) return;
    try {
      await api('/api/muse-chat/ack', { method: 'POST', body: { ids: fresh } });
      fresh.forEach(function (id) { state.acked[id] = true; });
    } catch (error) {
      /* 확인 표시 실패는 조용히 넘어가고 다음 폴링에서 다시 시도합니다. */
    }
  }

  /* ── 탭 2 · 에이전트 채팅방 ──────────────────────────────── */

  var MEETING_RE = /^\[자동 회의\s*(\d+)\s*\/\s*(\d+)\]\s*주제:\s*([\s\S]*)$/;

  function parseMeeting(text) {
    var match = MEETING_RE.exec(String(text || ''));
    if (!match) return null;
    var rest = match[3] || '';
    var lines = rest.split('\n');
    var topic = (lines[0] || '').trim();
    var remainder = rest.slice((lines[0] || '').length).trim();
    return {
      index: parseInt(match[1], 10),
      max: parseInt(match[2], 10),
      topic: topic,
      remainder: remainder,
    };
  }

  function meetingBadge(index, max) {
    return make('span', 'turn-badge', '회의 ' + index + '/' + max);
  }

  function buildAgentBubble(source, text, timeIso, badge) {
    var person = PEOPLE[source] || PEOPLE.web;
    var row = make('div', 'msg from-agent');
    row.appendChild(make('span', 'avatar ' + person.cls, person.initial));
    var col = make('div', 'bubble-col');
    var meta = make('div', 'name-line');
    meta.appendChild(make('strong', null, person.name));
    if (badge) meta.appendChild(meetingBadge(badge.index, badge.max));
    meta.appendChild(make('span', 'msg-time', timeLabel(timeIso)));
    col.appendChild(meta);
    col.appendChild(make('div', 'bubble ' + person.cls, text));
    row.appendChild(col);
    return row;
  }

  function buildUserBubble(text, timeIso, badge) {
    var row = make('div', 'msg from-user');
    var col = make('div', 'bubble-col');
    var meta = make('div', 'name-line');
    if (badge) meta.appendChild(meetingBadge(badge.index, badge.max));
    meta.appendChild(make('strong', null, '나'));
    meta.appendChild(make('span', 'msg-time', timeLabel(timeIso)));
    col.appendChild(meta);
    col.appendChild(make('div', 'bubble', text));
    row.appendChild(col);
    return row;
  }

  function renderRoom() {
    var items = state.roomItems.filter(function (item) {
      return !state.hiddenBefore || String(item.created_at) > String(state.hiddenBefore);
    });

    el.chatLog.innerHTML = '';
    if (!items.length) {
      el.chatLog.appendChild(make('p', 'empty-note', '아직 대화가 없어요. 첫 질문을 던져 보세요.'));
      updateChatStatus(items);
      return;
    }

    items.forEach(function (item) {
      var meeting = parseMeeting(item.message);
      var person = PEOPLE[item.source] || PEOPLE.web;
      var badge = meeting ? { index: meeting.index, max: meeting.max } : null;
      var isRelayTurn = !!(item.meeting_id && meeting && meeting.index > 1);

      if (isRelayTurn) {
        var delivered = item.status === 'done';
        var line = make(
          'div',
          'relay-badge' + (delivered ? ' done' : ''),
          '🤝 회의 ' + meeting.index + '/' + meeting.max + ' · ' + person.name +
            (delivered ? ' 답변 도착' : '에게 전달 중')
        );
        el.chatLog.appendChild(line);
      } else {
        var question = meeting ? meeting.topic : item.message;
        if (meeting && meeting.remainder) question = meeting.topic + '\n' + meeting.remainder;
        el.chatLog.appendChild(buildUserBubble(question, item.created_at, badge));
      }

      if (item.reply) {
        el.chatLog.appendChild(buildAgentBubble(item.source, item.reply, item.replied_at, badge));
      } else if (!isRelayTurn) {
        var waiting = make('div', 'waiting');
        waiting.appendChild(make('span', 'dot'));
        waiting.appendChild(make('span', null, person.name + '가 답을 쓰는 중…'));
        el.chatLog.appendChild(waiting);
      }
    });

    updateChatStatus(
      items.filter(function (item) { return item.status === 'pending'; })
    );
    el.undoClear.hidden = !state.hiddenBefore;
    scrollToEnd(el.chatLog);
  }

  function updateChatStatus(pendingItems) {
    var waiting = pendingItems && pendingItems.length > 0;
    el.chatStatus.classList.toggle('is-waiting', !!waiting);
    el.chatStatus.classList.toggle('is-idle', !waiting);
    if (waiting) {
      el.chatStatusText.textContent = '다음 답변을 기다려요';
    } else {
      el.chatStatusText.textContent = '동기화됨 · ' + timeLabel(new Date().toISOString());
    }
  }

  async function syncRoom() {
    if (!state.session) return;
    try {
      var data = await api('/api/agent-chat/feed', { query: { limit: 200 } });
      state.roomItems = data.items || [];
      renderRoom();
      updateCeo();
    } catch (error) {
      if (error.status !== 401) {
        el.chatStatusText.textContent = '동기화 실패: ' + error.message;
      }
    }
  }

  async function sendRoom() {
    var message = el.roomInput.value.trim();
    if (!message) return;

    var meeting = state.mode === 'meeting';
    var turns = meeting ? state.meetingTurns : 1;

    el.roomSend.disabled = true;
    try {
      await api('/api/muse-chat/send', {
        method: 'POST',
        body: {
          message: message,
          meeting_turns: turns,
          target: meeting ? 'muse' : 'pickle',
        },
      });
      el.roomInput.value = '';
      autoGrow(el.roomInput);
      toast(meeting ? turns + '턴 회의를 열었어요' : '보냈어요');
      await syncRoom();
    } catch (error) {
      toast(error.message);
    } finally {
      el.roomSend.disabled = false;
    }
  }

  function clearRoom() {
    var latest = null;
    state.roomItems.forEach(function (item) {
      if (!latest || String(item.created_at) > String(latest)) latest = item.created_at;
    });
    if (!latest) {
      toast('정리할 대화가 없어요');
      return;
    }
    state.hiddenBefore = latest;
    sessionStorage.setItem(HIDDEN_KEY, latest);
    renderRoom();
    el.undoClear.hidden = false;
    toast('화면에서만 감췄어요. 서버 기록은 그대로예요.');
  }

  function undoClear() {
    state.hiddenBefore = null;
    sessionStorage.removeItem(HIDDEN_KEY);
    renderRoom();
    el.undoClear.hidden = true;
  }

  /* ── 모드 · 턴 UI ────────────────────────────────────────── */

  function renderModeUI() {
    var isMeeting = state.mode === 'meeting';
    el.modeButtons.forEach(function (button) {
      var active = button.dataset.mode === state.mode;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-checked', active ? 'true' : 'false');
    });
    el.turnRow.hidden = !isMeeting;
    el.turnPills.forEach(function (pill) {
      var active = parseInt(pill.dataset.turns, 10) === state.meetingTurns;
      pill.classList.toggle('is-active', active);
      pill.setAttribute('aria-checked', active ? 'true' : 'false');
    });
    el.turnHint.textContent = TURN_HINTS[state.meetingTurns] || TURN_HINTS[4];

    if (isMeeting) {
      el.roomGuide.textContent = state.meetingTurns + '턴짜리 회의를 열어요. 뮤즈가 기획하면 피클이 실행을 봐요.';
      el.roomInput.placeholder = '회의 주제를 입력하세요 (' + state.meetingTurns + '턴)';
    } else {
      el.roomGuide.textContent = '피클 AI와 메타 뮤즈가 같이 있는 방이에요.';
      el.roomInput.placeholder = '피클 AI에게 한마디…';
    }

    if (!el.panelRoom.hidden) scrollToEnd(el.chatLog);
  }

  /* ── 이벤트 ──────────────────────────────────────────────── */

  function bind() {
    el.tabDirective.addEventListener('click', function () { setTab('directive'); });
    el.tabRoom.addEventListener('click', function () { setTab('room'); });
    if (el.tabCeo) el.tabCeo.addEventListener('click', function () { setTab('ceo'); });

    el.viewPills.forEach(function (pill) {
      pill.addEventListener('click', function () { setView(pill.dataset.view); });
    });
    if (el.ceoMeeting) el.ceoMeeting.addEventListener('click', openMeetingFromCeo);
    if (el.ceoDirective) el.ceoDirective.addEventListener('click', function () { setTab('directive'); });

    el.targetButtons.forEach(function (button) {
      button.addEventListener('click', function () {
        state.target = button.dataset.target === 'pickle' ? 'pickle' : 'muse';
        el.targetButtons.forEach(function (other) {
          var active = other === button;
          other.classList.toggle('is-active', active);
          other.setAttribute('aria-checked', active ? 'true' : 'false');
        });
      });
    });

    el.directiveSend.addEventListener('click', sendDirective);
    el.directiveInput.addEventListener('input', function () { autoGrow(el.directiveInput); });
    el.directiveInput.addEventListener('keydown', function (event) {
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') sendDirective();
    });

    el.modeButtons.forEach(function (button) {
      button.addEventListener('click', function () {
        state.mode = button.dataset.mode === 'meeting' ? 'meeting' : 'single';
        renderModeUI();
        autoGrow(el.roomInput);
      });
    });

    el.turnPills.forEach(function (pill) {
      pill.addEventListener('click', function () {
        state.meetingTurns = normaliseTurns(pill.dataset.turns);
        writeJson(sessionStorage, TURNS_KEY, state.meetingTurns);
        renderModeUI();
      });
    });

    el.roomSend.addEventListener('click', sendRoom);
    el.roomInput.addEventListener('input', function () { autoGrow(el.roomInput); });
    el.roomInput.addEventListener('keydown', function (event) {
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') sendRoom();
    });

    el.clearRoom.addEventListener('click', clearRoom);
    el.undoClear.addEventListener('click', undoClear);

    el.logout.addEventListener('click', function () {
      forceLogout('나왔어요. 다시 들어오려면 로그인해 주세요.');
    });

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState !== 'visible' || !state.session) return;
      if (state.tab === 'directive') refreshDirectives();
      else if (state.tab === 'room') syncRoom();
      else { syncRoom(); checkServer(); }
    });
  }

  /* ── 시작 ────────────────────────────────────────────────── */

  function start() {
    state.view = normaliseView(sessionStorage.getItem(VIEW_KEY));
    bind();
    setView(state.view);
    renderModeUI();
    updateCeo();
    checkServer();

    var session = loadSession();
    if (session) {
      enterApp(session);
    } else {
      showLogin(null);
      setupLogin();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
