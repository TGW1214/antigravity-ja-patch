#!/usr/bin/env node
// Antigravity 日本語化パッチ（Windows 向け / 依存パッケージなし）
//
//   node antigravity-ja.js status            状態を表示
//   node antigravity-ja.js apply             日本語化する（元ファイルは自動でバックアップ）
//   node antigravity-ja.js apply --no-dom    カタログの日本語化だけ（画面上の補完置換なし）
//   node antigravity-ja.js restore           公式の英語版に戻す（バイト単位で元通り）
//   オプション: --app "<インストール先フォルダ>"
//
// 仕組み: resources\app.asar 内の dist\preload.js の末尾に処理を追記するだけ。
// 本体・言語サーバー・設定・アカウント情報には触れない。
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const HERE = __dirname;
const PATCH_VERSION = '1.1.0';
const MARKER = '/*__ANTIGRAVITY_JA_PATCH__*/';
const BACKUP_NAME = 'app.asar.ja-original';
const STATE_NAME = 'app.asar.ja-patch.json';

// ---------------------------------------------------------------- 表示まわり
const log = (...a) => console.log(...a);
class UserError extends Error {}
const fail = (msg) => { throw new UserError(msg); };
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

// ---------------------------------------------------------------- 引数
function parseArgs(argv) {
  const out = { cmd: null, app: null, dom: true, yes: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--app') out.app = argv[++i];
    else if (a === '--no-dom') out.dom = false;
    else if (a === '--yes' || a === '-y') out.yes = true;
    else if (!out.cmd) out.cmd = a;
    else fail(`不明な引数です: ${a}`);
  }
  return out;
}

// ---------------------------------------------------------------- インストール先
function findInstall(appArg) {
  const candidates = [];
  if (appArg) candidates.push(path.resolve(appArg));
  if (process.env.LOCALAPPDATA) {
    candidates.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'antigravity'));
    candidates.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'Antigravity'));
  }
  for (const root of candidates) {
    const asar = path.join(root, 'resources', 'app.asar');
    const exe = path.join(root, 'Antigravity.exe');
    if (fs.existsSync(asar) && fs.existsSync(exe)) return { root, asar, exe, res: path.dirname(asar) };
  }
  fail('Antigravity のインストール先が見つかりません。--app "C:\\...\\antigravity" で指定してください。');
}

// ---------------------------------------------------------------- 起動中チェック
// Antigravity.exe は「画面のあるアプリ本体」と、Node として動く補助プロセス
// （例: --import=...sidecar_sdk...）の両方に使われる。止める必要があるのは本体だけ。
function runningPids() {
  if (process.platform !== 'win32') return [];
  let out = '';
  try {
    out = execFileSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      "Get-CimInstance Win32_Process -Filter \"Name='Antigravity.exe'\" | ForEach-Object { [string]$_.ProcessId + \"`t\" + $_.CommandLine }",
    ], { encoding: 'utf8', windowsHide: true });
  } catch {
    // 取得できないときは安全側（イメージ名だけで判定）
    try {
      const t = execFileSync('tasklist', ['/FI', 'IMAGENAME eq Antigravity.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8' });
      return t.split(/\r?\n/).filter((l) => /^"Antigravity\.exe"/i.test(l)).map((l) => l.split('","')[1]);
    } catch { return []; }
  }
  const pids = [];
  for (const line of out.split(/\r?\n/)) {
    const tab = line.indexOf('\t');
    if (tab < 0) continue;
    const pid = line.slice(0, tab).trim();
    const cmd = line.slice(tab + 1);
    const nodeHelper = /--import=|\.(?:m|c)?js["\s]|\.(?:m|c)?js$/i.test(cmd) && !/--type=/.test(cmd);
    if (!nodeHelper) pids.push(pid);
  }
  return pids;
}

// ---------------------------------------------------------------- Electron の ASAR 整合性検証（fuse）
// https://github.com/electron/fuses — V1: sentinel, version, length, 状態文字列
const FUSE_SENTINEL = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX', 'ascii');
const FUSE_ASAR_INTEGRITY = 4;
function asarIntegrityFuse(exePath) {
  const buf = fs.readFileSync(exePath);
  const pos = buf.indexOf(FUSE_SENTINEL);
  if (pos < 0 || buf.indexOf(FUSE_SENTINEL, pos + 1) >= 0) return 'unknown';
  const start = pos + FUSE_SENTINEL.length;
  const version = buf[start];
  const len = buf[start + 1];
  if (version !== 1 || len <= FUSE_ASAR_INTEGRITY) return 'unknown';
  const state = String.fromCharCode(buf[start + 2 + FUSE_ASAR_INTEGRITY]);
  return state === '1' ? 'on' : state === '0' ? 'off' : 'unknown';
}

// ---------------------------------------------------------------- ASAR の読み書き
// 形式: [u32 4][u32 headerSize][u32 pickleSize][u32 jsonLen][json][pad] [ファイル本体...]
function readAsar(buf) {
  if (buf.length < 16) fail('app.asar が壊れています（短すぎます）。');
  const magic = buf.readUInt32LE(0);
  const headerSize = buf.readUInt32LE(4);
  const pickleSize = buf.readUInt32LE(8);
  const jsonLen = buf.readUInt32LE(12);
  const padded = (jsonLen + 3) & ~3;
  if (magic !== 4 || headerSize !== padded + 8 || pickleSize !== padded + 4 || 16 + jsonLen > buf.length) {
    fail('対応していない app.asar の形式です。');
  }
  const header = JSON.parse(buf.subarray(16, 16 + jsonLen).toString('utf8'));
  const base = 8 + headerSize;
  return { header, base, data: buf.subarray(base) };
}

function entry(header, p) {
  let node = header;
  for (const part of p.split('/')) {
    if (!node || typeof node.files !== 'object' || node.files === null) fail(`app.asar 内に ${p} がありません。`);
    node = node.files[part];
  }
  if (!node || typeof node !== 'object') fail(`app.asar 内に ${p} がありません。`);
  return node;
}

function fileBytes(asar, node) {
  if (node.unpacked || node.link || node.files || typeof node.offset !== 'string' || !/^\d+$/.test(node.offset)) {
    fail('app.asar 内のファイル形式に対応していません。');
  }
  const off = Number(node.offset);
  if (!Number.isSafeInteger(node.size) || off + node.size > asar.data.length) fail('app.asar 内のデータが途中で切れています。');
  return asar.data.subarray(off, off + node.size);
}

function identify(asar) {
  const pkg = JSON.parse(fileBytes(asar, entry(asar.header, 'package.json')).toString('utf8'));
  if (pkg.name !== 'antigravity' || pkg.productName !== 'Antigravity' || !/^(\.\/)?dist\/main\.js$/.test(pkg.main || '')) {
    fail('Antigravity デスクトップ版（2.x）の app.asar ではないようです。');
  }
  const preloadNode = entry(asar.header, 'dist/preload.js');
  const preload = fileBytes(asar, preloadNode);
  return { pkg, preloadNode, preload, patched: preload.includes(Buffer.from(MARKER)) };
}

// preload.js の末尾に追記した新しい app.asar を組み立てる（他のファイルのオフセットは不変）
function buildPatchedAsar(origBuf, suffix) {
  const asar = readAsar(origBuf);
  const info = identify(asar);
  if (info.patched) fail('このファイルはすでに日本語化されています。');
  const node = info.preloadNode;
  const replacement = Buffer.concat([info.preload, Buffer.from('\n'), suffix]);
  node.offset = String(asar.data.length);
  node.size = replacement.length;
  if (node.integrity) {
    const integ = node.integrity;
    if (integ.algorithm !== 'SHA256' || integ.hash !== sha256(info.preload) || !(integ.blockSize > 0)) {
      fail('app.asar 内の preload.js の整合性情報を確認できません。');
    }
    integ.hash = sha256(replacement);
    integ.blocks = [];
    for (let i = 0; i < replacement.length; i += integ.blockSize) {
      integ.blocks.push(sha256(replacement.subarray(i, i + integ.blockSize)));
    }
  }
  const json = Buffer.from(JSON.stringify(asar.header), 'utf8');
  const pad = Buffer.alloc((4 - (json.length % 4)) % 4);
  const pickleSize = 4 + json.length + pad.length;
  const prefix = Buffer.alloc(16);
  prefix.writeUInt32LE(4, 0);
  prefix.writeUInt32LE(4 + pickleSize, 4);
  prefix.writeUInt32LE(pickleSize, 8);
  prefix.writeUInt32LE(json.length, 12);
  return Buffer.concat([prefix, json, pad, asar.data, replacement]);
}

// ---------------------------------------------------------------- preload に追記するコード
function readJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(HERE, rel), 'utf8'));
}

function buildPreloadSuffix(withDom) {
  const bootstrap = fs.readFileSync(path.join(HERE, 'runtime', 'bootstrap.js'), 'utf8');
  if (!/function antigravityJaBootstrap\(payload\)/.test(bootstrap)) fail('runtime\\bootstrap.js が壊れています。');
  const payload = {
    version: PATCH_VERSION,
    supplement: readJson('dict/supplement.ja.json'),
    fallback: withDom ? readJson('dict/fallback.ja.json') : null,
    options: {},
  };
  const code = `;(function () {
${MARKER}
// Antigravity 日本語化パッチ v${PATCH_VERSION}（追記部分）。公式版に戻すには restore を実行してください。
'use strict';
try {
  var electron = require('electron');
${bootstrap.replace(/^/gm, '  ')}
  var payload = ${JSON.stringify(payload)};
  var cb = electron.contextBridge;
  var done = false;
  if (cb && typeof cb.executeInMainWorld === 'function') {
    try { cb.executeInMainWorld({ func: antigravityJaBootstrap, args: [payload] }); done = true; } catch (e1) {}
  }
  if (!done && typeof process !== 'undefined' && process.contextIsolated === false) {
    antigravityJaBootstrap(payload); done = true;
  }
  if (!done && electron.webFrame && typeof electron.webFrame.executeJavaScript === 'function') {
    electron.webFrame.executeJavaScript('(' + antigravityJaBootstrap.toString() + ')(' + JSON.stringify(payload) + ');');
  }
} catch (e) {
  try { console.warn('[antigravity-ja] skipped:', e && e.message); } catch (_) {}
}
})();
`;
  return Buffer.from(code, 'utf8');
}

// ---------------------------------------------------------------- 状態ファイル
function loadState(inst) {
  const p = path.join(inst.res, STATE_NAME);
  if (!fs.existsSync(p)) return null;
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; }
}
function saveState(inst, state) {
  fs.writeFileSync(path.join(inst.res, STATE_NAME), JSON.stringify(state, null, 2));
}

function atomicWrite(target, buf) {
  const tmp = `${target}.ja-tmp-${process.pid}`;
  fs.writeFileSync(tmp, buf);
  try {
    fs.renameSync(tmp, target);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch {}
    if (e.code === 'EBUSY' || e.code === 'EPERM' || e.code === 'EACCES') {
      fail('app.asar を書き換えられません。Antigravity を完全に終了してから（タスクトレイも確認）もう一度実行してください。');
    }
    throw e;
  }
  if (sha256(fs.readFileSync(target)) !== sha256(buf)) fail('書き込み後の検証に失敗しました。restore で元に戻してください。');
}

function ensureClosed(inst) {
  const pids = runningPids();
  if (pids.length) {
    fail(`Antigravity が起動中です（${pids.length} プロセス）。エージェントの作業を保存してから Antigravity を終了し（タスクトレイのアイコンも「終了」）、もう一度実行してください。`);
  }
}

// ---------------------------------------------------------------- コマンド
function status(inst) {
  const buf = fs.readFileSync(inst.asar);
  const asar = readAsar(buf);
  const info = identify(asar);
  const state = loadState(inst);
  const backup = path.join(inst.res, BACKUP_NAME);
  log(`インストール先 : ${inst.root}`);
  log(`アプリ版       : ${info.pkg.version}`);
  log(`状態           : ${info.patched ? '日本語化済み' : '公式（英語）'}`);
  log(`ASAR 整合性検証: ${asarIntegrityFuse(inst.exe)}（off なら適用可）`);
  log(`バックアップ   : ${fs.existsSync(backup) ? backup : 'なし'}`);
  if (state) log(`適用記録       : v${state.patchVersion} / アプリ ${state.appVersion} / ${state.appliedAt}${state.dom ? '' : '（--no-dom）'}`);
  if (!info.patched && state && fs.existsSync(backup)) {
    log('メモ: アプリが更新されて日本語化が外れています。apply をもう一度実行してください。');
  }
}

function apply(inst, opts) {
  ensureClosed(inst);
  const fuse = asarIntegrityFuse(inst.exe);
  if (fuse === 'on') fail('この版の Antigravity は ASAR 整合性検証が有効なため、日本語化できません。');
  if (fuse === 'unknown') fail('ASAR 整合性検証の設定を確認できないため中止しました（安全のため）。');

  const backup = path.join(inst.res, BACKUP_NAME);
  const current = fs.readFileSync(inst.asar);
  const curInfo = identify(readAsar(current));
  let original;
  if (curInfo.patched) {
    // 再適用: バックアップから作り直す
    const state = loadState(inst);
    if (!fs.existsSync(backup) || !state) fail('日本語化済みですが、元ファイルのバックアップが見つかりません。');
    original = fs.readFileSync(backup);
    if (sha256(original) !== state.originalSha256) fail('バックアップが記録と一致しません。中止しました。');
  } else {
    // 公式版（新規 or アップデート後）: 現在のファイルを元ファイルとして保存
    original = current;
    const tmp = `${backup}.tmp`;
    fs.writeFileSync(tmp, original);
    fs.renameSync(tmp, backup);
    if (sha256(fs.readFileSync(backup)) !== sha256(original)) fail('バックアップの検証に失敗しました。中止しました。');
  }
  const origInfo = identify(readAsar(original));
  const patched = buildPatchedAsar(original, buildPreloadSuffix(opts.dom));
  // 組み立て結果を検証してから書き込む
  const check = identify(readAsar(patched));
  if (!check.patched) fail('パッチの組み立てに失敗しました。');
  atomicWrite(inst.asar, patched);
  saveState(inst, {
    patchVersion: PATCH_VERSION,
    appVersion: origInfo.pkg.version,
    appliedAt: new Date().toISOString(),
    dom: opts.dom,
    originalSha256: sha256(original),
    patchedSha256: sha256(patched),
  });
  log(`日本語化しました（Antigravity ${origInfo.pkg.version}）。Antigravity を起動してください。`);
  log(`元ファイル: ${backup}`);
}

function restore(inst) {
  ensureClosed(inst);
  const backup = path.join(inst.res, BACKUP_NAME);
  const current = fs.readFileSync(inst.asar);
  const curInfo = identify(readAsar(current));
  const state = loadState(inst);
  if (!curInfo.patched) {
    log('すでに公式（英語）の状態です。');
    if (fs.existsSync(backup)) log(`不要になったバックアップ: ${backup}（残しておいても問題ありません）`);
    return;
  }
  if (!fs.existsSync(backup) || !state) fail('元ファイルのバックアップが見つかりません。公式サイトから再インストールしてください。');
  const original = fs.readFileSync(backup);
  if (sha256(original) !== state.originalSha256) fail('バックアップが記録と一致しません。中止しました。');
  atomicWrite(inst.asar, original);
  fs.unlinkSync(path.join(inst.res, STATE_NAME));
  log('公式の英語版に戻しました（バイト単位で元通り）。');
  log(`バックアップ ${backup} は残してあります。不要なら削除してかまいません。`);
}

function run(cmd, opts) {
  const inst = findInstall(opts.app);
  switch (cmd) {
    case 'status': return status(inst);
    case 'apply': return apply(inst, opts);
    case 'restore': return restore(inst);
    default:
      log('使い方: node antigravity-ja.js <status|apply|restore|menu> [--no-dom] [--app <フォルダ>]');
      return status(inst);
  }
}

function report(e) {
  if (e instanceof UserError) {
    console.error(`中止: ${e.message}`);
    process.exitCode = 1;
  } else {
    console.error(e);
    process.exitCode = 2;
  }
}

async function menu(opts) {
  const readline = require('readline');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const ask = (q) => new Promise((r) => rl.question(q, r));
  try {
    log('==== Antigravity 日本語化パッチ v' + PATCH_VERSION + ' ====');
    try { run('status', opts); } catch (e) { report(e); }
    log('');
    log('  1  日本語化する（おすすめ）');
    log('  2  日本語化する（公式カタログのみ／画面上の補完置換なし）');
    log('  3  公式の英語版に戻す');
    log('  4  状態を表示');
    log('  0  終了');
    const c = (await ask('番号を入力してください > ')).trim();
    log('');
    try {
      if (c === '1') run('apply', { ...opts, dom: true });
      else if (c === '2') run('apply', { ...opts, dom: false });
      else if (c === '3') run('restore', opts);
      else if (c === '4') run('status', opts);
    } catch (e) { report(e); }
  } finally {
    rl.close();
  }
}

if (require.main === module) {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    report(e);
    opts = null;
  }
  if (opts && opts.cmd === 'menu') {
    menu(opts).catch(report);
  } else if (opts) {
    try { run(opts.cmd, opts); } catch (e) { report(e); }
  }
}

module.exports = { readAsar, identify, buildPatchedAsar, buildPreloadSuffix, asarIntegrityFuse, MARKER };
