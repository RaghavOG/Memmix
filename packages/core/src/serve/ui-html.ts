export const LOCAL_UI_HTML = `<!DOCTYPE html>
<html lang="en" class="dark">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Memmix Local Command Center</title>
  <style>
    :root {
      --bg: #080a0d;
      --panel: #0b0e12;
      --panel-2: #0f1318;
      --card-sub: #080a0d;
      --border: #1f2733;
      --border-hi: #2b3647;
      --text: #e2e8f0;
      --muted: #94a3b8;
      --dim: #64748b;
      --amber: #f59e0b;
      --emerald: #10b981;
      --sky: #38bdf8;
      --orange: #fb923c;
      --rose: #f43f5e;
      --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
      --sans: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    html.theme-light {
      --bg: #f4f6f9;
      --panel: #ffffff;
      --panel-2: #f8fafc;
      --card-sub: #f1f5f9;
      --border: #e2e8f0;
      --border-hi: #cbd5e1;
      --text: #0f172a;
      --muted: #475569;
      --dim: #64748b;
    }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; height: 100%; background: var(--bg); color: var(--text); font-family: var(--sans); font-size: 13px; }
    button, input, select, textarea { font-family: inherit; color: inherit; }
    a { color: inherit; text-decoration: none; }
    .mono { font-family: var(--mono); }
    .app { display: flex; height: 100vh; overflow: hidden; }
    .sidebar { width: 224px; background: var(--panel); border-right: 1px solid var(--border); display: flex; flex-direction: column; flex-shrink: 0; }
    .brand { padding: 14px 16px; border-bottom: 1px solid var(--border); display: flex; align-items: center; gap: 10px; }
    .brand-mark { width: 30px; height: 30px; border: 1px solid rgba(245,158,11,0.55); background: rgba(245,158,11,0.12); color: #f59e0b; font-family: var(--mono); font-weight: 700; display: flex; align-items: center; justify-content: center; font-size: 14px; }
    .nav { padding: 10px 8px; flex: 1; display: flex; flex-direction: column; gap: 3px; overflow-y: auto; }
    .nav-btn { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; background: transparent; border: 1px solid transparent; padding: 8px 10px; text-align: left; cursor: pointer; color: var(--muted); font-size: 12.5px; transition: all 0.12s; }
    .nav-btn:hover { color: var(--text); background: rgba(148,163,184,0.08); }
    .nav-btn.active { color: #f59e0b; background: rgba(245,158,11,0.12); border-color: rgba(245,158,11,0.35); }
    .pill { font-family: var(--mono); font-size: 10px; padding: 1px 6px; border: 1px solid var(--border-hi); background: var(--panel-2); color: var(--muted); }
    .sidebar-foot { padding: 10px 14px; border-top: 1px solid var(--border); font-family: var(--mono); font-size: 10px; color: var(--dim); }
    .main { flex: 1; display: flex; flex-direction: column; min-width: 0; overflow: hidden; }
    .topbar { height: 52px; border-bottom: 1px solid var(--border); background: var(--panel); padding: 0 18px; display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-shrink: 0; }
    .search-box { flex: 1; max-width: 420px; position: relative; }
    .search-box input { width: 100%; background: var(--bg); border: 1px solid var(--border); padding: 7px 60px 7px 12px; font-family: var(--mono); font-size: 12px; outline: none; }
    .search-box input:focus { border-color: rgba(245,158,11,0.65); }
    .kbd-hint { position: absolute; right: 8px; top: 50%; transform: translateY(-50%); font-family: var(--mono); font-size: 10px; color: var(--dim); border: 1px solid var(--border); padding: 1px 5px; }
    .btn { background: var(--panel-2); border: 1px solid var(--border-hi); padding: 6px 10px; font-size: 12px; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; color: var(--text); }
    .btn:hover { border-color: var(--amber); color: #f59e0b; }
    .btn-primary { background: var(--amber); border-color: var(--amber); color: #080a0d; font-weight: 600; }
    .btn-primary:hover { background: #fbbf24; color: #080a0d; }
    .btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .content { flex: 1; overflow-y: auto; padding: 20px; }
    .grid { display: grid; gap: 12px; }
    .cols-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .cols-3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .cols-6 { grid-template-columns: repeat(6, minmax(0, 1fr)); }
    .card { background: var(--panel); border: 1px solid var(--border); padding: 14px; }
    .card-click { cursor: pointer; transition: border-color 0.12s; }
    .card-click:hover { border-color: rgba(245,158,11,0.55); }
    .label { font-family: var(--mono); font-size: 10px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--dim); }
    .metric-val { font-size: 21px; font-weight: 700; margin-top: 6px; font-family: var(--mono); display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; }
    .delta-pos { font-size: 10.5px; color: #10b981; font-weight: 600; }
    .delta-neg { font-size: 10.5px; color: #f43f5e; font-weight: 600; }
    .badge { display: inline-flex; align-items: center; gap: 5px; padding: 2px 6px; font-family: var(--mono); font-size: 10px; border: 1px solid var(--border-hi); }
    .b-antigravity { color: #f59e0b; border-color: rgba(245,158,11,0.4); background: rgba(245,158,11,0.1); }
    .b-claude-code { color: #fb923c; border-color: rgba(251,146,60,0.4); background: rgba(251,146,60,0.1); }
    .b-codex { color: #10b981; border-color: rgba(16,185,129,0.4); background: rgba(16,185,129,0.1); }
    .b-cursor { color: #38bdf8; border-color: rgba(56,189,248,0.4); background: rgba(56,189,248,0.1); }
    .b-gemini-cli { color: #818cf8; border-color: rgba(129,140,248,0.4); background: rgba(129,140,248,0.1); }
    .b-copilot-cli { color: #a78bfa; border-color: rgba(167,139,250,0.4); background: rgba(167,139,250,0.1); }
    .b-chatgpt { color: #2dd4bf; border-color: rgba(45,212,191,0.4); background: rgba(45,212,191,0.1); }
    .b-claude-web { color: #fb7185; border-color: rgba(251,113,133,0.4); background: rgba(251,113,133,0.1); }
    .b-live { color: #10b981; border-color: rgba(16,185,129,0.45); background: rgba(16,185,129,0.12); }
    .b-warn { color: #f43f5e; border-color: rgba(244,63,94,0.4); background: rgba(244,63,94,0.1); }
    .dot { width: 7px; height: 7px; border-radius: 50%; display: inline-block; background: var(--emerald); }
    .bar-track { height: 6px; background: rgba(148,163,184,0.14); overflow: hidden; margin-top: 5px; display: flex; }
    .bar-fill { height: 100%; background: var(--amber); }
    .bar-fail { height: 100%; background: var(--rose); }
    .split-sessions { display: grid; grid-template-columns: 300px minmax(0, 1fr); height: 100%; margin: -20px; }
    .sess-list { border-right: 1px solid var(--border); background: var(--panel); overflow-y: auto; display: flex; flex-direction: column; }
    .sess-item { padding: 7px 10px; border-bottom: 1px solid var(--border); cursor: pointer; text-align: left; background: transparent; border-left: 2px solid transparent; width: 100%; border-top: 0; border-right: 0; display: block; }
    .sess-item:hover { background: rgba(148,163,184,0.07); }
    .sess-item.active { background: rgba(245,158,11,0.09); border-left-color: var(--amber); }
    .sess-title-clamp { font-weight: 600; font-size: 12px; margin-top: 3px; line-height: 1.3; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .sess-detail-wrap { position: relative; min-width: 0; height: 100%; overflow: hidden; display: flex; flex-direction: column; }
    .sess-detail { overflow-y: auto; padding: 18px 20px 64px; display: flex; flex-direction: column; gap: 12px; flex: 1; }
    .jump-bar { position: sticky; bottom: 10px; margin-left: auto; z-index: 15; display: inline-flex; gap: 6px; padding: 4px; background: var(--panel); border: 1px solid var(--border-hi); box-shadow: 0 4px 16px rgba(0,0,0,0.35); }
    .prov-icon { width: 12px; height: 12px; flex-shrink: 0; display: inline-block; vertical-align: -1px; }
    .msg { border: 1px solid var(--border); border-left-width: 3px; background: var(--panel-2); padding: 12px 14px; }
    .msg-user { border-left-color: var(--amber); }
    .msg-assistant { border-left-color: var(--emerald); }
    .msg-system { border-left-color: var(--dim); }
    .msg-tool { border-left-color: var(--sky); }
    .msg-body { word-break: break-word; line-height: 1.6; margin-top: 8px; font-size: 13px; }
    .md-p { margin: 0 0 8px; }
    .md-p:last-child { margin-bottom: 0; }
    .md-h1, .md-h2, .md-h3, .md-h4 { margin: 12px 0 6px; font-weight: 700; line-height: 1.3; color: var(--text); }
    .md-h1 { font-size: 17px; }
    .md-h2 { font-size: 15px; }
    .md-h3 { font-size: 13.5px; color: #f59e0b; }
    .md-h4 { font-size: 12.5px; color: var(--muted); }
    .md-ul, .md-ol { margin: 4px 0 8px; padding-left: 20px; }
    .md-ul li, .md-ol li { margin: 3px 0; }
    .md-hr { border: 0; border-top: 1px solid var(--border); margin: 10px 0; }
    .md-quote { border-left: 3px solid var(--border-hi); margin: 6px 0; padding: 4px 10px; color: var(--muted); background: rgba(148,163,184,0.05); }
    .md-inline-code { font-family: var(--mono); font-size: 11.5px; padding: 1px 5px; border: 1px solid var(--border); background: var(--bg); color: #f59e0b; border-radius: 3px; }
    .md-link { color: #38bdf8; text-decoration: underline; text-underline-offset: 2px; }
    .md-code-wrap { margin: 8px 0; border: 1px solid var(--border); background: var(--bg); overflow: hidden; }
    .md-code-head { display: flex; align-items: center; justify-content: space-between; padding: 4px 10px; border-bottom: 1px solid var(--border); background: rgba(148,163,184,0.06); font-family: var(--mono); font-size: 10.5px; color: var(--dim); }
    .md-code-pre { margin: 0; padding: 10px 12px; font-family: var(--mono); font-size: 11.5px; overflow-x: auto; white-space: pre; line-height: 1.5; }
    .code-box { background: var(--bg); border: 1px solid var(--border); padding: 10px 12px; font-family: var(--mono); font-size: 11.5px; overflow-x: auto; white-space: pre-wrap; }
    .diff-box { background: var(--bg); border: 1px solid var(--border); font-family: var(--mono); font-size: 11px; overflow-x: auto; margin-top: 6px; }
    .diff-del { background: rgba(244,63,94,0.16); color: #fda4af; padding: 2px 10px; white-space: pre-wrap; }
    .diff-add { background: rgba(16,185,129,0.15); color: #6ee7b7; padding: 2px 10px; white-space: pre-wrap; }
    .diff-ctx { color: var(--muted); padding: 2px 10px; white-space: pre-wrap; }
    html.theme-light .diff-del { color: #be123c; }
    html.theme-light .diff-add { color: #047857; }
    .tabs { display: inline-flex; border: 1px solid var(--border); background: var(--panel); padding: 2px; gap: 2px; flex-wrap: wrap; }
    .tab-btn { background: transparent; border: 0; padding: 4px 8px; font-family: var(--mono); font-size: 10.5px; color: var(--muted); cursor: pointer; }
    .tab-btn.active { background: rgba(245,158,11,0.18); color: #f59e0b; font-weight: 600; }
    .modal-backdrop { position: fixed; inset: 0; z-index: 60; background: rgba(15,23,42,0.45); backdrop-filter: blur(8px); display: flex; align-items: center; justify-content: center; padding: 16px; }
    .modal { width: 100%; max-width: 600px; background: var(--panel-2); border: 1px solid var(--border-hi); padding: 18px; max-height: 85vh; overflow-y: auto; }
    .row { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
    .toast { position: fixed; right: 18px; bottom: 18px; z-index: 80; background: #111827; border: 1px solid rgba(16,185,129,0.5); color: #a7f3d0; padding: 10px 14px; font-family: var(--mono); font-size: 11.5px; }
    details summary { cursor: pointer; font-family: var(--mono); font-size: 11px; color: var(--muted); }
    @media (max-width: 1080px) {
      .cols-6 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
      .cols-3 { grid-template-columns: 1fr; }
      .cols-2 { grid-template-columns: 1fr; }
      .split-sessions { grid-template-columns: 1fr; height: auto; }
      .sidebar { width: 184px; }
    }
    @media (max-width: 720px) {
      .sidebar { display: none; }
    }
  </style>
</head>
<body>
  <div class="app">
    <aside class="sidebar">
      <div class="brand">
        <div class="brand-mark">M</div>
        <div>
          <div style="font-weight:700; letter-spacing:-0.02em;">MEMMIX <span class="pill">LOCAL</span></div>
          <div class="mono" style="font-size:10px; color:var(--dim);">127.0.0.1 Command Center</div>
        </div>
      </div>
      <nav class="nav" id="nav">
        <button class="nav-btn active" data-view="pulse"><span>Pulse Overview</span><span class="pill" id="badge-live">0</span></button>
        <button class="nav-btn" data-view="sessions"><span>Sessions</span><span class="pill" id="badge-sessions">0</span></button>
        <button class="nav-btn" data-view="search"><span>Full-Text Search</span><span class="pill">FTS5</span></button>
        <button class="nav-btn" data-view="analytics"><span>Token &amp; Cost</span></button>
        <button class="nav-btn" data-view="projects"><span>Projects</span><span class="pill" id="badge-projects">0</span></button>
        <button class="nav-btn" data-view="facts"><span>Facts &amp; Fixes</span><span class="pill" id="badge-facts">0</span></button>
        <button class="nav-btn" data-view="knowledge"><span>Knowledge</span><span class="pill" id="badge-knowledge">0</span></button>
        <button class="nav-btn" data-view="gallery"><span>Artifact Gallery</span><span class="pill" id="badge-gallery">0</span></button>
        <button class="nav-btn" data-view="vault"><span>Vault &amp; Sync</span></button>
        <button class="nav-btn" data-view="settings"><span>Settings</span></button>
      </nav>
      <div class="sidebar-foot" id="sidebar-foot">
        Device: detecting...<br/>
        100% local · localhost only
      </div>
    </aside>

    <div class="main">
      <header class="topbar">
        <div class="row" style="gap:10px;">
          <strong id="view-title" style="font-size:14px;">Pulse Overview</strong>
          <span class="badge b-live" id="sse-badge"><span class="dot"></span> Live SSE</span>
        </div>
        <div class="search-box">
          <input id="global-search" placeholder="Search every message, tool, project..." />
          <span class="kbd-hint">Ctrl+K</span>
        </div>
        <div class="row" style="gap:6px;">
          <button class="btn" id="btn-new-sess">+ New Session</button>
          <button class="btn" id="btn-palette">Commands</button>
          <button class="btn" id="btn-theme">Theme</button>
          <button class="btn btn-primary" id="btn-sync-top">Sync Now</button>
        </div>
      </header>
      <main class="content" id="content">Loading local sessions...</main>
    </div>
  </div>

  <div id="modal-root" style="display:none;"></div>
  <div id="toast" class="toast" style="display:none;"></div>

  <script>
    (function () {
      var savedTheme = (window.localStorage && window.localStorage.getItem('memmix_theme')) || 'dark';
      if (savedTheme === 'light') document.documentElement.classList.add('theme-light');

      var state = {
        view: 'pulse',
        range: '7',
        spendTab: 'model',
        providerFilter: 'all',
        factFilter: 'all',
        sessionSearch: '',
        selectedSessionId: null,
        cleanMode: true,
        overview: null,
        sessions: [],
        projects: [],
        facts: [],
        gallery: [],
        config: null,
        detail: null,
        searchResult: null,
        knowledge: null,
        knowledgeQuery: '',
        knowledgeHits: null,
        knowledgeProject: null
      };

      function esc(s) {
        return String(s == null ? '' : s)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;');
      }

      function fmtTok(n) {
        n = Number(n || 0);
        if (n >= 1000000) return (n / 1000000).toFixed(2) + 'M';
        if (n >= 1000) return (n / 1000).toFixed(1) + 'K';
        return String(n);
      }

      function fmtCost(n) {
        n = Number(n || 0);
        if (n === 0) return '$0.00';
        if (n < 0.01) return '$' + n.toFixed(4);
        return '$' + n.toFixed(2);
      }

      function fmtDur(sec) {
        sec = Math.max(0, Number(sec || 0));
        if (sec < 60) return sec + 's';
        var m = Math.floor(sec / 60);
        var s = sec % 60;
        if (m < 60) return m + 'm ' + (s < 10 ? '0' : '') + s + 's';
        var h = Math.floor(m / 60);
        return h + 'h ' + (m % 60) + 'm';
      }

      function relTime(iso) {
        var ms = Date.now() - new Date(iso).getTime();
        if (isNaN(ms) || ms < 0) return 'just now';
        var mins = Math.floor(ms / 60000);
        if (mins < 2) return 'just now';
        if (mins < 60) return mins + 'm ago';
        var hrs = Math.floor(mins / 60);
        if (hrs < 48) return hrs + 'h ago';
        return Math.floor(hrs / 24) + 'd ago';
      }

      var PROV_NAMES = {
        'antigravity': 'Antigravity',
        'claude-code': 'Claude Code',
        'codex': 'OpenAI Codex',
        'cursor': 'Cursor',
        'gemini-cli': 'Gemini CLI',
        'copilot-cli': 'Copilot CLI',
        'chatgpt': 'ChatGPT',
        'claude-web': 'Claude.ai'
      };

      var PROV_ICONS = {
        'antigravity': '<svg class="prov-icon" viewBox="0 0 16 16" fill="none"><path d="M8 1.5L13.5 13.5H10.7L8 7.4L5.3 13.5H2.5L8 1.5Z" fill="currentColor"/><circle cx="8" cy="12" r="1.4" fill="currentColor"/></svg>',
        'claude-code': '<svg class="prov-icon" viewBox="0 0 16 16" fill="none"><path d="M8 1.5L9.4 6.2L14 4.8L10.3 8L14 11.2L9.4 9.8L8 14.5L6.6 9.8L2 11.2L5.7 8L2 4.8L6.6 6.2L8 1.5Z" fill="currentColor"/></svg>',
        'codex': '<svg class="prov-icon" viewBox="0 0 16 16" fill="none"><path d="M3 4L7 8L3 12" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M8.5 12H13" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
        'cursor': '<svg class="prov-icon" viewBox="0 0 16 16" fill="none"><path d="M3 2L13 7.5L8.2 9L6.7 13.8L3 2Z" fill="currentColor"/></svg>',
        'gemini-cli': '<svg class="prov-icon" viewBox="0 0 16 16" fill="none"><path d="M8 1C8.5 5 11 7.5 15 8C11 8.5 8.5 11 8 15C7.5 11 5 8.5 1 8C5 7.5 7.5 5 8 1Z" fill="currentColor"/></svg>',
        'copilot-cli': '<svg class="prov-icon" viewBox="0 0 16 16" fill="none"><rect x="2" y="4.5" width="12" height="7" rx="3" stroke="currentColor" stroke-width="1.5"/><circle cx="6" cy="8" r="1.2" fill="currentColor"/><circle cx="10" cy="8" r="1.2" fill="currentColor"/></svg>',
        'chatgpt': '<svg class="prov-icon" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="5.5" stroke="currentColor" stroke-width="1.5" stroke-dasharray="3 2"/><circle cx="8" cy="8" r="2" fill="currentColor"/></svg>',
        'claude-web': '<svg class="prov-icon" viewBox="0 0 16 16" fill="none"><path d="M8 1.5L9.4 6.2L14 4.8L10.3 8L14 11.2L9.4 9.8L8 14.5L6.6 9.8L2 11.2L5.7 8L2 4.8L6.6 6.2L8 1.5Z" fill="currentColor"/></svg>'
      };

      function provBadge(p) {
        var cls = 'b-' + p;
        var label = PROV_NAMES[p] || p;
        var icon = PROV_ICONS[p] || '';
        return '<span class="badge ' + cls + '">' + icon + '<span>' + esc(label) + '</span></span>';
      }

      function stripNoiseTags(text) {
        if (!text) return '';
        return String(text)
          .replace(/<ADDITIONAL_METADATA>[\\s\\S]*?<\\/ADDITIONAL_METADATA>/gi, '')
          .replace(/<USER_SETTINGS_CHANGE>[\\s\\S]*?<\\/USER_SETTINGS_CHANGE>/gi, '')
          .replace(/<\\/?USER_REQUEST>/gi, '')
          .trim();
      }

      function formatInlineMd(escaped) {
        var bt = String.fromCharCode(96);
        var out = escaped;
        out = out.replace(new RegExp(bt + '([^' + bt + ']+)' + bt, 'g'), '<code class="md-inline-code">$1</code>');
        out = out.replace(/\\*\\*([^*]+)\\*\\*/g, '<strong>$1</strong>');
        out = out.replace(/(^|[^*])\\*([^*\\n]+)\\*/g, '$1<em>$2</em>');
        out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');
        out = out.replace(/\\[([^\\]]+)\\]\\((https?:\\/\\/[^)\\s]+|file:\\/\\/\\/[^)\\s]+)\\)/g, function (_m, label, url) {
          var targetAttr = url.indexOf('http') === 0 ? ' target="_blank" rel="noopener noreferrer"' : '';
          return '<a class="md-link" href="' + url + '"' + targetAttr + '>' + label + '</a>';
        });
        return out;
      }

      function renderMarkdown(rawText) {
        var src = state.cleanMode ? stripNoiseTags(rawText) : String(rawText || '');
        if (!src) return '';
        var bt3 = String.fromCharCode(96, 96, 96);
        var parts = src.split(bt3);
        var html = [];
        for (var i = 0; i < parts.length; i++) {
          if (i % 2 === 1) {
            var block = parts[i];
            var nl = block.indexOf('\\n');
            var lang = '';
            var codeBody = block;
            if (nl !== -1 && /^[a-zA-Z0-9_+-]{1,24}$/.test(block.slice(0, nl).trim())) {
              lang = block.slice(0, nl).trim();
              codeBody = block.slice(nl + 1);
            }
            var idx = (window.__memmixCodeBlocks = window.__memmixCodeBlocks || []).push(codeBody.replace(/\\n$/, '')) - 1;
            html.push(
              '<div class="md-code-wrap">' +
                '<div class="md-code-head"><span>' + esc(lang || 'code') + '</span><button class="tab-btn" onclick="window.__copyCode(' + idx + ')">Copy</button></div>' +
                '<pre class="md-code-pre">' + esc(codeBody.replace(/\\n$/, '')) + '</pre>' +
              '</div>'
            );
          } else {
            var lines = parts[i].split(/\\r?\\n/);
            var inUl = false;
            var inOl = false;
            var paraBuf = [];
            var flushPara = function () {
              if (paraBuf.length) {
                html.push('<p class="md-p">' + paraBuf.join('<br/>') + '</p>');
                paraBuf = [];
              }
            };
            var closeLists = function () {
              if (inUl) { html.push('</ul>'); inUl = false; }
              if (inOl) { html.push('</ol>'); inOl = false; }
            };
            for (var j = 0; j < lines.length; j++) {
              var rawLn = lines[j];
              var trimmed = rawLn.trim();
              if (!trimmed) { flushPara(); closeLists(); continue; }
              if (/^---+$/.test(trimmed)) { flushPara(); closeLists(); html.push('<hr class="md-hr"/>'); continue; }
              var hm = trimmed.match(/^(#{1,4})\\s+(.+)$/);
              if (hm) {
                flushPara(); closeLists();
                var lvl = hm[1].length;
                html.push('<h' + lvl + ' class="md-h' + lvl + '">' + formatInlineMd(esc(hm[2])) + '</h' + lvl + '>');
                continue;
              }
              if (/^>\\s?/.test(trimmed)) {
                flushPara(); closeLists();
                html.push('<div class="md-quote">' + formatInlineMd(esc(trimmed.replace(/^>\\s?/, ''))) + '</div>');
                continue;
              }
              var ulm = rawLn.match(/^\\s*[-*]\\s+(.+)$/);
              if (ulm) {
                flushPara();
                if (inOl) { html.push('</ol>'); inOl = false; }
                if (!inUl) { html.push('<ul class="md-ul">'); inUl = true; }
                html.push('<li>' + formatInlineMd(esc(ulm[1])) + '</li>');
                continue;
              }
              var olm = rawLn.match(/^\\s*\\d+\\.\\s+(.+)$/);
              if (olm) {
                flushPara();
                if (inUl) { html.push('</ul>'); inUl = false; }
                if (!inOl) { html.push('<ol class="md-ol">'); inOl = true; }
                html.push('<li>' + formatInlineMd(esc(olm[1])) + '</li>');
                continue;
              }
              closeLists();
              paraBuf.push(formatInlineMd(esc(rawLn)));
            }
            flushPara();
            closeLists();
          }
        }
        return html.join('');
      }

      function deltaTag(val, invertGood) {
        if (val === null || val === undefined) return '';
        var sign = val > 0 ? '+' : '';
        var good = invertGood ? val <= 0 : val >= 0;
        return '<span class="' + (good ? 'delta-pos' : 'delta-neg') + '">' + sign + val + '%</span>';
      }

      function toast(msg) {
        var el = document.getElementById('toast');
        el.textContent = msg;
        el.style.display = 'block';
        clearTimeout(window.__memmixToast);
        window.__memmixToast = setTimeout(function () { el.style.display = 'none'; }, 3000);
      }

      var MEMMIX_TOKEN = (function () {
        var m = document.querySelector('meta[name="memmix-token"]');
        return m ? m.getAttribute('content') || '' : '';
      })();

      // Single fetch wrapper: every request carries the per-launch token; writes are JSON.
      function authFetch(path, opts) {
        opts = opts || {};
        var headers = {};
        if (opts.headers) {
          Object.keys(opts.headers).forEach(function (k) { headers[k] = opts.headers[k]; });
        }
        headers['X-Memmix-Token'] = MEMMIX_TOKEN;
        var method = (opts.method || 'GET').toUpperCase();
        if (method !== 'GET' && method !== 'HEAD') {
          var hasType = Object.keys(headers).some(function (k) { return k.toLowerCase() === 'content-type'; });
          if (!hasType) headers['Content-Type'] = 'application/json';
          if (opts.body === undefined) opts.body = '{}';
        }
        var merged = {};
        Object.keys(opts).forEach(function (k) { merged[k] = opts[k]; });
        merged.headers = headers;
        merged.credentials = 'same-origin';
        return fetch(path, merged);
      }

      function artifactUrl(filePath) {
        return '/api/artifact?path=' + encodeURIComponent(filePath) + '&token=' + encodeURIComponent(MEMMIX_TOKEN);
      }

      function api(path, opts) {
        return authFetch(path, opts).then(function (r) {
          return r.json().then(function (d) {
            if (!r.ok) throw new Error(d.error || ('HTTP ' + r.status));
            return d;
          });
        });
      }

      function copyText(text, label) {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(function () { toast(label || 'Copied to clipboard'); });
        } else {
          toast('Copy unavailable in this browser context');
        }
      }

      function sparkSvg(vals, color) {
        if (!vals || vals.length < 2) vals = [0, 1, 0, 2, 1];
        var max = Math.max.apply(null, vals.concat([1]));
        var w = 140, h = 24;
        var pts = vals.map(function (v, i) {
          var x = (i / Math.max(1, vals.length - 1)) * w;
          var y = h - 3 - ((v / max) * (h - 6));
          return x.toFixed(1) + ',' + y.toFixed(1);
        }).join(' ');
        return '<svg width="100%" height="24" viewBox="0 0 140 24" preserveAspectRatio="none"><polyline fill="none" stroke="' + (color || '#f59e0b') + '" stroke-width="1.6" points="' + pts + '"/></svg>';
      }

      function renderDiffBlock(tc) {
        var inp = tc.input;
        if (!inp) return '';
        if (typeof inp === 'string') {
          try { inp = JSON.parse(inp); } catch (e) { inp = { raw: inp }; }
        }
        var oldTxt = inp.old_string || inp.TargetContent || inp.oldText || inp.old_str || '';
        var newTxt = inp.new_string || inp.ReplacementContent || inp.newText || inp.new_str || inp.content || inp.CodeContent || '';
        var patchTxt = inp.patch || inp.diff || inp.raw || '';
        if (!oldTxt && !newTxt && !patchTxt) {
          return '<div class="code-box" style="margin-top:6px;">' + esc(JSON.stringify(inp, null, 2).slice(0, 2000)) + '</div>';
        }

        var linesHtml = '';
        if (oldTxt || newTxt) {
          if (oldTxt) {
            oldTxt.split(/\\r?\\n/).slice(0, 40).forEach(function (ln) {
              linesHtml += '<div class="diff-del">- ' + esc(ln) + '</div>';
            });
          }
          if (newTxt) {
            newTxt.split(/\\r?\\n/).slice(0, 60).forEach(function (ln) {
              linesHtml += '<div class="diff-add">+ ' + esc(ln) + '</div>';
            });
          }
        } else if (patchTxt) {
          patchTxt.split(/\\r?\\n/).slice(0, 80).forEach(function (ln) {
            var cls = ln.charAt(0) === '+' ? 'diff-add' : ln.charAt(0) === '-' ? 'diff-del' : 'diff-ctx';
            linesHtml += '<div class="' + cls + '">' + esc(ln) + '</div>';
          });
        }
        var fileLabel = inp.file_path || inp.TargetFile || inp.path || '';
        return '<div class="diff-box">' +
          (fileLabel ? '<div class="diff-ctx" style="border-bottom:1px solid var(--border); font-weight:600;">' + esc(fileLabel) + '</div>' : '') +
          linesHtml +
        '</div>';
      }

      function loadAll(opts) {
        var fromSse = opts && opts.fromSse;
        loadKnowledge();
        var prevDetail = document.querySelector('.sess-detail');
        var prevList = document.querySelector('.sess-list');
        var savedDetailTop = prevDetail ? prevDetail.scrollTop : null;
        var savedDetailNearBottom = prevDetail ? (prevDetail.scrollHeight - prevDetail.scrollTop - prevDetail.clientHeight) < 80 : false;
        var savedListTop = prevList ? prevList.scrollTop : null;

        return Promise.all([
          api('/api/overview?range=' + encodeURIComponent(state.range)),
          api('/api/sessions'),
          api('/api/projects'),
          api('/api/facts'),
          api('/api/gallery'),
          api('/api/config')
        ]).then(function (res) {
          state.overview = res[0];
          state.sessions = res[1].sessions || [];
          state.projects = res[2].projects || [];
          state.facts = res[3].facts || [];
          state.gallery = res[4].items || [];
          state.config = res[5].config || null;
          document.getElementById('badge-live').textContent = String((state.overview.liveNow || []).length);
          document.getElementById('badge-sessions').textContent = String(state.sessions.length);
          document.getElementById('badge-projects').textContent = String(state.projects.length);
          document.getElementById('badge-facts').textContent = String(state.facts.length);
          document.getElementById('badge-gallery').textContent = String(state.gallery.length);
          document.getElementById('sidebar-foot').innerHTML =
            'Device: <strong style="color:var(--text);">' + esc(state.overview.deviceId) + '</strong><br/>' +
            'Storage: ' + esc(state.overview.vault.storage) + '<br/>100% local · localhost only';
          if (!state.selectedSessionId && state.sessions.length > 0) {
            state.selectedSessionId = state.sessions[0].id;
          }
          if (fromSse && state.view === 'sessions') {
            var listEl = document.querySelector('.sess-list-items');
            if (listEl) {
              listEl.innerHTML = renderSessionListItems();
            }
            if (prevList && savedListTop !== null) prevList.scrollTop = savedListTop;
            return;
          }
          render();
          if (state.view === 'sessions') {
            var newDetail = document.querySelector('.sess-detail');
            var newList = document.querySelector('.sess-list');
            if (newList && savedListTop !== null) newList.scrollTop = savedListTop;
            if (newDetail && savedDetailTop !== null) {
              newDetail.scrollTop = savedDetailNearBottom ? newDetail.scrollHeight : savedDetailTop;
            }
          }
        }).catch(function (err) {
          document.getElementById('content').innerHTML = '<div class="card" style="color:#f43f5e;">Failed to load local data: ' + esc(err.message) + '</div>';
        });
      }

      // Loaded apart from loadAll so a problem here never takes the rest of the dashboard down.
      function loadKnowledge() {
        return api('/api/knowledge').then(function (d) {
          state.knowledge = d;
          document.getElementById('badge-knowledge').textContent = String(d.pending.length);
          if (state.view === 'knowledge') render();
        }).catch(function (err) {
          state.knowledge = { error: err.message };
          if (state.view === 'knowledge') render();
        });
      }

      function searchKnowledge(q) {
        state.knowledgeQuery = q.trim();
        if (!state.knowledgeQuery) {
          state.knowledgeHits = null;
          render();
          return;
        }
        api('/api/knowledge/search?q=' + encodeURIComponent(state.knowledgeQuery)).then(function (d) {
          state.knowledgeHits = d.hits;
          render();
        }).catch(function (err) { toast('Search error: ' + err.message); });
      }

      function decideMemory(id, status) {
        api('/api/knowledge/memory', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: id, status: status })
        }).then(function () {
          toast(status === 'approved' ? 'Memory approved' : 'Memory rejected');
          return loadKnowledge();
        }).catch(function (err) { toast('Could not save: ' + err.message); });
      }

      function indexKnowledgeNow() {
        api('/api/knowledge/index', { method: 'POST' }).then(function () {
          toast('Indexing started');
          return loadKnowledge();
        }).catch(function (err) { toast('Index failed: ' + err.message); });
      }

      // Technologies on the left, projects in the middle, approved memories on the right.
      function knowledgeGraph(k) {
        var projects = k.projects.filter(function (p) { return p.stack.length || p.memories; }).slice(0, 14);
        if (!projects.length) return '';
        var techs = [];
        projects.forEach(function (p) {
          p.stack.forEach(function (t) { if (techs.indexOf(t) < 0) techs.push(t); });
        });
        techs = techs.slice(0, 18);
        var names = projects.map(function (p) { return p.project; });
        var mems = k.approved.filter(function (m) { return names.indexOf(m.project) >= 0; }).slice(0, 18);
        var rows = Math.max(techs.length, projects.length, mems.length);
        var h = rows * 30 + 20;
        function y(i, n) { return (h / n) * (i + 0.5); }
        function cut(t, n) { return t.length > n ? t.slice(0, n - 1) + '…' : t; }
        function line(x1, y1, x2, y2, hot) {
          var mid = (x1 + x2) / 2;
          return '<path d="M' + x1 + ',' + y1 + ' C' + mid + ',' + y1 + ' ' + mid + ',' + y2 + ' ' + x2 + ',' + y2 + '" fill="none" stroke="' + (hot ? '#f59e0b' : 'var(--border-hi)') + '" stroke-width="' + (hot ? 1.6 : 1) + '"/>';
        }
        function node(x, yy, w, label, color, hot, attrs) {
          return '<g ' + (attrs || '') + '><rect x="' + x + '" y="' + (yy - 11) + '" width="' + w + '" height="22" rx="3" fill="var(--panel-2)" stroke="' + (hot ? '#f59e0b' : color) + '"/>' +
            '<text x="' + (x + 8) + '" y="' + (yy + 4) + '" font-size="11" fill="var(--text)">' + esc(label) + '</text></g>';
        }
        var sel = state.knowledgeProject;
        var lines = '';
        var nodes = '';
        projects.forEach(function (p, i) {
          var py = y(i, projects.length);
          var hot = sel === p.project;
          p.stack.forEach(function (t) {
            var j = techs.indexOf(t);
            if (j >= 0) lines += line(150, y(j, techs.length), 300, py, hot);
          });
          mems.forEach(function (m, j) {
            if (m.project === p.project) lines += line(520, py, 660, y(j, mems.length), hot);
          });
          var label = cut(p.project.split('/').pop(), 28);
          nodes += node(300, py, 220, label, '#38bdf8', hot, 'class="card-click" data-action="kb-project" data-id="' + esc(p.project) + '"');
        });
        techs.forEach(function (t, i) { nodes += node(20, y(i, techs.length), 130, cut(t, 18), '#22c55e', false); });
        mems.forEach(function (m, i) {
          nodes += node(660, y(i, mems.length), 320, cut(m.kind + ': ' + m.text, 48), '#a78bfa', sel === m.project);
        });
        return '<div class="card" style="overflow-x:auto;"><div class="row" style="margin-bottom:8px;"><strong style="font-size:13px;">Projects, technologies and decisions</strong><span class="mono" style="font-size:10px; color:var(--dim);">click a project</span></div>' +
          '<svg viewBox="0 0 1000 ' + h + '" style="width:100%; min-width:760px; height:auto;">' + lines + nodes + '</svg></div>';
      }

      function memoryCard(m, pending) {
        return '<div class="card">' +
          '<div class="row"><span class="pill">' + esc(m.kind.toUpperCase()) + '</span><span class="mono" style="font-size:10px; color:var(--dim);">' + esc(m.project || 'all projects') + '</span></div>' +
          '<div class="msg-body">' + esc(m.text) + '</div>' +
          '<div class="mono" style="font-size:10px; color:var(--dim); margin-top:8px;">' + esc(m.origin) + (m.evidence ? ' · ' + esc(m.evidence) : '') + '</div>' +
          '<div class="row" style="justify-content:flex-start; gap:6px; margin-top:10px;">' +
            (pending ? '<button class="btn btn-primary" data-action="kb-approve" data-id="' + esc(m.id) + '">Approve</button>' : '') +
            '<button class="btn" data-action="kb-reject" data-id="' + esc(m.id) + '">' + (pending ? 'Reject' : 'Forget') + '</button>' +
          '</div>' +
        '</div>';
      }

      function renderKnowledge() {
        var k = state.knowledge;
        if (!k) return '<div class="card">Loading knowledge base...</div>';
        if (k.error) return '<div class="card">Knowledge base unavailable: ' + esc(k.error) + '</div>';
        var counts = Object.keys(k.counts).map(function (key) {
          return '<span class="pill">' + k.counts[key] + ' ' + esc(key) + '</span>';
        }).join(' ');
        var head = '<div class="card"><div class="row">' +
            '<div>' + (counts || 'Nothing indexed yet.') + '</div>' +
            '<button class="btn" data-action="kb-index"' + (k.indexing ? ' disabled' : '') + '>' + (k.indexing ? 'Indexing...' : 'Index now') + '</button>' +
          '</div>' +
          '<div class="mono" style="font-size:10.5px; color:var(--dim); margin-top:8px;">Last indexed: ' + esc(k.lastIndexedAt ? relTime(k.lastIndexedAt) : 'never') +
            ' · ' + k.folders.length + ' folder(s) · GitHub ' + (k.github ? 'on' : 'off') + ' · server ' + esc(k.server || 'none') + '</div>' +
          '<input id="kb-q" placeholder="Search conversations, code, notes, GitHub and memories, then press Enter" value="' + esc(state.knowledgeQuery) + '" style="width:100%; margin-top:10px; padding:8px 10px; background:var(--card-sub); border:1px solid var(--border-hi); color:var(--text);" />' +
        '</div>';
        var hits = state.knowledgeHits === null ? '' : '<div class="card">' + (state.knowledgeHits.length ? state.knowledgeHits.map(function (h) {
          return '<div style="border-bottom:1px solid var(--border); padding:8px 0;">' +
            '<div class="row"><strong style="font-size:12.5px;">' + esc(h.title) + '</strong><span class="pill">' + esc(h.kind) + '</span></div>' +
            '<div class="mono" style="font-size:10px; color:var(--dim);">' + esc(h.project || '') + ' ' + esc(h.locator) + '</div>' +
            '<div style="font-size:12px; color:var(--muted); margin-top:4px; word-break:break-word;">' + esc(h.snippet) + '</div>' +
          '</div>';
        }).join('') : 'No matches.') + '</div>';
        var chosen = k.projects.filter(function (p) { return p.project === state.knowledgeProject; })[0];
        var detail = !chosen ? '' : '<div class="card"><div class="row"><strong>' + esc(chosen.project) + '</strong>' + (chosen.isPrivate ? '<span class="pill">LOCAL ONLY</span>' : '') + '</div>' +
          '<div class="mono" style="font-size:11px; color:var(--muted); margin-top:6px;">' + Object.keys(chosen.counts).map(function (key) { return chosen.counts[key] + ' ' + esc(key); }).join(' · ') + '</div>' +
          '<div style="margin-top:6px;">' + chosen.stack.map(function (t) { return '<span class="pill">' + esc(t) + '</span>'; }).join(' ') + '</div></div>';
        var waiting = '<div class="row"><strong style="font-size:13px;">Waiting for your approval (' + k.pending.length + ')</strong><span style="font-size:11px; color:var(--dim);">Agents only see what you approve as fact.</span></div>' +
          (k.pending.length ? '<div class="grid cols-2">' + k.pending.slice(0, 20).map(function (m) { return memoryCard(m, true); }).join('') + '</div>' : '<div class="card">Nothing waiting.</div>');
        var kept = k.approved.length ? '<strong style="font-size:13px;">Approved (' + k.approved.length + ')</strong><div class="grid cols-2">' + k.approved.slice(0, 30).map(function (m) { return memoryCard(m, false); }).join('') + '</div>' : '';
        return '<div style="display:flex; flex-direction:column; gap:12px;">' + head + hits + knowledgeGraph(k) + detail + waiting + kept + '</div>';
      }

      function setView(v) {
        state.view = v;
        var titles = {
          pulse: 'Pulse Overview',
          sessions: 'Sessions & Handoff',
          search: 'Sub-Millisecond FTS5 Search',
          analytics: 'Token & Cost Analytics',
          projects: 'Projects & Codebases',
          facts: 'Facts, Decisions & Fixes',
          knowledge: 'Knowledge Base',
          gallery: 'Artifact & Image Gallery',
          vault: 'Vault, Integrity & Web Import',
          settings: 'Local Settings'
        };
        document.getElementById('view-title').textContent = titles[v] || 'Memmix';
        document.querySelectorAll('#nav .nav-btn').forEach(function (b) {
          b.classList.toggle('active', b.getAttribute('data-view') === v);
        });
        if (v === 'sessions' && state.selectedSessionId && (!state.detail || state.detail.session.id !== state.selectedSessionId)) {
          openSession(state.selectedSessionId);
          return;
        }
        render();
      }

      function openSession(id, opts) {
        var stayAtPos = opts && opts.preserveScroll;
        var prevDetail = document.querySelector('.sess-detail');
        var prevList = document.querySelector('.sess-list');
        var savedListTop = prevList ? prevList.scrollTop : 0;
        var savedDetailTop = prevDetail ? prevDetail.scrollTop : 0;
        state.selectedSessionId = id;
        state.view = 'sessions';
        document.getElementById('view-title').textContent = 'Sessions & Handoff';
        document.querySelectorAll('#nav .nav-btn').forEach(function (b) {
          b.classList.toggle('active', b.getAttribute('data-view') === 'sessions');
        });
        api('/api/sessions/' + encodeURIComponent(id)).then(function (d) {
          state.detail = d;
          window.__memmixCodeBlocks = [];
          render();
          var nl = document.querySelector('.sess-list');
          if (nl) nl.scrollTop = savedListTop;
          var nd = document.querySelector('.sess-detail');
          if (nd) {
            nd.scrollTop = stayAtPos ? savedDetailTop : nd.scrollHeight;
          }
        }).catch(function (err) { toast('Load failed: ' + err.message); });
      }

      function triggerSync() {
        var btn = document.getElementById('btn-sync-top');
        btn.disabled = true;
        btn.textContent = 'Syncing...';
        api('/api/sync', { method: 'POST' })
          .then(function (r) {
            toast(r.message || 'Sync finished');
            return loadAll();
          })
          .catch(function (e) { toast('Sync note: ' + e.message); })
          .finally(function () { btn.disabled = false; btn.textContent = 'Sync Now'; });
      }

      function verifyVaultNow() {
        toast('Verifying SHA-256 vault blobs and append-only ledger...');
        api('/api/vault/verify', { method: 'POST' })
          .then(function (r) {
            toast(r.ok ? 'Vault integrity OK (' + r.verifiedBlobs + ' blobs checked)' : 'Vault errors: ' + r.errors.length);
            return loadAll();
          })
          .catch(function (e) { toast('Verify failed: ' + e.message); });
      }

      function openNewSessionModal() {
        var html =
          '<div style="display:flex; flex-direction:column; gap:10px;">' +
            '<div><div class="label">Agent CLI</div><select id="ns-prov" class="btn" style="width:100%; margin-top:4px;"><option value="claude-code">Claude Code (claude -p)</option><option value="codex">OpenAI Codex (codex exec)</option></select></div>' +
            '<div><div class="label">Workspace Directory</div><input id="ns-cwd" placeholder="Leave blank for current directory..." style="width:100%; background:var(--bg); border:1px solid var(--border-hi); padding:7px 10px; margin-top:4px; font-family:var(--mono); font-size:12px;" /></div>' +
            '<div><div class="label">Initial Prompt</div><textarea id="ns-prompt" rows="4" placeholder="Describe the task to start a new AI coding session..." style="width:100%; background:var(--bg); border:1px solid var(--border-hi); padding:8px 10px; margin-top:4px; font-size:12.5px;"></textarea></div>' +
            '<div class="row" style="justify-content:flex-end;"><button class="btn" onclick="window.__closeModal()">Cancel</button><button id="ns-go" class="btn btn-primary" onclick="window.__submitNewSession()">Launch Session</button></div>' +
          '</div>';
        showModal('Start New Local Session', html);
      }

      function runHandoff(sessionId, toProvider) {
        toast('Creating handoff for ' + toProvider + '...');
        api('/api/handoff', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: sessionId, toProvider: toProvider })
        }).then(function (res) {
          showModal('Cross-Provider Handoff Ready (' + res.sourceProvider + ' → ' + res.targetProvider + ')',
            '<div style="display:flex; flex-direction:column; gap:10px;">' +
            '<div><span class="label">Target File</span><div class="code-box" style="margin-top:4px;">' + esc(res.targetFilePath) + '</div></div>' +
            '<div><span class="label">Portable Handoff Markdown</span><div class="code-box" style="margin-top:4px;">' + esc(res.handoffMarkdownPath) + '</div></div>' +
            (res.resumeCommand
              ? '<div><span class="label">Run in Terminal</span><div class="row" style="margin-top:4px;"><div class="code-box" style="flex:1;">' + esc(res.resumeCommand) + '</div><button class="btn btn-primary" onclick="window.__memmixCopyCmd()">Copy Command</button></div></div>'
              : '<div><span class="label">Next Step</span><p style="color:var(--muted); margin:4px 0;">Open Antigravity in that workspace and paste the prompt below.</p></div>') +
            '<div><span class="label">Continuation Prompt</span><div class="code-box" style="margin-top:4px;">' + esc(res.promptText) + '</div></div>' +
            '</div>'
          );
          window.__memmixCopyCmd = function () { copyText(res.resumeCommand, 'Copied resume command!'); };
          copyText(res.resumeCommand || res.promptText, 'Handoff ready — copied to clipboard!');
        }).catch(function (e) { toast('Handoff failed: ' + e.message); });
      }

      function sendClaudePrompt(sessionId, projectPath) {
        var inp = document.getElementById('follow-up-input');
        var val = inp ? inp.value.trim() : '';
        if (!val) return;
        var btn = document.getElementById('follow-up-btn');
        if (btn) { btn.disabled = true; btn.textContent = 'Running...'; }
        api('/api/prompt', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: sessionId, prompt: val, cwd: projectPath })
        }).then(function (r) {
          toast('Claude Code responded');
          if (inp) inp.value = '';
          // Open the transcript that actually got the reply (Claude may write it under another id).
          openSession(r.sessionId || sessionId);
          showModal('Claude Code Reply', '<div class="code-box">' + esc(r.output || 'Completed.') + '</div>');
        }).catch(function (e) {
          toast('Prompt failed: ' + e.message);
        }).finally(function () {
          if (btn) { btn.disabled = false; btn.textContent = 'Send to Claude'; }
        });
      }

      function showModal(title, html) {
        var root = document.getElementById('modal-root');
        root.style.display = 'block';
        root.innerHTML =
          '<div class="modal-backdrop" onclick="if(event.target===this) window.__closeModal()">' +
          '<div class="modal">' +
          '<div class="row" style="border-bottom:1px solid var(--border); padding-bottom:10px; margin-bottom:12px;">' +
          '<strong style="font-size:14px;">' + esc(title) + '</strong>' +
          '<button class="btn" onclick="window.__closeModal()">Close</button>' +
          '</div>' + html + '</div></div>';
      }
      window.__closeModal = function () { document.getElementById('modal-root').style.display = 'none'; };

      function openCommandPalette() {
        var html =
          '<input id="pal-q" placeholder="Type a command or session title..." style="width:100%; background:var(--bg); border:1px solid var(--border-hi); padding:9px 11px; font-family:var(--mono); font-size:12px; outline:none;" />' +
          '<div id="pal-list" style="margin-top:10px; display:flex; flex-direction:column; gap:4px; max-height:320px; overflow-y:auto;"></div>';
        showModal('Command Palette (Ctrl+K)', html);
        var inp = document.getElementById('pal-q');
        function drawPal() {
          var q = (inp.value || '').toLowerCase();
          var items = [
            { label: 'Go to Pulse Overview', action: function () { window.__closeModal(); setView('pulse'); } },
            { label: 'Go to Sessions & Handoff', action: function () { window.__closeModal(); setView('sessions'); } },
            { label: 'Go to Full-Text FTS5 Search', action: function () { window.__closeModal(); setView('search'); } },
            { label: 'Go to Token & Cost Analytics', action: function () { window.__closeModal(); setView('analytics'); } },
            { label: 'Go to Projects', action: function () { window.__closeModal(); setView('projects'); } },
            { label: 'Go to Facts & Fixes', action: function () { window.__closeModal(); setView('facts'); } },
            { label: 'Go to Artifact Gallery', action: function () { window.__closeModal(); setView('gallery'); } },
            { label: 'Go to Vault, Integrity & Web Import', action: function () { window.__closeModal(); setView('vault'); } },
            { label: 'Go to Local Settings', action: function () { window.__closeModal(); setView('settings'); } },
            { label: 'Start New Local Session (+ New Session)', action: function () { window.__closeModal(); openNewSessionModal(); } },
            { label: 'Verify Vault Integrity Now', action: function () { window.__closeModal(); verifyVaultNow(); } },
            { label: 'Run Incremental Sync Now', action: function () { window.__closeModal(); triggerSync(); } }
          ].concat((state.sessions || []).slice(0, 20).map(function (s) {
            return {
              label: '[' + s.provider + '] ' + s.title,
              action: function () { window.__closeModal(); openSession(s.id); }
            };
          })).filter(function (it) { return !q || it.label.toLowerCase().indexOf(q) !== -1; });
          window.__palActions = items.map(function (it) { return it.action; });
          document.getElementById('pal-list').innerHTML = items.map(function (it, idx) {
            return '<button class="btn" style="justify-content:flex-start; width:100%;" onclick="window.__palActions[' + idx + ']()">' + esc(it.label) + '</button>';
          }).join('');
        }
        inp.addEventListener('input', drawPal);
        drawPal();
        inp.focus();
      }

      function renderPulse() {
        var o = state.overview;
        if (!o) return 'Loading...';
        var st = o.stats;
        var d = st.deltas || {};
        var dailyCounts = (o.dailyActivity || []).map(function (x) { return x.messages; });
        var hourlyCounts = (o.hourlyActivity || []).map(function (h) { return h.messages; });
        var maxHour = Math.max.apply(null, hourlyCounts.concat([1]));
        var spendRows =
          state.spendTab === 'model' ? (o.spendByModel || []) :
          state.spendTab === 'project' ? (o.spendByProject || []) :
          (o.spendByProvider || []);
        var maxCost = Math.max.apply(null, spendRows.map(function (r) { return r.costUsd; }).concat([0.0001]));
        var tools = (o.topTools || []).slice(0, 5);
        var maxTool = Math.max.apply(null, tools.map(function (t) { return t.count; }).concat([1]));
        var actProjects = (o.mostActiveProjects || []).slice(0, 5);

        return '' +
          '<div class="row" style="margin-bottom:14px;">' +
            '<div><div class="label">Local Workspace · ' + esc(o.deviceId) + '</div><div style="font-size:12px; color:var(--muted); margin-top:2px;">What is running, what you did, and what it cost</div></div>' +
            '<div class="tabs">' +
              [['1', 'Today'], ['7', '7 days'], ['30', '30 days'], ['all', 'All time']].map(function (t) {
                return '<button class="tab-btn ' + (state.range === t[0] ? 'active' : '') + '" onclick="window.__setRange(&#39;' + t[0] + '&#39;)">' + t[1] + '</button>';
              }).join('') +
            '</div>' +
          '</div>' +

          '<div class="label" style="margin-bottom:8px;">Live &amp; Recent Sessions (' + (o.liveNow || []).length + ')</div>' +
          '<div class="grid cols-3" style="margin-bottom:16px;">' +
            (o.liveNow || []).map(function (s) {
              var statusChip = s.status === 'waiting for you'
                ? '<span class="mono" style="font-size:10px; color:#f59e0b;">waiting for you</span>'
                : s.isLive
                  ? '<span class="badge b-live"><span class="dot"></span> running</span>'
                  : '<span class="mono" style="font-size:10px; color:var(--dim);">' + relTime(s.lastMessageAt) + '</span>';
              return '<div class="card card-click" data-action="open-sess" data-id="' + esc(s.id) + '\">' +
                '<div class="row">' + provBadge(s.provider) + '<span class="mono" style="font-size:10px; color:var(--dim);">' + fmtDur(s.elapsedSec) + '</span></div>' +
                '<div style="font-weight:600; margin-top:7px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">' + esc(s.title) + '</div>' +
                '<div style="margin-top:4px;">' + statusChip + '</div>' +
                '<div class="row mono" style="font-size:10.5px; color:var(--muted); margin-top:8px;"><span>' + esc(s.modelPrimary || 'default') + '</span><span>' + fmtTok(s.totalInputTokens + s.totalOutputTokens) + ' tok · ' + fmtCost(s.estimatedCostUsd) + '</span></div>' +
              '</div>';
            }).join('') +
          '</div>' +

          '<div class="grid cols-6" style="margin-bottom:16px;">' +
            '<div class="card"><div class="label">Sessions</div><div class="metric-val">' + st.sessions + deltaTag(d.sessions, false) + '</div>' + sparkSvg(dailyCounts, '#f59e0b') + '</div>' +
            '<div class="card"><div class="label">User Prompts</div><div class="metric-val">' + st.userTurns + deltaTag(d.userTurns, false) + '</div>' + sparkSvg(hourlyCounts, '#fb923c') + '</div>' +
            '<div class="card"><div class="label">Tokens</div><div class="metric-val">' + fmtTok(st.totalTokens) + deltaTag(d.totalTokens, false) + '</div>' + sparkSvg(dailyCounts, '#38bdf8') + '</div>' +
            '<div class="card"><div class="label">Est. Cost</div><div class="metric-val" style="color:#f59e0b;">' + fmtCost(st.estimatedCostUsd) + deltaTag(d.estimatedCostUsd, false) + '</div>' + sparkSvg(dailyCounts, '#10b981') + '</div>' +
            '<div class="card"><div class="label">Tool Calls</div><div class="metric-val">' + st.toolCalls + deltaTag(d.toolCalls, false) + '</div>' + sparkSvg(hourlyCounts, '#38bdf8') + '</div>' +
            '<div class="card"><div class="label">Tool Errors</div><div class="metric-val" style="color:' + (st.failedTools > 0 ? '#f43f5e' : '#10b981') + ';">' + st.failedTools + deltaTag(d.failedTools, true) + '</div>' + sparkSvg(hourlyCounts, '#f43f5e') + '</div>' +
          '</div>' +

          '<div class="grid cols-3" style="margin-bottom:16px;">' +
            '<div class="card">' +
              '<div class="row" style="margin-bottom:10px;"><strong style="font-size:13px;">Continue Where You Left Off</strong><button class="btn" onclick="window.__setView(&#39;sessions&#39;)">All →</button></div>' +
              '<div style="display:flex; flex-direction:column; gap:8px;">' +
                (o.continueList || []).map(function (s) {
                  return '<div class="card-click" style="border:1px solid var(--border); padding:8px 10px; background:var(--card-sub);" data-action="open-sess" data-id="' + esc(s.id) + '\">' +
                    '<div class="row">' + provBadge(s.provider) + '<span class="mono" style="font-size:10px; color:var(--dim);">' + relTime(s.lastMessageAt) + '</span></div>' +
                    '<div style="font-weight:500; margin-top:4px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">' + esc(s.title) + '</div>' +
                    '<div class="mono" style="font-size:10px; color:var(--dim); margin-top:3px;">' + s.userPromptCount + ' prompts · ' + s.messageCount + ' events' + (s.compactionCount ? ' · compacted' : '') + '</div>' +
                  '</div>';
                }).join('') +
              '</div>' +
            '</div>' +

            '<div class="card">' +
              '<div class="row" style="margin-bottom:10px;"><strong style="font-size:13px;">Est. Spend (' + fmtCost(st.estimatedCostUsd) + ')</strong>' +
                '<div class="tabs">' +
                  '<button class="tab-btn ' + (state.spendTab === 'model' ? 'active' : '') + '" onclick="window.__setSpendTab(&#39;model&#39;)">Model</button>' +
                  '<button class="tab-btn ' + (state.spendTab === 'project' ? 'active' : '') + '" onclick="window.__setSpendTab(&#39;project&#39;)">Project</button>' +
                  '<button class="tab-btn ' + (state.spendTab === 'provider' ? 'active' : '') + '" onclick="window.__setSpendTab(&#39;provider&#39;)">Tool</button>' +
                '</div>' +
              '</div>' +
              '<div style="display:flex; flex-direction:column; gap:10px;">' +
                (spendRows.length ? spendRows.map(function (r) {
                  var pct = Math.max(4, Math.round((r.costUsd / maxCost) * 100));
                  var lbl = r.model || r.name || r.provider;
                  return '<div><div class="row mono" style="font-size:11px;"><span>' + esc(lbl) + '</span><span>' + fmtTok(r.tokens) + ' · ' + fmtCost(r.costUsd) + '</span></div>' +
                    '<div class="bar-track"><div class="bar-fill" style="width:' + pct + '%;"></div></div></div>';
                }).join('') : '<div style="color:var(--dim);">No token spend recorded in this window.</div>') +
              '</div>' +
            '</div>' +

            '<div class="card">' +
              '<div class="row" style="margin-bottom:10px;"><strong style="font-size:13px;">Needs Attention &amp; Sources</strong><button class="btn" onclick="window.__setView(&#39;vault&#39;)">Vault →</button></div>' +
              '<div style="display:flex; flex-direction:column; gap:8px;">' +
                (o.attention || []).slice(0, 3).map(function (a) {
                  return '<div class="card-click" data-action="set-view" data-view="' + esc(a.actionView) + '" style="border:1px solid rgba(245,158,11,0.4); background:rgba(245,158,11,0.08); padding:8px 10px;">' +
                    '<div style="font-size:11.5px; font-weight:600; color:#f59e0b;">' + esc(a.title) + '</div>' +
                    '<div style="font-size:11px; color:var(--muted); margin-top:2px;">' + esc(a.detail) + '</div>' +
                  '</div>';
                }).join('') +
                (o.sources || []).filter(function (src) { return src.detected; }).slice(0, 4).map(function (src) {
                  return '<div class="row" style="border:1px solid var(--border); padding:6px 9px; background:var(--card-sub);">' +
                    provBadge(src.provider) +
                    '<span class="mono" style="font-size:11px; color:#10b981;">' + src.sessionCount + ' chats</span>' +
                  '</div>';
                }).join('') +
              '</div>' +
            '</div>' +
          '</div>' +

          '<div class="grid cols-3">' +
            '<div class="card">' +
              '<div class="row" style="margin-bottom:10px;"><strong style="font-size:13px;">Tools (Fail Share in Red)</strong><button class="btn" onclick="window.__setView(&#39;analytics&#39;)">All →</button></div>' +
              '<div style="display:flex; flex-direction:column; gap:9px;">' +
                (tools.length ? tools.map(function (t) {
                  var totalW = Math.max(6, Math.round((t.count / maxTool) * 100));
                  var failShare = t.count > 0 ? Math.round((t.failures / t.count) * 100) : 0;
                  var failW = Math.round((t.failures / maxTool) * 100);
                  var okW = Math.max(0, totalW - failW);
                  return '<div><div class="row mono" style="font-size:11px;"><span>' + esc(t.name) + (failShare ? ' <span style="color:#f43f5e;">' + failShare + '% fail</span>' : '') + '</span><span>' + t.count + ' calls</span></div>' +
                    '<div class="bar-track"><div class="bar-fill" style="width:' + okW + '%; background:#38bdf8;"></div>' + (failW ? '<div class="bar-fail" style="width:' + failW + '%;"></div>' : '') + '</div></div>';
                }).join('') : '<div style="color:var(--dim);">No tool calls in window.</div>') +
              '</div>' +
            '</div>' +

            '<div class="card">' +
              '<div class="row" style="margin-bottom:10px;"><strong style="font-size:13px;">Today by Hour</strong><span class="mono" style="font-size:10.5px; color:var(--dim);">24h activity</span></div>' +
              '<div style="display:flex; align-items:flex-end; gap:3px; height:96px; padding-top:8px; border-bottom:1px solid var(--border);">' +
                hourlyCounts.map(function (cnt, hr) {
                  var h = cnt > 0 ? Math.max(8, Math.round((cnt / maxHour) * 82)) : 3;
                  return '<div style="flex:1; height:' + h + 'px; background:' + (cnt > 0 ? 'rgba(56,189,248,0.85)' : 'var(--border)') + ';" title="' + hr + ':00 — ' + cnt + ' events"></div>';
                }).join('') +
              '</div>' +
              '<div class="row mono" style="font-size:9.5px; color:var(--dim); margin-top:4px;"><span>00h</span><span>06h</span><span>12h</span><span>18h</span><span>23h</span></div>' +
            '</div>' +

            '<div class="card">' +
              '<div class="row" style="margin-bottom:10px;"><strong style="font-size:13px;">Most Active Projects</strong><button class="btn" onclick="window.__setView(&#39;projects&#39;)">All →</button></div>' +
              '<div style="display:flex; flex-direction:column; gap:7px;">' +
                (actProjects.length ? actProjects.map(function (p) {
                  return '<div class="row mono" style="font-size:11px; border:1px solid var(--border); padding:6px 8px; background:var(--card-sub);">' +
                    '<span style="font-weight:600;">' + esc(p.name) + '</span>' +
                    '<span style="color:var(--muted);">' + p.sessions + ' chats · ' + fmtCost(p.costUsd) + ' · ' + p.messages + '</span>' +
                  '</div>';
                }).join('') : '<div style="color:var(--dim);">No projects recorded yet.</div>') +
              '</div>' +
            '</div>' +
          '</div>';
      }

      function renderSessionListItems() {
        var q = state.sessionSearch.trim().toLowerCase();
        var filtered = (state.sessions || []).filter(function (s) {
          if (state.providerFilter !== 'all' && s.provider !== state.providerFilter) return false;
          if (q && (s.title + ' ' + (s.projectPath || '') + ' ' + s.externalId).toLowerCase().indexOf(q) === -1) return false;
          return true;
        });
        return filtered.map(function (s) {
          var act = state.selectedSessionId === s.id ? 'active' : '';
          var icon = PROV_ICONS[s.provider] || '';
          var colorCls = 'b-' + s.provider;
          return '<button class="sess-item ' + act + '" data-action="open-sess" data-id="' + esc(s.id) + '\">' +
            '<div class="row" style="gap:6px; flex-wrap:nowrap;">' +
              '<span class="badge ' + colorCls + '" style="padding:1px 5px; font-size:9.5px;">' + icon + '<span>' + esc(PROV_NAMES[s.provider] || s.provider) + '</span></span>' +
              '<span class="mono" style="font-size:9.5px; color:var(--dim); white-space:nowrap;">' + relTime(s.lastMessageAt) + '</span>' +
            '</div>' +
            '<div class="sess-title-clamp" title="' + esc(s.title) + '">' + esc(s.title) + '</div>' +
            '<div class="mono" style="font-size:9.5px; color:var(--dim); margin-top:2px;">' + s.userPromptCount + 'p · ' + fmtTok(s.totalInputTokens + s.totalOutputTokens) + ' tok</div>' +
          '</button>';
        }).join('');
      }

      function renderSessions() {
        var d = state.detail;
        var detailHtml = '<div class="sess-detail-wrap"><div class="sess-detail"><div class="card">Select a session from the left to inspect, view diffs, or hand off.</div></div></div>';
        if (d && d.session) {
          var s = d.session;
          var sum = d.summary || {};
          var compactions = (d.messages || []).filter(function (m) { return m.role === 'system' && (m.content || '').indexOf('[Compaction Summary]') === 0; });
          var latestCompaction = compactions.length ? compactions[compactions.length - 1] : null;
          var userPrompts = (d.messages || []).filter(function (m) { return m.role === 'user' && stripNoiseTags(m.content || '').trim(); });
          var visibleMsgs = (d.messages || []).filter(function (m) {
            if (!state.cleanMode) return true;
            if (m.role === 'tool' || m.role === 'system') return false;
            return Boolean(stripNoiseTags(m.content || '').trim());
          });

          detailHtml = '<div class="sess-detail-wrap"><div class="sess-detail">' +
            '<div class="card">' +
              '<div class="row">' +
                '<div>' +
                  '<div class="row" style="justify-content:flex-start; gap:8px;">' + provBadge(s.provider) +
                    '<span class="mono" style="font-size:11px; color:var(--muted);">' + esc(s.modelPrimary || 'default') + '</span>' +
                    (s.gitBranch ? '<span class="pill">' + esc(s.gitBranch) + '</span>' : '') +
                    '<span class="pill">' + fmtTok(s.totalInputTokens + s.totalOutputTokens) + ' tok · ' + fmtCost(sum.estimatedCostUsd) + '</span>' +
                  '</div>' +
                  '<h2 style="margin:8px 0 4px; font-size:16px;">' + esc(s.title) + '</h2>' +
                  '<div class="mono" style="font-size:11px; color:var(--dim);">' + esc(s.projectPath || s.sourceFile) + '</div>' +
                '</div>' +
                '<div class="row">' +
                  '<button class="btn" onclick="window.__toggleClean()">' + (state.cleanMode ? 'Clean View' : 'Raw + Diffs View') + '</button>' +
                  '<button class="btn" onclick="window.__copyHandoff()">Copy Handoff .md</button>' +
                  '<select id="handoff-target" class="btn" onchange="if(this.value){ window.__runHandoff(this.value); this.value=&#39;&#39;; }">' +
                    '<option value="">Handoff to...</option>' +
                    '<option value="claude-code">Claude Code (claude --resume)</option>' +
                    '<option value="codex">OpenAI Codex (codex resume)</option>' +
                    '<option value="antigravity">Antigravity (.memmix-handoff.md)</option>' +
                  '</select>' +
                '</div>' +
              '</div>' +

              (s.provider === 'claude-code'
                ? '<div class="row" style="margin-top:12px; padding-top:12px; border-top:1px solid var(--border);">' +
                    '<input id="follow-up-input" placeholder="Send follow-up prompt directly to this local Claude Code session..." style="flex:1; background:var(--bg); border:1px solid var(--border-hi); padding:7px 10px; font-size:12px; outline:none;" />' +
                    '<button id="follow-up-btn" class="btn btn-primary" onclick="window.__sendPrompt()">Send to Claude</button>' +
                  '</div>'
                : '') +
            '</div>' +

            (latestCompaction
              ? '<div class="card" style="border-color:rgba(245,158,11,0.4); background:rgba(245,158,11,0.06);">' +
                  '<details><summary style="color:#f59e0b;">Latest Compaction Summary captured (' + relTime(latestCompaction.createdAt) + ') — click to expand</summary>' +
                  '<div class="msg-body" style="margin-top:10px;">' + renderMarkdown(latestCompaction.content.replace(/^\\[Compaction Summary\\]\\s*/i, '')) + '</div></details></div>'
              : '') +

            (userPrompts.length
              ? '<div class="card"><details><summary>All User Prompts (' + userPrompts.length + ') — click to jump</summary>' +
                  '<ol style="margin:10px 0 0; padding-left:18px; display:flex; flex-direction:column; gap:6px; font-size:12px; color:var(--muted);">' +
                    userPrompts.map(function (u) {
                      var t = stripNoiseTags(u.content || '').replace(/\\s+/g, ' ');
                      return '<li><a href="#msg-' + esc(u.id) + '" style="color:#f59e0b;">' + esc(t.slice(0, 220)) + (t.length > 220 ? '...' : '') + '</a></li>';
                    }).join('') +
                  '</ol></details></div>'
              : '') +

            visibleMsgs.map(function (m) {
              var cls = 'msg-' + m.role;
              return '<article id="msg-' + esc(m.id) + '" class="msg ' + cls + '">' +
                '<div class="row"><span class="mono" style="font-size:10.5px; font-weight:700;">' + esc(m.role.toUpperCase()) + (m.model ? ' · ' + esc(m.model) : '') + '</span>' +
                '<span class="mono" style="font-size:10px; color:var(--dim);">' + esc(new Date(m.createdAt).toLocaleString()) + '</span></div>' +
                (!state.cleanMode && m.thinking ? '<details style="margin-top:8px;"><summary>Thinking</summary><div class="code-box" style="margin-top:6px;">' + esc(m.thinking) + '</div></details>' : '') +
                (m.content ? '<div class="msg-body">' + renderMarkdown(m.content) + '</div>' : '') +
                (!state.cleanMode && m.toolCalls && m.toolCalls.length
                  ? m.toolCalls.map(function (tc) {
                      var isEdit = /edit|write|patch|replace/i.test(tc.name || '');
                      return '<details style="margin-top:8px;" ' + (isEdit ? 'open' : '') + '><summary>Tool: ' + esc(tc.name) + (isEdit ? ' (Diff)' : '') + '</summary>' +
                        (isEdit ? renderDiffBlock(tc) : '') +
                        (tc.output ? '<div class="code-box" style="margin-top:6px;">' + esc(tc.output.slice(0, 2500)) + '</div>' : '') +
                        '</details>';
                    }).join('')
                  : '') +
              '</article>';
            }).join('') +
            '<div class="jump-bar">' +
              '<button class="btn" style="padding:4px 8px; font-size:11px;" onclick="window.__scrollChat(&#39;top&#39;)">↑ Top</button>' +
              '<button class="btn" style="padding:4px 8px; font-size:11px;" onclick="window.__scrollChat(&#39;bottom&#39;)">↓ Latest</button>' +
              '<button class="btn" style="padding:4px 8px; font-size:11px;" onclick="window.__refreshCurrentChat()">↻ Refresh</button>' +
            '</div>' +
          '</div></div>';
        }

        var provButtons = [
          ['all', 'All'], ['antigravity', 'AGY'], ['claude-code', 'Claude'], ['codex', 'Codex'],
          ['cursor', 'Cursor'], ['gemini-cli', 'Gemini'], ['copilot-cli', 'Copilot'], ['chatgpt', 'ChatGPT'], ['claude-web', 'Claude.ai']
        ];

        return '<div class="split-sessions">' +
          '<aside class="sess-list">' +
            '<div style="padding:8px; border-bottom:1px solid var(--border); display:flex; flex-direction:column; gap:6px; position:sticky; top:0; background:var(--panel); z-index:5;">' +
              '<input id="sess-filter-q" value="' + esc(state.sessionSearch) + '" placeholder="Filter sessions..." style="width:100%; background:var(--bg); border:1px solid var(--border); padding:5px 8px; font-family:var(--mono); font-size:11px; outline:none;" />' +
              '<div class="tabs" style="width:100%;">' +
                provButtons.map(function (p) {
                  return '<button class="tab-btn ' + (state.providerFilter === p[0] ? 'active' : '') + '" onclick="window.__setProv(&#39;' + p[0] + '&#39;)">' + p[1] + '</button>';
                }).join('') +
              '</div>' +
            '</div>' +
            '<div class="sess-list-items">' + renderSessionListItems() + '</div>' +
          '</aside>' +
          detailHtml +
        '</div>';
      }

      function renderSearch() {
        var sr = state.searchResult;
        return '<div style="max-width:920px; margin:0 auto; display:flex; flex-direction:column; gap:14px;">' +
          '<div class="card">' +
            '<div class="row">' +
              '<input id="ft-input" value="' + esc(sr ? sr.query : '') + '" placeholder="Search across all local AI sessions & web imports..." style="flex:1; background:var(--bg); border:1px solid var(--border-hi); padding:9px 12px; font-family:var(--mono); font-size:12.5px; outline:none;" />' +
              '<button class="btn btn-primary" onclick="window.__runFullSearch()">Search Archive</button>' +
            '</div>' +
            (sr ? '<div class="mono" style="font-size:11px; color:var(--muted); margin-top:8px;">Engine: <strong>' + esc(sr.engine || 'fts5') + '</strong> · Searched ' + sr.totalMessagesSearched.toLocaleString() + ' messages across ' + sr.totalSessionsSearched + ' sessions in <strong style="color:#10b981;">' + sr.elapsedMs + ' ms</strong> · ' + sr.matches.length + ' matches shown</div>' : '<div class="mono" style="font-size:11px; color:var(--dim); margin-top:8px;">Persistent SQLite FTS5 index across every local tool conversation, error trace, and imported chat.</div>') +
          '</div>' +
          (sr && sr.matches ? sr.matches.map(function (m) {
            return '<div class="card card-click" data-action="open-sess" data-id="' + esc(m.sessionId) + '\">' +
              '<div class="row">' + provBadge(m.provider) + '<span class="pill">' + esc(m.role.toUpperCase()) + '</span><span class="mono" style="font-size:10px; color:var(--dim);">' + relTime(m.createdAt) + '</span></div>' +
              '<div style="font-weight:600; margin-top:6px;">' + esc(m.title) + '</div>' +
              '<div class="code-box" style="margin-top:8px; font-size:11.5px;">' + esc(m.snippet) + '</div>' +
            '</div>';
          }).join('') : '') +
        '</div>';
      }

      function renderAnalytics() {
        var o = state.overview;
        if (!o) return 'Loading...';
        var st = o.stats;
        var days = o.dailyActivity || [];
        var maxMsg = Math.max.apply(null, days.map(function (d) { return d.messages; }).concat([1]));
        var tools = o.topTools || [];
        var maxTool = Math.max.apply(null, tools.map(function (t) { return t.count; }).concat([1]));

        return '<div style="display:flex; flex-direction:column; gap:14px;">' +
          '<div class="grid cols-3">' +
            '<div class="card"><div class="label">Input Tokens</div><div class="metric-val">' + fmtTok(st.inputTokens) + '</div></div>' +
            '<div class="card"><div class="label">Output Tokens</div><div class="metric-val">' + fmtTok(st.outputTokens) + '</div></div>' +
            '<div class="card"><div class="label">Cache Read Tokens</div><div class="metric-val" style="color:#10b981;">' + fmtTok(st.cacheReadTokens) + '</div></div>' +
          '</div>' +

          '<div class="grid cols-2">' +
            '<div class="card"><strong style="font-size:13px;">Daily Activity (Last 14 Days)</strong>' +
              '<div style="display:flex; align-items:flex-end; gap:6px; height:150px; margin-top:14px; padding-bottom:6px; border-bottom:1px solid var(--border);">' +
                (days.length ? days.map(function (d) {
                  var h = Math.max(8, Math.round((d.messages / maxMsg) * 125));
                  return '<div style="flex:1; display:flex; flex-direction:column; align-items:center; gap:4px;" title="' + d.day + ': ' + d.messages + ' msgs">' +
                    '<div style="width:100%; height:' + h + 'px; background:rgba(245,158,11,0.75);"></div>' +
                    '<span class="mono" style="font-size:9px; color:var(--dim);">' + d.day.slice(5) + '</span></div>';
                }).join('') : '<div style="color:var(--dim);">No activity in window</div>') +
              '</div>' +
            '</div>' +

            '<div class="card"><strong style="font-size:13px;">Top Tools &amp; Failure Share</strong>' +
              '<div style="margin-top:12px; display:flex; flex-direction:column; gap:9px;">' +
                (tools.length ? tools.map(function (t) {
                  var totalW = Math.max(6, Math.round((t.count / maxTool) * 100));
                  var failW = Math.round((t.failures / maxTool) * 100);
                  var okW = Math.max(0, totalW - failW);
                  return '<div><div class="row mono" style="font-size:11px;"><span>' + esc(t.name) + '</span><span>' + t.count + ' calls' + (t.failures ? ' · <span style="color:#f43f5e;">' + t.failures + ' fail</span>' : '') + '</span></div>' +
                    '<div class="bar-track"><div class="bar-fill" style="width:' + okW + '%; background:#38bdf8;"></div>' + (failW ? '<div class="bar-fail" style="width:' + failW + '%;"></div>' : '') + '</div></div>';
                }).join('') : '<div style="color:var(--dim);">No tool calls in selected window.</div>') +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>';
      }

      function renderProjects() {
        return '<div class="grid cols-3">' +
          (state.projects || []).map(function (p) {
            return '<div class="card card-click" data-action="open-sess" data-id="' + esc(p.latestSessionId) + '\">' +
              '<div class="row"><strong>' + esc(p.name) + '</strong><span class="pill">' + p.sessionCount + ' chats</span></div>' +
              '<div class="mono" style="font-size:10.5px; color:var(--dim); margin-top:4px; word-break:break-all;">' + esc(p.projectPath) + '</div>' +
              '<div class="row" style="margin-top:10px; justify-content:flex-start; gap:6px;">' + (p.providers || []).map(provBadge).join('') + '</div>' +
              '<div class="row mono" style="font-size:11px; color:var(--muted); margin-top:10px;"><span>' + fmtTok(p.totalTokens) + ' tok</span><span>' + fmtCost(p.estimatedCostUsd) + ' · ' + relTime(p.lastActiveAt) + '</span></div>' +
            '</div>';
          }).join('') +
        '</div>';
      }

      function renderFacts() {
        var list = (state.facts || []).filter(function (f) {
          return state.factFilter === 'all' || f.kind === state.factFilter;
        });
        return '<div style="max-width:960px; display:flex; flex-direction:column; gap:12px;">' +
          '<div class="row">' +
            '<div style="color:var(--muted);">Extracted bug fixes, compaction takeaways, and working CLI commands across your archive.</div>' +
            '<div class="tabs">' +
              [['all', 'All'], ['fix', 'Fixes & Decisions'], ['compaction', 'Compactions'], ['command', 'Commands']].map(function (t) {
                return '<button class="tab-btn ' + (state.factFilter === t[0] ? 'active' : '') + '" onclick="window.__setFactFilter(&#39;' + t[0] + '&#39;)">' + t[1] + '</button>';
              }).join('') +
            '</div>' +
          '</div>' +
          '<div class="grid cols-2">' +
            (list.length ? list.map(function (f) {
              return '<div class="card card-click" data-action="open-sess" data-id="' + esc(f.sessionId) + '\">' +
                '<div class="row">' + provBadge(f.provider) + '<span class="pill">' + esc(f.kind.toUpperCase()) + '</span><span class="mono" style="font-size:10px; color:var(--dim);">' + relTime(f.createdAt) + '</span></div>' +
                '<div class="' + (f.kind === 'command' ? 'code-box' : 'msg-body') + '" style="margin-top:8px; font-size:12.5px;">' + esc(f.text) + '</div>' +
                '<div class="mono" style="font-size:10px; color:var(--dim); margin-top:8px;">From: ' + esc(f.sessionTitle) + '</div>' +
              '</div>';
            }).join('') : '<div class="card">No extracted facts matched this filter yet.</div>') +
          '</div>' +
        '</div>';
      }

      function renderGallery() {
        var items = state.gallery || [];
        if (!items.length) {
          return '<div class="card">No image screenshots or Markdown artifacts found across local sessions yet.</div>';
        }
        return '<div class="grid cols-3">' +
          items.map(function (it) {
            var body = it.kind === 'image' && it.filePath
              ? '<img src="' + esc(artifactUrl(it.filePath)) + '" alt="' + esc(it.filename) + '" style="width:100%; height:170px; object-fit:cover; border:1px solid var(--border); margin-top:8px;" />'
              : '<div class="code-box" style="margin-top:8px; max-height:170px; overflow:hidden; font-size:11px;">' + esc(it.previewText || it.filename) + '</div>';
            return '<div class="card card-click" data-action="open-sess" data-id="' + esc(it.sessionId) + '\">' +
              '<div class="row">' + provBadge(it.provider) + '<span class="pill">' + esc(it.filename) + '</span></div>' +
              body +
              '<div class="mono" style="font-size:10.5px; color:var(--muted); margin-top:8px;">' + esc(it.sessionTitle) + '</div>' +
            '</div>';
          }).join('') +
        '</div>';
      }

      function renderVault() {
        var o = state.overview;
        if (!o) return 'Loading...';
        var v = o.vault;
        return '<div style="max-width:900px; display:flex; flex-direction:column; gap:14px;">' +
          '<div class="card">' +
            '<div class="row"><div><strong style="font-size:14px;">Append-Only Checksummed Vault &amp; Sync</strong><div class="mono" style="font-size:11px; color:var(--dim); margin-top:3px;">Immutable SHA-256 blobs + chained ledger + secret redaction</div></div>' +
              '<div class="row">' +
                '<button class="btn" onclick="window.__verifyVault()">Verify Integrity</button>' +
                '<button class="btn btn-primary" onclick="window.__triggerSync()">Run Incremental Sync</button>' +
              '</div>' +
            '</div>' +
            '<div class="grid cols-3" style="margin-top:14px;">' +
              '<div><div class="label">Storage Target</div><div class="mono" style="margin-top:4px;">' + esc(v.storage) + '</div></div>' +
              '<div><div class="label">Vault Blobs / Ledger</div><div class="mono" style="margin-top:4px;">' + (v.blobCount || 0) + ' blobs · ' + (v.ledgerCount || 0) + ' entries</div></div>' +
              '<div><div class="label">Integrity Status</div><div class="mono" style="margin-top:4px; color:' + (v.lastVerifyOk === false ? '#f43f5e' : '#10b981') + ';">' + (v.lastVerifyOk === true ? 'Verified OK' : v.lastVerifyOk === false ? 'Mismatch Detected' : 'Unverified') + (v.lastVerifiedAt ? ' (' + relTime(v.lastVerifiedAt) + ')' : '') + '</div></div>' +
              '<div><div class="label">Search Engine</div><div class="mono" style="margin-top:4px;">' + esc(v.ftsEngine || 'sqlite-fts5') + '</div></div>' +
              '<div><div class="label">Credential Backend</div><div class="mono" style="margin-top:4px;">' + esc(v.credentialBackend) + '</div></div>' +
              '<div><div class="label">Secret Redaction</div><div class="mono" style="margin-top:4px; color:#10b981;">' + (v.redactSecrets ? 'Enabled' : 'Disabled') + '</div></div>' +
            '</div>' +
          '</div>' +

          '<div class="card">' +
            '<strong style="font-size:13px;">Import ChatGPT or Claude.ai Web History</strong>' +
            '<div style="font-size:11.5px; color:var(--muted); margin-top:4px;">Upload your exported <code>conversations.json</code> or official <code>.zip</code> archive to index and search alongside your CLI chats.</div>' +
            '<div class="row" style="margin-top:10px;">' +
              '<select id="imp-src" class="btn"><option value="chatgpt">ChatGPT Export</option><option value="claude-web">Claude.ai Export</option></select>' +
              '<input id="imp-file" type="file" accept=".json,.zip" class="btn" />' +
              '<button id="imp-go" class="btn btn-primary" onclick="window.__runWebImport()">Import Into Vault</button>' +
            '</div>' +
          '</div>' +

          '<div class="card">' +
            '<div class="label">Vault, Config &amp; State Files</div>' +
            '<div class="code-box" style="margin-top:8px;">Vault:  ' + esc(v.vaultDir || '~/.memmix/vault') + '\\nConfig: ' + esc(v.configPath) + '\\nState:  ' + esc(v.statePath) + '\\n\\n' + esc(JSON.stringify(v.config || { notice: 'Run memmix init in your terminal to configure remote GitHub/MongoDB/Postgres sync.' }, null, 2)) + '</div>' +
          '</div>' +
        '</div>';
      }

      function renderSettings() {
        var cfg = state.config;
        if (!cfg) return 'Loading settings...';
        var provKeys = ['antigravity', 'claude-code', 'codex', 'cursor', 'gemini-cli', 'copilot-cli', 'chatgpt', 'claude-web'];
        return '<div style="max-width:860px; display:flex; flex-direction:column; gap:14px;">' +
          '<div class="card">' +
            '<div class="row"><strong style="font-size:14px;">Memmix Local Configuration</strong><button class="btn btn-primary" onclick="window.__saveSettings()">Save Settings</button></div>' +
            '<div class="grid cols-2" style="margin-top:12px;">' +
              '<div><div class="label">Device ID</div><input id="cfg-device" value="' + esc(cfg.deviceId || '') + '" style="width:100%; margin-top:4px; background:var(--bg); border:1px solid var(--border-hi); padding:7px 10px; font-family:var(--mono); font-size:12px;" /></div>' +
              '<div><div class="label">Secret Redaction</div><label class="row" style="justify-content:flex-start; margin-top:8px;"><input id="cfg-redact" type="checkbox" ' + (cfg.redactSecrets !== false ? 'checked' : '') + ' /> <span>Redact API keys &amp; DB passwords before sync</span></label></div>' +
            '</div>' +
          '</div>' +

          '<div class="card">' +
            '<div class="label" style="margin-bottom:10px;">AI Coding Tools &amp; Custom Paths</div>' +
            '<div style="display:flex; flex-direction:column; gap:8px;">' +
              provKeys.map(function (pid) {
                var pc = (cfg.providers && cfg.providers[pid]) || { enabled: true, accountLabel: 'default', customPath: '' };
                return '<div class="row" style="border:1px solid var(--border); padding:8px 10px; background:var(--card-sub);">' +
                  '<label class="row" style="justify-content:flex-start; min-width:160px;"><input type="checkbox" id="cfg-en-' + pid + '" ' + (pc.enabled !== false ? 'checked' : '') + ' /> ' + provBadge(pid) + '</label>' +
                  '<input id="cfg-acc-' + pid + '" value="' + esc(pc.accountLabel || 'default') + '" placeholder="Account label" style="width:140px; background:var(--bg); border:1px solid var(--border); padding:5px 8px; font-family:var(--mono); font-size:11px;" />' +
                  '<input id="cfg-path-' + pid + '" value="' + esc(pc.customPath || '') + '" placeholder="Optional custom directory override" style="flex:1; min-width:200px; background:var(--bg); border:1px solid var(--border); padding:5px 8px; font-family:var(--mono); font-size:11px;" />' +
                '</div>';
              }).join('') +
            '</div>' +
          '</div>' +
        '</div>';
      }

      function render() {
        var c = document.getElementById('content');
        if (state.view === 'pulse') c.innerHTML = renderPulse();
        else if (state.view === 'sessions') {
          c.innerHTML = renderSessions();
          var fq = document.getElementById('sess-filter-q');
          if (fq) fq.addEventListener('input', function (e) { state.sessionSearch = e.target.value; render(); });
        }
        else if (state.view === 'search') {
          c.innerHTML = renderSearch();
          var fi = document.getElementById('ft-input');
          if (fi) fi.addEventListener('keydown', function (e) { if (e.key === 'Enter') window.__runFullSearch(); });
        }
        else if (state.view === 'analytics') c.innerHTML = renderAnalytics();
        else if (state.view === 'projects') c.innerHTML = renderProjects();
        else if (state.view === 'facts') c.innerHTML = renderFacts();
        else if (state.view === 'gallery') c.innerHTML = renderGallery();
        else if (state.view === 'knowledge') {
          // Live updates re-render the page; don't steal the cursor from someone typing.
          var typing = document.activeElement && document.activeElement.id === 'kb-q';
          c.innerHTML = renderKnowledge();
          var kq = document.getElementById('kb-q');
          if (kq && typing) { kq.focus(); kq.setSelectionRange(kq.value.length, kq.value.length); }
          if (kq) kq.addEventListener('keydown', function (e) { if (e.key === 'Enter') searchKnowledge(e.target.value); });
          if (kq) kq.addEventListener('input', function (e) { state.knowledgeQuery = e.target.value; });
        }
        else if (state.view === 'vault') c.innerHTML = renderVault();
        else if (state.view === 'settings') c.innerHTML = renderSettings();
      }

      window.__setView = setView;
      window.__copyCode = function (idx) {
        var list = window.__memmixCodeBlocks || [];
        if (list[idx] !== undefined) copyText(list[idx], 'Copied code snippet!');
      };
      window.__scrollChat = function (dir) {
        var el = document.querySelector('.sess-detail');
        if (!el) return;
        el.scrollTop = dir === 'top' ? 0 : el.scrollHeight;
      };
      window.__refreshCurrentChat = function () {
        if (state.selectedSessionId) openSession(state.selectedSessionId, { preserveScroll: false });
      };
      window.__setRange = function (r) { state.range = r; loadAll(); };
      window.__setSpendTab = function (t) { state.spendTab = t; render(); };
      window.__setProv = function (p) { state.providerFilter = p; render(); };
      window.__setFactFilter = function (f) { state.factFilter = f; render(); };
      window.__openSess = openSession;
      window.__triggerSync = triggerSync;
      window.__verifyVault = verifyVaultNow;
      window.__toggleClean = function () {
        var el = document.querySelector('.sess-detail');
        var top = el ? el.scrollTop : 0;
        state.cleanMode = !state.cleanMode;
        render();
        var el2 = document.querySelector('.sess-detail');
        if (el2) el2.scrollTop = top;
      };
      window.__copyHandoff = function () {
        if (state.detail && state.detail.handoffMarkdown) copyText(state.detail.handoffMarkdown, 'Copied clean handoff Markdown!');
      };
      window.__runHandoff = function (toProv) {
        if (state.detail && state.detail.session) runHandoff(state.detail.session.id, toProv);
      };
      window.__sendPrompt = function () {
        if (state.detail && state.detail.session) sendClaudePrompt(state.detail.session.id, state.detail.session.projectPath);
      };
      window.__submitNewSession = function () {
        var prov = document.getElementById('ns-prov').value;
        var cwd = document.getElementById('ns-cwd').value.trim();
        var prompt = document.getElementById('ns-prompt').value.trim();
        if (!prompt) return;
        var btn = document.getElementById('ns-go');
        btn.disabled = true; btn.textContent = 'Running...';
        api('/api/sessions/new', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ provider: prov, cwd: cwd || undefined, prompt: prompt })
        }).then(function (r) {
          toast('Session created');
          window.__closeModal();
          loadAll();
          if (r.sessionId) openSession(r.sessionId);
          showModal('Session Reply', '<div class="code-box">' + esc(r.output || 'Session started.') + '</div>');
        }).catch(function (e) {
          toast('Failed: ' + e.message);
          btn.disabled = false; btn.textContent = 'Launch Session';
        });
      };
      window.__runWebImport = function () {
        var src = document.getElementById('imp-src').value;
        var fileInp = document.getElementById('imp-file');
        if (!fileInp.files || !fileInp.files[0]) {
          toast('Choose a .json or .zip export file first');
          return;
        }
        var f = fileInp.files[0];
        var reader = new FileReader();
        reader.onload = function () {
          var isZip = f.name.toLowerCase().endsWith('.zip');
          var payload = { source: src };
          if (isZip) {
            var bytes = new Uint8Array(reader.result);
            var bin = '';
            for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
            payload.base64Zip = btoa(bin);
          } else {
            payload.rawJson = reader.result;
          }
          api('/api/import', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          }).then(function (r) {
            toast('Imported ' + r.importedCount + ' conversations!');
            loadAll();
          }).catch(function (e) { toast('Import failed: ' + e.message); });
        };
        if (f.name.toLowerCase().endsWith('.zip')) reader.readAsArrayBuffer(f);
        else reader.readAsText(f);
      };
      window.__saveSettings = function () {
        var provKeys = ['antigravity', 'claude-code', 'codex', 'cursor', 'gemini-cli', 'copilot-cli', 'chatgpt', 'claude-web'];
        var providers = {};
        provKeys.forEach(function (pid) {
          providers[pid] = {
            enabled: document.getElementById('cfg-en-' + pid).checked,
            accountLabel: document.getElementById('cfg-acc-' + pid).value.trim() || 'default',
            customPath: document.getElementById('cfg-path-' + pid).value.trim() || undefined
          };
        });
        api('/api/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            deviceId: document.getElementById('cfg-device').value.trim(),
            redactSecrets: document.getElementById('cfg-redact').checked,
            providers: providers
          })
        }).then(function () {
          toast('Settings saved & index refreshed!');
          loadAll();
        }).catch(function (e) { toast('Save failed: ' + e.message); });
      };
      window.__runFullSearch = function () {
        var inp = document.getElementById('ft-input') || document.getElementById('global-search');
        var q = inp ? inp.value.trim() : '';
        api('/api/search?q=' + encodeURIComponent(q)).then(function (r) {
          state.searchResult = r;
          setView('search');
        }).catch(function (e) { toast('Search error: ' + e.message); });
      };

      document.querySelectorAll('#nav .nav-btn').forEach(function (b) {
        b.addEventListener('click', function () { setView(b.getAttribute('data-view')); });
      });
      document.getElementById('btn-sync-top').addEventListener('click', triggerSync);
      document.getElementById('btn-palette').addEventListener('click', openCommandPalette);
      document.getElementById('btn-new-sess').addEventListener('click', openNewSessionModal);
      document.getElementById('btn-theme').addEventListener('click', function () {
        var isLight = document.documentElement.classList.toggle('theme-light');
        if (window.localStorage) window.localStorage.setItem('memmix_theme', isLight ? 'light' : 'dark');
        toast(isLight ? 'Light theme active' : 'Dark theme active');
      });
      document.getElementById('global-search').addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          var q = e.target.value.trim();
          api('/api/search?q=' + encodeURIComponent(q)).then(function (r) {
            state.searchResult = r;
            setView('search');
          });
        }
      });
      window.addEventListener('keydown', function (e) {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
          e.preventDefault();
          openCommandPalette();
        }
      });

      // One delegated listener for data-* actions (no JS built inside HTML attributes).
      document.addEventListener('click', function (e) {
        var el = e.target && e.target.closest ? e.target.closest('[data-action]') : null;
        if (!el) return;
        var action = el.dataset.action;
        if (action === 'open-sess' && el.dataset.id) {
          window.__openSess(el.dataset.id);
        } else if (action === 'kb-approve') {
          decideMemory(el.dataset.id, 'approved');
        } else if (action === 'kb-reject') {
          decideMemory(el.dataset.id, 'rejected');
        } else if (action === 'kb-index') {
          indexKnowledgeNow();
        } else if (action === 'kb-project') {
          state.knowledgeProject = state.knowledgeProject === el.dataset.id ? null : el.dataset.id;
          render();
        } else if (action === 'set-view' && el.dataset.view) {
          window.__setView(el.dataset.view);
        }
      });

      // Server-sent events over fetch (EventSource can't send the X-Memmix-Token header).
      function setSseBadge(live) {
        var b = document.getElementById('sse-badge');
        if (!b) return;
        b.innerHTML = live
          ? '<span class="dot"></span> Live SSE'
          : '<span class="dot" style="background:#f59e0b;"></span> Reconnecting';
      }
      function connectEvents() {
        if (!window.ReadableStream || !window.TextDecoder) return;
        authFetch('/api/events', { headers: { Accept: 'text/event-stream' } }).then(function (r) {
          if (!r.ok || !r.body) throw new Error('HTTP ' + r.status);
          var reader = r.body.getReader();
          var decoder = new TextDecoder();
          var buf = '';
          function pump() {
            return reader.read().then(function (chunk) {
              if (chunk.done) throw new Error('stream closed');
              buf += decoder.decode(chunk.value, { stream: true });
              var parts = buf.split('\\n\\n');
              buf = parts.pop();
              parts.forEach(function (block) {
                var ev = '';
                block.split('\\n').forEach(function (ln) {
                  if (ln.indexOf('event:') === 0) ev = ln.slice(6).trim();
                });
                if (ev === 'connected') setSseBadge(true);
                else if (ev === 'update') loadAll({ fromSse: true });
              });
              return pump();
            });
          }
          return pump();
        }).catch(function () {
          setSseBadge(false);
          setTimeout(connectEvents, 3000);
        });
      }
      try {
        connectEvents();
      } catch (e) {
        // SSE optional
      }

      loadAll();
    })();
  </script>
</body>
</html>`;
