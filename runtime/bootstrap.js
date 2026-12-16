// Antigravity 日本語化パッチ — ページ（メインワールド）で動く本体
//
// Antigravity 2.x は Google 純正の日本語カタログ（/i18n/ja.json）を同梱しているが、
// 機能フラグ "enable-i18n" が無効なため英語カタログ（/i18n/en.json）しか読まれない。
//   1) en.json の取得を ja.json に差し替える
//      ・Google が訳している項目はそのまま使う（公式の訳が常に優先）
//      ・英語のまま残っている項目だけ、補完辞書 → 同じ英文の公式訳（別 ID）の順で埋める
//   2) 数値・複数形の書式を日本語にする（chrome.i18n.getUILanguage → "ja"）
//   3) <html lang="ja"> を維持して日本語フォントを使わせる
//   4) カタログを通らない固定文字列だけ、画面上の完全一致で置き換える（任意）
//      ・権限の確認や承認の画面は対象外（そこは公式カタログの訳か原文だけを出す）
// 機能フラグ・設定・通信先・会話内容には触れない。失敗したら英語のまま動く。
// この関数は文字列化されてページに渡されるため、外側の変数を参照しないこと。
function antigravityJaBootstrap(payload) {
  'use strict';
  var LOCALE = 'ja';
  var MARK = '__antigravityJaPatch';
  if (window[MARK]) return;
  try { Object.defineProperty(window, MARK, { value: payload.version || true }); } catch (e) { return; }
  if (window.top !== window) return;
  if (location.protocol !== 'http:' || !/^(127\.0\.0\.1|localhost)$/.test(location.hostname) || !location.port) return;

  var JA = /[぀-ヿ㐀-鿿]/;
  var hasOwn = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };
  var isHub = function () {
    var cfg = window.__APP_CONFIG__;
    return !!(cfg && cfg.productName === 'antigravity');
  };

  var supplement = payload.supplement || null;
  var options = payload.options || {};
  var fallback = null;      // 固定文字列の対訳（英文 → 日本語）
  var catalogKeys = null;   // 固定文字列のうち、訳を公式カタログから引くもの
  if (payload.fallback) {
    fallback = {};
    var src = payload.fallback.dict || {};
    for (var fk in src) if (hasOwn(src, fk)) fallback[fk] = src[fk];
    catalogKeys = {};
    var keys = payload.fallback.catalogKeys || [];
    for (var ki = 0; ki < keys.length; ki++) catalogKeys[keys[ki]] = true;
  }
  var domRescan = null;

  // ---- 1) 翻訳カタログ ------------------------------------------------------
  // ja: 日本語カタログ（書き換える） / en: 英語カタログ（参照のみ。取れなければ null）
  function patchCatalog(ja, en) {
    // 同じ英文に対する公式訳（別 ID）を集める: 英文 → { 訳: 件数 }
    var twins = null;
    if (en) {
      twins = Object.create(null);
      for (var tid in en) {
        if (!hasOwn(en, tid) || !hasOwn(ja, tid)) continue;
        var te = en[tid], tj = ja[tid];
        if (!te || !tj || typeof te.message !== 'string' || typeof tj.message !== 'string') continue;
        if (!JA.test(tj.message)) continue;
        var bucket = twins[te.message] || (twins[te.message] = Object.create(null));
        bucket[tj.message] = (bucket[tj.message] || 0) + 1;
      }
    }
    // 訳が 1 通りに決まっているときだけ返す
    var unanimous = function (message) {
      var bucket = twins && twins[message];
      if (!bucket) return null;
      var only = null;
      for (var t in bucket) { if (only !== null) return null; only = t; }
      return only;
    };
    // いちばん多く使われている訳を返す
    var majority = function (message) {
      var bucket = twins && twins[message];
      if (!bucket) return null;
      var best = null, bestCount = 0;
      for (var t in bucket) if (bucket[t] > bestCount) { best = t; bestCount = bucket[t]; }
      return best;
    };
    for (var id in ja) {
      if (!hasOwn(ja, id)) continue;
      var entry = ja[id];
      if (!entry || typeof entry.message !== 'string' || JA.test(entry.message)) continue;
      var text = null;
      if (supplement && hasOwn(supplement, entry.message) && typeof supplement[entry.message] === 'string') {
        text = supplement[entry.message];
      } else if (entry.message.length >= 8 && entry.message.indexOf(' ') > 0) {
        // 補完辞書にない（＝今後の更新で増えた）複数語の文だけ、公式訳を流用する
        text = unanimous(entry.message);
      }
      if (!text) continue;
      var copy = {};
      for (var k in entry) copy[k] = entry[k];
      copy.message = text;
      ja[id] = copy;
    }
    // 固定文字列のうち公式カタログにも同じ英文があるものは、公式の訳語を使う
    if (fallback && catalogKeys && twins) {
      for (var key in catalogKeys) {
        if (!hasOwn(catalogKeys, key) || hasOwn(fallback, key)) continue;
        var official = majority(key);
        if (official) fallback[key] = official;
      }
    }
    return ja;
  }

  var originalFetch = window.fetch;
  if (typeof originalFetch === 'function') {
    window.fetch = function fetch(input, init) {
      var self = this;
      var args = arguments;
      try {
        var raw = typeof input === 'string' ? input
          : (input && typeof input.href === 'string') ? input.href
          : (input && typeof input.url === 'string') ? input.url : null;
        if (raw !== null && isHub()) {
          var url = new URL(raw, location.href);
          var m = /^(.*\/i18n\/)(en|ja)\.json$/.exec(url.pathname);
          if (url.origin === location.origin && m) {
            var passThrough = function () { return originalFetch.apply(self, args); };
            var load = function (name) {
              var u = new URL(url.href);
              u.pathname = m[1] + name + '.json';
              return originalFetch.call(self, u.href, init).then(function (res) {
                return res.ok ? res.json() : null;
              }).then(function (data) {
                return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
              });
            };
            return Promise.all([
              load(LOCALE),
              load('en')['catch'](function () { return null; }),
            ]).then(function (both) {
              if (!both[0]) return passThrough();
              var body = JSON.stringify(patchCatalog(both[0], both[1]));
              if (domRescan) domRescan();
              return new Response(body, {
                status: 200,
                headers: { 'Content-Type': 'application/json; charset=utf-8' },
              });
            })['catch'](passThrough);
          }
        }
      } catch (e) { /* 何かあれば素通し（英語のまま動く） */ }
      return originalFetch.apply(self, args);
    };
  }

  // ---- 2) 数値・複数形の書式 ---------------------------------------------------
  // アプリは chrome.i18n.getUILanguage() を数値の書式と複数形の選択にだけ使っている。
  if (options.uiLanguage !== false) {
    try {
      var chromeObj = window.chrome || (window.chrome = {});
      var current = chromeObj.i18n;
      Object.defineProperty(chromeObj, 'i18n', {
        configurable: true,
        enumerable: true,
        get: function () { return current; },
        set: function (v) {
          if (v && typeof v === 'object' && isHub()) {
            var out = {};
            for (var k in v) out[k] = v[k];
            out.getUILanguage = function () { return LOCALE; };
            current = out;
          } else {
            current = v;
          }
        },
      });
    } catch (e) {}
  }

  // ---- 3) <html lang="ja"> ---------------------------------------------------
  var fixLang = function () {
    var de = document.documentElement;
    if (de && isHub() && de.getAttribute('lang') !== LOCALE) de.setAttribute('lang', LOCALE);
  };
  var langWatched = false;
  var watchLang = function () {
    var de = document.documentElement;
    if (!de || langWatched) return;
    langWatched = true;
    fixLang();
    new MutationObserver(fixLang).observe(de, { attributes: true, attributeFilter: ['lang'] });
  };

  // ---- 4) 固定文字列の補完（画面上の完全一致のみ） ------------------------------
  var LABELS = [
    'button', '[role="button"]', '[role^="menuitem"]', '[role="tab"]', '[role="option"]',
    '[role="switch"]', '[role="checkbox"]', '[role="radio"]', '[role="tooltip"]', '[role="heading"]',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'label', 'option', 'summary', 'th', 'legend',
  ].join(',');
  var EXCLUDED = [
    'script', 'style', 'noscript', 'code', 'pre', 'kbd', 'samp', 'svg', 'iframe', 'webview',
    'textarea', 'input', 'select', '[contenteditable]:not([contenteditable="false"])',
    '[translate="no"]', '.notranslate', '[role="log"]', '[role="treeitem"]', '[role="textbox"]',
    '[role="terminal"]', '.monaco-editor', '.xterm', '.markdown-body', '.rendered-markdown', '.prose',
    '.font-mono', '.chat-response', '.chat-request',
    // 会話・成果物・ファイル名など、ユーザーやエージェントが書いた内容
    '[data-testid="user-message-bubble"]', '[data-testid="user-input-step"]',
    '[data-testid="planner-response-text"]', '[data-testid="progress-update-response-text"]',
    '[data-testid="artifact-view"]', '[data-testid="commentable-content"]',
    '[data-testid="terminal-surface"]', '[data-testid="transcript-line-text"]',
    '[data-testid^="conversation-row-"]', '[data-testid^="conversation-navigator"]',
    '[data-testid^="conversation-hover-card"]', '[data-testid="file-title-name"]',
    '[data-testid="file-title-badge"]', '[data-testid="subagent-tab-header-title"]',
    '[data-testid="side-question-question"]', '[data-testid="side-question-followup-user"]',
    // プロジェクト名・エージェント名・アカウント名など、ユーザーが付けた名前
    '[data-project-name]', '[data-project-card]', '[data-card-name]', '[data-project-label]',
    '[data-file-uri]', '[data-resource-name]', '[data-turn-index]', '[data-frame-key]',
    '[data-testid="project-selector-trigger"]', '[data-testid="project-selector-item"]',
    '[data-testid="project-selector-github-repo-item"]', '[data-testid="project-header"]',
    '[data-testid^="project-invite-row-"]', '[data-testid^="sidebar-agent-row-"]',
    '[data-testid^="sidebar-agent-thread-"]', '[data-testid^="sidebar-agent-hover-card"]',
    '[data-testid="settings-nav-item-Account"]',
    // 権限の確認・承認・実行コマンドの表示。ここは公式カタログの訳か原文だけを出す
    '[data-testid*="permission"]', '[data-testid*="confirmation"]', '[data-testid^="confirm-"]',
    '[data-testid*="-confirm"]', '[data-testid*="command"]', '[data-testid*="approval"]',
    '[role="alertdialog"]',
  ].join(',');
  var ATTRS = ['aria-label', 'title', 'placeholder'];

  function lookup(text) {
    var key = text.trim();
    if (!key || !hasOwn(fallback, key)) return null;
    var start = text.indexOf(key);
    return text.slice(0, start) + fallback[key] + text.slice(start + key.length);
  }

  function translateText(node) {
    var parent = node.parentElement;
    if (!parent) return;
    var key = node.data.trim();
    if (!key || key.length > 400 || !hasOwn(fallback, key)) return;
    // 単語1つの文字列はボタン等の中だけ。複数語の UI 文はどこでも可（除外領域を除く）。
    if (key.indexOf(' ') < 0 && !parent.closest(LABELS)) return;
    if (parent.closest(EXCLUDED)) return;
    var next = lookup(node.data);
    if (next !== null && next !== node.data) node.data = next;
  }

  function translateAttributes(el) {
    if (!el.hasAttributes || !el.hasAttributes()) return;
    for (var i = 0; i < ATTRS.length; i++) {
      var name = ATTRS[i];
      var value = el.getAttribute(name);
      if (!value) continue;
      var next = lookup(value);
      if (next === null || next === value) continue;
      if (el.closest('[contenteditable]:not([contenteditable="false"]), .monaco-editor, .xterm, .markdown-body, .prose, ' +
                     '[data-testid*="permission"], [data-testid*="confirmation"], [data-testid^="confirm-"], ' +
                     '[data-testid*="-confirm"], [data-testid*="command"], [data-testid*="approval"], [role="alertdialog"]')) continue;
      el.setAttribute(name, next);
    }
  }

  function scan(root) {
    if (!root || !root.isConnected) return;
    if (root.nodeType === 3) { translateText(root); return; }
    if (root.nodeType !== 1) return;
    translateAttributes(root);
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, null);
    while (walker.nextNode()) {
      var n = walker.currentNode;
      if (n.nodeType === 3) translateText(n);
      else translateAttributes(n);
    }
  }

  function startDom() {
    if (!fallback || !isHub()) return;
    var observer = new MutationObserver(function (records) {
      for (var i = 0; i < records.length; i++) {
        var r = records[i];
        if (r.type === 'childList') {
          for (var j = 0; j < r.addedNodes.length; j++) scan(r.addedNodes[j]);
        } else if (r.type === 'characterData') {
          translateText(r.target);
        } else if (r.type === 'attributes') {
          translateAttributes(r.target);
        }
      }
    });
    observer.observe(document.documentElement, {
      subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS,
    });
    domRescan = function () { if (document.body) scan(document.body); };
    domRescan();
  }

  var onReady = function () { watchLang(); fixLang(); startDom(); };
  if (document.readyState === 'loading') {
    document.addEventListener('readystatechange', watchLang);
    document.addEventListener('DOMContentLoaded', onReady, { once: true });
  } else {
    onReady();
  }
}
