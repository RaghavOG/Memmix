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
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; height: 100%; background: var(--bg); color: var(--text); font-family: var(--sans); font-size: 13px; }
    button, input, select, textarea { font-family: inherit; color: inherit; }
    a { color: inherit; text-decoration: none; }
    .mono { font-family: var(--mono); }
    .app { display: flex; height: 100vh; overflow: hidden; }
    .sidebar { width: 224px; background: var(--panel); border-right: 1px solid var(--border); display: flex; flex-direction: column; flex-shrink: 0; }
    .brand { padding: 14px 16px; border-bottom: 1px solid var(--border); display: flex; align-items: center; gap: 10px; }
    .brand-mark { width: 30px; height: 30px; border: 1px solid rgba(245,158,11,0.55); background: rgba(245,158,11,0.12); color: #fbbf24; font-family: var(--mono); font-weight: 700; display: flex; align-items: center; justify-content: center; font-size: 14px; }
    .nav { padding: 10px 8px; flex: 1; display: flex; flex-direction: column; gap: 3px; overflow-y: auto; }
    .nav-btn { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; background: transparent; border: 1px solid transparent; padding: 8px 10px; text-align: left; cursor: pointer; color: var(--muted); font-size: 12.5px; transition: all 0.12s; }
    .nav-btn:hover { color: var(--text); background: #11161e; }
    .nav-btn.active { color: #fde68a; background: rgba(245,158,11,0.1); border-color: rgba(245,158,11,0.35); }
    .pill { font-family: var(--mono); font-size: 10px; padding: 1px 6px; border: 1px solid var(--border-hi); background: #11161d; color: var(--muted); }
    .sidebar-foot { padding: 10px 14px; border-top: 1px solid var(--border); font-family: var(--mono); font-size: 10px; color: var(--dim); }
    .main { flex: 1; display: flex; flex-direction: column; min-width: 0; overflow: hidden; }
    .topbar { height: 52px; border-bottom: 1px solid var(--border); background: var(--panel); padding: 0 18px; display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-shrink: 0; }
    .search-box { flex: 1; max-width: 460px; position: relative; }
    .search-box input { width: 100%; background: var(--bg); border: 1px solid var(--border); padding: 7px 60px 7px 12px; font-family: var(--mono); font-size: 12px; outline: none; }
    .search-box input:focus { border-color: rgba(245,158,11,0.65); }
    .kbd-hint { position: absolute; right: 8px; top: 50%; transform: translateY(-50%); font-family: var(--mono); font-size: 10px; color: var(--dim); border: 1px solid var(--border); padding: 1px 5px; }
    .btn { background: #11161d; border: 1px solid var(--border-hi); padding: 6px 11px; font-size: 12px; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; color: var(--text); }
    .btn:hover { border-color: var(--amber); color: #fde68a; }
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
    .metric-val { font-size: 22px; font-weight: 700; margin-top: 6px; font-family: var(--mono); }
    .badge { display: inline-flex; align-items: center; gap: 5px; padding: 2px 6px; font-family: var(--mono); font-size: 10px; border: 1px solid var(--border-hi); }
    .b-antigravity { color: #fcd34d; border-color: rgba(245,158,11,0.4); background: rgba(245,158,11,0.1); }
    .b-claude-code { color: #fdba74; border-color: rgba(251,146,60,0.4); background: rgba(251,146,60,0.1); }
    .b-codex { color: #6ee7b7; border-color: rgba(16,185,129,0.4); background: rgba(16,185,129,0.1); }
    .b-live { color: #34d399; border-color: rgba(16,185,129,0.45); background: rgba(16,185,129,0.12); }
    .b-warn { color: #fda4af; border-color: rgba(244,63,94,0.4); background: rgba(244,63,94,0.1); }
    .dot { width: 7px; height: 7px; border-radius: 50%; display: inline-block; background: var(--emerald); }
    .bar-track { height: 6px; background: #141a23; overflow: hidden; margin-top: 5px; }
    .bar-fill { height: 100%; background: var(--amber); }
    .split-sessions { display: grid; grid-template-columns: 330px minmax(0, 1fr); height: 100%; margin: -20px; }
    .sess-list { border-right: 1px solid var(--border); background: var(--panel); overflow-y: auto; display: flex; flex-direction: column; }
    .sess-item { padding: 11px 14px; border-bottom: 1px solid #141a22; cursor: pointer; text-align: left; background: transparent; border-left: 2px solid transparent; width: 100%; border-top: 0; border-right: 0; }
    .sess-item:hover { background: #10151d; }
    .sess-item.active { background: #131923; border-left-color: var(--amber); }
    .sess-detail { overflow-y: auto; padding: 20px; display: flex; flex-direction: column; gap: 14px; }
    .msg { border: 1px solid var(--border); border-left-width: 3px; background: #0c1016; padding: 12px 14px; }
    .msg-user { border-left-color: var(--amber); }
    .msg-assistant { border-left-color: var(--emerald); }
    .msg-system { border-left-color: var(--dim); }
    .msg-tool { border-left-color: var(--sky); }
    .msg-body { white-space: pre-wrap; word-break: break-word; line-height: 1.55; margin-top: 8px; font-size: 13px; }
    .code-box { background: #06080b; border: 1px solid var(--border); padding: 10px 12px; font-family: var(--mono); font-size: 11.5px; overflow-x: auto; white-space: pre-wrap; }
    .tabs { display: inline-flex; border: 1px solid var(--border); background: var(--panel); padding: 2px; gap: 2px; }
    .tab-btn { background: transparent; border: 0; padding: 5px 10px; font-family: var(--mono); font-size: 11px; color: var(--muted); cursor: pointer; }
    .tab-btn.active { background: rgba(245,158,11,0.16); color: #fcd34d; }
    .modal-backdrop { position: fixed; inset: 0; z-index: 60; background: rgba(15,23,42,0.45); backdrop-filter: blur(8px); display: flex; align-items: center; justify-content: center; padding: 16px; }
    .modal { width: 100%; max-width: 580px; background: var(--panel-2); border: 1px solid var(--border-hi); padding: 18px; max-height: 85vh; overflow-y: auto; }
    .row { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
    .toast { position: fixed; right: 18px; bottom: 18px; z-index: 80; background: #111827; border: 1px solid rgba(16,185,129,0.5); color: #a7f3d0; padding: 10px 14px; font-family: var(--mono); font-size: 11.5px; }
    details summary { cursor: pointer; font-family: var(--mono); font-size: 11px; color: var(--muted); }
    @media (max-width: 1080px) {
      .cols-6 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
      .cols-3 { grid-template-columns: 1fr; }
      .cols-2 { grid-template-columns: 1fr; }
      .split-sessions { grid-template-columns: 1fr; height: auto; }
      .sidebar { width: 180px; }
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
        <button class="nav-btn" data-view="search"><span>Full-Text Search</span><span class="pill">/</span></button>
        <button class="nav-btn" data-view="analytics"><span>Token &amp; Cost</span></button>
        <button class="nav-btn" data-view="projects"><span>Projects</span><span class="pill" id="badge-projects">0</span></button>
        <button class="nav-btn" data-view="vault"><span>Vault &amp; Sync</span></button>
      </nav>
      <div class="sidebar-foot" id="sidebar-foot">
        Device: detecting...<br/>
        100% local · localhost only
      </div>
    </aside>

    <div class="main">
      <header class="topbar">
        <div class="row" style="gap:10px;">
          <strong id="view-title" style="font-size:14px;">Pulse</strong>
          <span class="badge b-live"><span class="dot"></span> Local Live</span>
        </div>
        <div class="search-box">
          <input id="global-search" placeholder="Search every message, tool, project..." />
          <span class="kbd-hint">Ctrl+K</span>
        </div>
        <div class="row">
          <button class="btn" id="btn-palette">Commands</button>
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
      var state = {
        view: 'pulse',
        range: '7',
        spendTab: 'model',
        providerFilter: 'all',
        sessionSearch: '',
        selectedSessionId: null,
        cleanMode: true,
        overview: null,
        sessions: [],
        projects: [],
        detail: null,
        searchResult: null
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

      function provBadge(p) {
        var cls = 'b-' + p;
        var label = p === 'claude-code' ? 'Claude Code' : p === 'codex' ? 'OpenAI Codex' : 'Antigravity';
        return '<span class="badge ' + cls + '">' + label + '</span>';
      }

      function toast(msg) {
        var el = document.getElementById('toast');
        el.textContent = msg;
        el.style.display = 'block';
        clearTimeout(window.__memmixToast);
        window.__memmixToast = setTimeout(function () { el.style.display = 'none'; }, 2800);
      }

      function api(path, opts) {
        return fetch(path, opts).then(function (r) {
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
        var w = 140, h = 26;
        var pts = vals.map(function (v, i) {
          var x = (i / Math.max(1, vals.length - 1)) * w;
          var y = h - 3 - ((v / max) * (h - 6));
          return x.toFixed(1) + ',' + y.toFixed(1);
        }).join(' ');
        return '<svg width="100%" height="26" viewBox="0 0 140 26" preserveAspectRatio="none"><polyline fill="none" stroke="' + (color || '#f59e0b') + '" stroke-width="1.6" points="' + pts + '"/></svg>';
      }

      function loadAll() {
        return Promise.all([
          api('/api/overview?range=' + encodeURIComponent(state.range)),
          api('/api/sessions'),
          api('/api/projects')
        ]).then(function (res) {
          state.overview = res[0];
          state.sessions = res[1].sessions || [];
          state.projects = res[2].projects || [];
          document.getElementById('badge-live').textContent = String((state.overview.liveNow || []).length);
          document.getElementById('badge-sessions').textContent = String(state.sessions.length);
          document.getElementById('badge-projects').textContent = String(state.projects.length);
          document.getElementById('sidebar-foot').innerHTML =
            'Device: <strong style="color:#e2e8f0;">' + esc(state.overview.deviceId) + '</strong><br/>' +
            'Storage: ' + esc(state.overview.vault.storage) + '<br/>100% local · localhost only';
          if (!state.selectedSessionId && state.sessions.length > 0) {
            state.selectedSessionId = state.sessions[0].id;
          }
          render();
        }).catch(function (err) {
          document.getElementById('content').innerHTML = '<div class="card" style="color:#fda4af;">Failed to load local data: ' + esc(err.message) + '</div>';
        });
      }

      function setView(v) {
        state.view = v;
        var titles = {
          pulse: 'Pulse Overview',
          sessions: 'Sessions & Handoff',
          search: 'Sub-Millisecond Search',
          analytics: 'Token & Cost Analytics',
          projects: 'Projects & Codebases',
          vault: 'Vault & Sync'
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

      function openSession(id) {
        state.selectedSessionId = id;
        state.view = 'sessions';
        document.getElementById('view-title').textContent = 'Sessions & Handoff';
        document.querySelectorAll('#nav .nav-btn').forEach(function (b) {
          b.classList.toggle('active', b.getAttribute('data-view') === 'sessions');
        });
        api('/api/sessions/' + encodeURIComponent(id)).then(function (d) {
          state.detail = d;
          render();
        }).catch(function (err) { toast('Load failed: ' + err.message); });
      }

      function triggerSync() {
        var btn = document.getElementById('btn-sync-top');
        btn.disabled = true;
        btn.textContent = 'Syncing...';
        api('/api/sync', { method: 'POST' })
          .then(function (r) {
            toast(r.message || ('Synced ' + (r.synced || 0) + ' sessions'));
            return loadAll();
          })
          .catch(function (e) { toast('Sync note: ' + e.message); })
          .finally(function () { btn.disabled = false; btn.textContent = 'Sync Now'; });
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
          openSession(sessionId);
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
            { label: 'Go to Full-Text Search', action: function () { window.__closeModal(); setView('search'); } },
            { label: 'Go to Token & Cost Analytics', action: function () { window.__closeModal(); setView('analytics'); } },
            { label: 'Go to Projects', action: function () { window.__closeModal(); setView('projects'); } },
            { label: 'Go to Vault & Sync', action: function () { window.__closeModal(); setView('vault'); } },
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
        var dailyCounts = (o.dailyActivity || []).map(function (d) { return d.messages; });
        var hourlyCounts = (o.hourlyActivity || []).map(function (h) { return h.messages; });
        var spendRows = state.spendTab === 'model' ? (o.spendByModel || []) : (o.spendByProvider || []);
        var maxCost = Math.max.apply(null, spendRows.map(function (r) { return r.costUsd; }).concat([0.0001]));

        return '' +
          '<div class="row" style="margin-bottom:14px;">' +
            '<div><div class="label">Local Workspace · ' + esc(o.deviceId) + '</div><div style="font-size:12px; color:var(--muted); margin-top:2px;">What is running, what you did, and what it cost</div></div>' +
            '<div class="tabs">' +
              [['1', 'Today'], ['7', '7 days'], ['30', '30 days'], ['all', 'All time']].map(function (t) {
                return '<button class="tab-btn ' + (state.range === t[0] ? 'active' : '') + '" onclick="window.__setRange(&#39;' + t[0] + '&#39;)">' + t[1] + '</button>';
              }).join('') +
            '</div>' +
          '</div>' +

          '<div class="label" style="margin-bottom:8px;">Live &amp; Most Recent Sessions (' + (o.liveNow || []).length + ')</div>' +
          '<div class="grid cols-3" style="margin-bottom:16px;">' +
            (o.liveNow || []).map(function (s) {
              return '<div class="card card-click" onclick="window.__openSess(&#39;' + esc(s.id) + '&#39;)">' +
                '<div class="row">' + provBadge(s.provider) + (s.isLive ? '<span class="badge b-live"><span class="dot"></span> active</span>' : '<span class="mono" style="font-size:10px; color:var(--dim);">' + relTime(s.lastMessageAt) + '</span>') + '</div>' +
                '<div style="font-weight:600; margin-top:8px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">' + esc(s.title) + '</div>' +
                '<div class="row mono" style="font-size:10.5px; color:var(--muted); margin-top:8px;"><span>' + esc(s.modelPrimary || 'default') + '</span><span>' + fmtTok(s.totalInputTokens + s.totalOutputTokens) + ' tok · ' + fmtCost(s.estimatedCostUsd) + '</span></div>' +
              '</div>';
            }).join('') +
          '</div>' +

          '<div class="grid cols-6" style="margin-bottom:16px;">' +
            '<div class="card"><div class="label">Sessions</div><div class="metric-val">' + st.sessions + '</div>' + sparkSvg(dailyCounts, '#f59e0b') + '</div>' +
            '<div class="card"><div class="label">User Prompts</div><div class="metric-val">' + st.userTurns + '</div>' + sparkSvg(hourlyCounts, '#fb923c') + '</div>' +
            '<div class="card"><div class="label">Tokens</div><div class="metric-val">' + fmtTok(st.totalTokens) + '</div>' + sparkSvg(dailyCounts, '#38bdf8') + '</div>' +
            '<div class="card"><div class="label">Est. Cost</div><div class="metric-val" style="color:#fcd34d;">' + fmtCost(st.estimatedCostUsd) + '</div>' + sparkSvg(dailyCounts, '#10b981') + '</div>' +
            '<div class="card"><div class="label">Tool Calls</div><div class="metric-val">' + st.toolCalls + '</div>' + sparkSvg(hourlyCounts, '#38bdf8') + '</div>' +
            '<div class="card"><div class="label">Tool Errors</div><div class="metric-val" style="color:' + (st.failedTools > 0 ? '#fda4af' : '#6ee7b7') + ';">' + st.failedTools + '</div>' + sparkSvg(hourlyCounts, '#f43f5e') + '</div>' +
          '</div>' +

          '<div class="grid cols-3" style="margin-bottom:16px;">' +
            '<div class="card" style="grid-column: span 1;">' +
              '<div class="row" style="margin-bottom:10px;"><strong style="font-size:13px;">Continue Where You Left Off</strong><button class="btn" onclick="window.__setView(&#39;sessions&#39;)">All →</button></div>' +
              '<div style="display:flex; flex-direction:column; gap:8px;">' +
                (o.continueList || []).map(function (s) {
                  return '<div class="card-click" style="border:1px solid #161d28; padding:8px 10px; background:#080a0d;" onclick="window.__openSess(&#39;' + esc(s.id) + '&#39;)">' +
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
                  '<button class="tab-btn ' + (state.spendTab === 'model' ? 'active' : '') + '" onclick="window.__setSpendTab(&#39;model&#39;)">By Model</button>' +
                  '<button class="tab-btn ' + (state.spendTab === 'provider' ? 'active' : '') + '" onclick="window.__setSpendTab(&#39;provider&#39;)">By Tool</button>' +
                '</div>' +
              '</div>' +
              '<div style="display:flex; flex-direction:column; gap:10px;">' +
                (spendRows.length ? spendRows.map(function (r) {
                  var pct = Math.max(4, Math.round((r.costUsd / maxCost) * 100));
                  return '<div><div class="row mono" style="font-size:11px;"><span>' + esc(r.model || r.provider) + '</span><span>' + fmtTok(r.tokens) + ' · ' + fmtCost(r.costUsd) + '</span></div>' +
                    '<div class="bar-track"><div class="bar-fill" style="width:' + pct + '%;"></div></div></div>';
                }).join('') : '<div style="color:var(--dim);">No token spend recorded in this window.</div>') +
              '</div>' +
            '</div>' +

            '<div class="card">' +
              '<div class="row" style="margin-bottom:10px;"><strong style="font-size:13px;">Sources &amp; Attention</strong><button class="btn" onclick="window.__setView(&#39;vault&#39;)">Vault →</button></div>' +
              '<div style="display:flex; flex-direction:column; gap:8px;">' +
                (o.sources || []).map(function (src) {
                  return '<div class="row" style="border:1px solid #161d28; padding:7px 9px; background:#080a0d;">' +
                    '<div>' + provBadge(src.provider) + '<div class="mono" style="font-size:10px; color:var(--dim); margin-top:2px;">' + esc(src.baseDir) + '</div></div>' +
                    '<span class="mono" style="font-size:11px; color:' + (src.detected ? '#6ee7b7' : '#fda4af') + ';">' + (src.detected ? src.sessionCount + ' chats' : 'not found') + '</span>' +
                  '</div>';
                }).join('') +
                (o.attention || []).slice(0, 3).map(function (a) {
                  return '<div class="card-click" onclick="window.__setView(&#39;' + a.actionView + '&#39;)" style="border:1px solid rgba(245,158,11,0.35); background:rgba(245,158,11,0.06); padding:8px 10px;">' +
                    '<div style="font-size:11.5px; font-weight:600; color:#fde68a;">' + esc(a.title) + '</div>' +
                    '<div style="font-size:11px; color:var(--muted); margin-top:2px;">' + esc(a.detail) + '</div>' +
                  '</div>';
                }).join('') +
              '</div>' +
            '</div>' +
          '</div>';
      }

      function renderSessions() {
        var q = state.sessionSearch.trim().toLowerCase();
        var filtered = (state.sessions || []).filter(function (s) {
          if (state.providerFilter !== 'all' && s.provider !== state.providerFilter) return false;
          if (q && (s.title + ' ' + (s.projectPath || '') + ' ' + s.externalId).toLowerCase().indexOf(q) === -1) return false;
          return true;
        });

        var d = state.detail;
        var detailHtml = '<div class="sess-detail"><div class="card">Select a session from the left to inspect or hand off.</div></div>';
        if (d && d.session) {
          var s = d.session;
          var sum = d.summary || {};
          var compactions = (d.messages || []).filter(function (m) { return m.role === 'system' && (m.content || '').indexOf('[Compaction Summary]') === 0; });
          var latestCompaction = compactions.length ? compactions[compactions.length - 1] : null;
          var userPrompts = (d.messages || []).filter(function (m) { return m.role === 'user' && (m.content || '').trim(); });
          var visibleMsgs = (d.messages || []).filter(function (m) {
            if (!state.cleanMode) return true;
            if (m.role === 'tool' || m.role === 'system') return false;
            return Boolean((m.content || '').trim());
          });

          detailHtml = '<div class="sess-detail">' +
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
                  '<button class="btn" onclick="window.__toggleClean()">' + (state.cleanMode ? 'Clean View (No Tools)' : 'Raw View (All Tools)') + '</button>' +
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
              ? '<div class="card" style="border-color:rgba(245,158,11,0.4); background:rgba(245,158,11,0.05);">' +
                  '<details><summary style="color:#fcd34d;">Latest Compaction Summary captured (' + relTime(latestCompaction.createdAt) + ') — click to expand</summary>' +
                  '<div class="msg-body" style="margin-top:10px; color:#e2e8f0;">' + esc(latestCompaction.content.replace(/^\\[Compaction Summary\\]\\s*/i, '')) + '</div></details></div>'
              : '') +

            (userPrompts.length
              ? '<div class="card"><details><summary>All User Prompts (' + userPrompts.length + ') — click to scan all prompts in this chat</summary>' +
                  '<ol style="margin:10px 0 0; padding-left:18px; display:flex; flex-direction:column; gap:6px; font-size:12px; color:var(--muted);">' +
                    userPrompts.map(function (u) {
                      var t = (u.content || '').trim().replace(/\\s+/g, ' ');
                      return '<li><a href="#msg-' + esc(u.id) + '" style="color:#fde68a;">' + esc(t.slice(0, 220)) + (t.length > 220 ? '...' : '') + '</a></li>';
                    }).join('') +
                  '</ol></details></div>'
              : '') +

            visibleMsgs.map(function (m) {
              var cls = 'msg-' + m.role;
              return '<article id="msg-' + esc(m.id) + '" class="msg ' + cls + '">' +
                '<div class="row"><span class="mono" style="font-size:10.5px; font-weight:700;">' + esc(m.role.toUpperCase()) + (m.model ? ' · ' + esc(m.model) : '') + '</span>' +
                '<span class="mono" style="font-size:10px; color:var(--dim);">' + esc(new Date(m.createdAt).toLocaleString()) + '</span></div>' +
                (!state.cleanMode && m.thinking ? '<details style="margin-top:8px;"><summary>Thinking</summary><div class="code-box" style="margin-top:6px;">' + esc(m.thinking) + '</div></details>' : '') +
                (m.content ? '<div class="msg-body">' + esc(m.content) + '</div>' : '') +
                (!state.cleanMode && m.toolCalls && m.toolCalls.length
                  ? m.toolCalls.map(function (tc) {
                      return '<details style="margin-top:8px;"><summary>Tool: ' + esc(tc.name) + '</summary>' +
                        (tc.output ? '<div class="code-box" style="margin-top:6px;">' + esc(tc.output.slice(0, 2500)) + '</div>' : '') +
                        '</details>';
                    }).join('')
                  : '') +
              '</article>';
            }).join('') +
          '</div>';
        }

        return '<div class="split-sessions">' +
          '<aside class="sess-list">' +
            '<div style="padding:10px; border-bottom:1px solid var(--border); display:flex; flex-direction:column; gap:8px;">' +
              '<input id="sess-filter-q" value="' + esc(state.sessionSearch) + '" placeholder="Filter sessions..." style="width:100%; background:var(--bg); border:1px solid var(--border); padding:6px 9px; font-family:var(--mono); font-size:11.5px; outline:none;" />' +
              '<div class="tabs" style="width:100%;">' +
                [['all', 'All'], ['antigravity', 'AGY'], ['claude-code', 'Claude'], ['codex', 'Codex']].map(function (p) {
                  return '<button class="tab-btn ' + (state.providerFilter === p[0] ? 'active' : '') + '" style="flex:1;" onclick="window.__setProv(&#39;' + p[0] + '&#39;)">' + p[1] + '</button>';
                }).join('') +
              '</div>' +
            '</div>' +
            '<div>' +
              filtered.map(function (s) {
                var act = state.selectedSessionId === s.id ? 'active' : '';
                return '<button class="sess-item ' + act + '" onclick="window.__openSess(&#39;' + esc(s.id) + '&#39;)">' +
                  '<div class="row">' + provBadge(s.provider) + '<span class="mono" style="font-size:10px; color:var(--dim);">' + relTime(s.lastMessageAt) + '</span></div>' +
                  '<div style="font-weight:600; margin-top:5px; line-height:1.35; overflow:hidden; text-overflow:ellipsis; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical;">' + esc(s.title) + '</div>' +
                  '<div class="mono" style="font-size:10px; color:var(--dim); margin-top:4px;">' + s.userPromptCount + ' prompts · ' + fmtTok(s.totalInputTokens + s.totalOutputTokens) + ' tok</div>' +
                '</button>';
              }).join('') +
            '</div>' +
          '</aside>' +
          detailHtml +
        '</div>';
      }

      function renderSearch() {
        var sr = state.searchResult;
        return '<div style="max-width:920px; margin:0 auto; display:flex; flex-direction:column; gap:14px;">' +
          '<div class="card">' +
            '<div class="row">' +
              '<input id="ft-input" value="' + esc(sr ? sr.query : '') + '" placeholder="Search across all local Antigravity, Claude Code &amp; Codex messages..." style="flex:1; background:var(--bg); border:1px solid var(--border-hi); padding:9px 12px; font-family:var(--mono); font-size:12.5px; outline:none;" />' +
              '<button class="btn btn-primary" onclick="window.__runFullSearch()">Search Archive</button>' +
            '</div>' +
            (sr ? '<div class="mono" style="font-size:11px; color:var(--muted); margin-top:8px;">Searched ' + sr.totalMessagesSearched.toLocaleString() + ' messages across ' + sr.totalSessionsSearched + ' sessions in <strong style="color:#6ee7b7;">' + sr.elapsedMs + ' ms</strong> · ' + sr.matches.length + ' matches shown</div>' : '<div class="mono" style="font-size:11px; color:var(--dim); margin-top:8px;">In-memory full-text index across every message, error trace, and file path.</div>') +
          '</div>' +
          (sr && sr.matches ? sr.matches.map(function (m) {
            return '<div class="card card-click" onclick="window.__openSess(&#39;' + esc(m.sessionId) + '&#39;)">' +
              '<div class="row">' + provBadge(m.provider) + '<span class="pill">' + esc(m.role.toUpperCase()) + '</span><span class="mono" style="font-size:10px; color:var(--dim);">' + relTime(m.createdAt) + '</span></div>' +
              '<div style="font-weight:600; margin-top:6px;">' + esc(m.title) + '</div>' +
              '<div class="code-box" style="margin-top:8px; font-size:11.5px; color:#cbd5e1;">' + esc(m.snippet) + '</div>' +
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
            '<div class="card"><div class="label">Cache Read Tokens</div><div class="metric-val" style="color:#6ee7b7;">' + fmtTok(st.cacheReadTokens) + '</div></div>' +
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
                  var pct = Math.max(5, Math.round((t.count / maxTool) * 100));
                  return '<div><div class="row mono" style="font-size:11px;"><span>' + esc(t.name) + '</span><span>' + t.count + ' calls' + (t.failures ? ' · <span style="color:#fda4af;">' + t.failures + ' fail</span>' : '') + '</span></div>' +
                    '<div class="bar-track"><div class="bar-fill" style="width:' + pct + '%; background:#38bdf8;"></div></div></div>';
                }).join('') : '<div style="color:var(--dim);">No tool calls in selected window.</div>') +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>';
      }

      function renderProjects() {
        return '<div class="grid cols-3">' +
          (state.projects || []).map(function (p) {
            return '<div class="card card-click" onclick="window.__openSess(&#39;' + esc(p.latestSessionId) + '&#39;)">' +
              '<div class="row"><strong>' + esc(p.name) + '</strong><span class="pill">' + p.sessionCount + ' chats</span></div>' +
              '<div class="mono" style="font-size:10.5px; color:var(--dim); margin-top:4px; word-break:break-all;">' + esc(p.projectPath) + '</div>' +
              '<div class="row" style="margin-top:10px; justify-content:flex-start; gap:6px;">' + (p.providers || []).map(provBadge).join('') + '</div>' +
              '<div class="row mono" style="font-size:11px; color:var(--muted); margin-top:10px;"><span>' + fmtTok(p.totalTokens) + ' tok</span><span>' + fmtCost(p.estimatedCostUsd) + ' · ' + relTime(p.lastActiveAt) + '</span></div>' +
            '</div>';
          }).join('') +
        '</div>';
      }

      function renderVault() {
        var o = state.overview;
        if (!o) return 'Loading...';
        var v = o.vault;
        return '<div style="max-width:860px; display:flex; flex-direction:column; gap:14px;">' +
          '<div class="card">' +
            '<div class="row"><div><strong style="font-size:14px;">Memmix Sync &amp; Redaction Vault</strong><div class="mono" style="font-size:11px; color:var(--dim); margin-top:3px;">Secrets scrubbed before any sync leaves this machine</div></div>' +
              '<button class="btn btn-primary" onclick="window.__triggerSync()">Run Incremental Sync</button>' +
            '</div>' +
            '<div class="grid cols-3" style="margin-top:14px;">' +
              '<div><div class="label">Storage Target</div><div class="mono" style="margin-top:4px;">' + esc(v.storage) + '</div></div>' +
              '<div><div class="label">Credential Backend</div><div class="mono" style="margin-top:4px;">' + esc(v.credentialBackend) + '</div></div>' +
              '<div><div class="label">Secret Redaction</div><div class="mono" style="margin-top:4px; color:#6ee7b7;">' + (v.redactSecrets ? 'Enabled' : 'Disabled') + '</div></div>' +
              '<div><div class="label">Tracked Files</div><div class="mono" style="margin-top:4px;">' + v.trackedFiles + '</div></div>' +
              '<div><div class="label">Last Sync</div><div class="mono" style="margin-top:4px;">' + (v.lastSyncAt ? relTime(v.lastSyncAt) : 'Never') + '</div></div>' +
              '<div><div class="label">Compactions Preserved</div><div class="mono" style="margin-top:4px;">' + o.stats.compactions + '</div></div>' +
            '</div>' +
          '</div>' +

          '<div class="card">' +
            '<div class="label">Config &amp; State Files</div>' +
            '<div class="code-box" style="margin-top:8px;">Config: ' + esc(v.configPath) + '\\nState:  ' + esc(v.statePath) + '\\n\\n' + esc(JSON.stringify(v.config || { notice: 'Run memmix init in your terminal to configure remote GitHub/MongoDB/Postgres sync.' }, null, 2)) + '</div>' +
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
        else if (state.view === 'vault') c.innerHTML = renderVault();
      }

      window.__setView = setView;
      window.__setRange = function (r) { state.range = r; loadAll(); };
      window.__setSpendTab = function (t) { state.spendTab = t; render(); };
      window.__setProv = function (p) { state.providerFilter = p; render(); };
      window.__openSess = openSession;
      window.__triggerSync = triggerSync;
      window.__toggleClean = function () { state.cleanMode = !state.cleanMode; render(); };
      window.__copyHandoff = function () {
        if (state.detail && state.detail.handoffMarkdown) copyText(state.detail.handoffMarkdown, 'Copied clean handoff Markdown!');
      };
      window.__runHandoff = function (toProv) {
        if (state.detail && state.detail.session) runHandoff(state.detail.session.id, toProv);
      };
      window.__sendPrompt = function () {
        if (state.detail && state.detail.session) sendClaudePrompt(state.detail.session.id, state.detail.session.projectPath);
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

      loadAll();
    })();
  </script>
</body>
</html>`;
