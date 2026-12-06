#!/usr/bin/env node
/**
 * Instagram投稿ワークフロー — ローカル中継
 *
 * GitHub Pages の画面から受け取った依頼を、このPCのCLIに渡して文章を生成します。
 *  - Claude：Claude Code（`claude -p`）。Pro / Max プランでログインしていればサブスクの利用枠で動きます。
 *  - Gemini：Antigravity CLI（`agy -p`）。Google AI Pro / Ultra のアカウントでログインしていればサブスクの利用枠で動きます。
 *
 * 守っていること
 *  - 127.0.0.1 だけで待ち受ける（同じPCからしか届かない）
 *  - 許可したオリジン（既定：https://takuyaishimine.github.io）以外のブラウザからの依頼は拒否
 *  - Host ヘッダーを確認し、DNSリバインディングを防ぐ
 *  - API キーの環境変数を子プロセスに渡さない（API従量課金にならないように）
 *  - 空の一時フォルダで実行し、Gemini はサンドボックスを有効にする
 *  - 生成中は1件ずつ。タイムアウトと本文サイズの上限あり
 *
 * 起動：  node server.mjs
 * 設定（任意の環境変数）：
 *   BRIDGE_PORT     待ち受けポート（既定 8787）
 *   BRIDGE_ORIGINS  許可するオリジン。カンマ区切り（既定 https://takuyaishimine.github.io）
 *   BRIDGE_MODEL    Claude のモデル（既定 sonnet。opus / haiku なども可）
 *   GEMINI_MODEL    Gemini のモデル（agy models で表示される名前。未指定なら agy の既定）
 */
import http from 'node:http';
import { spawn, execFile } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = Number(process.env.BRIDGE_PORT || 8787);
const HOST = '127.0.0.1';
const ORIGINS = (process.env.BRIDGE_ORIGINS || 'https://takuyaishimine.github.io')
  .split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);
const CLAUDE_MODEL = /^[\w.\-]+$/.test(process.env.BRIDGE_MODEL || '') ? process.env.BRIDGE_MODEL : 'sonnet';
const GEMINI_MODEL = /^[\w .()\-]+$/.test(process.env.GEMINI_MODEL || '') ? process.env.GEMINI_MODEL : '';
const TIMEOUT_MS = 240_000;
const MAX_BODY = 400_000;
const MAX_ARG_CHARS = 28_000;        // Windows のコマンドライン長の上限（約32,000文字）より小さく
const IS_WIN = process.platform === 'win32';
const WORKDIR = mkdtempSync(join(tmpdir(), 'ig-bridge-'));   // 空の作業フォルダ（ファイルを読ませない）
const SYSTEM = 'あなたは日本語のInstagram投稿制作を支援するアシスタントです。ファイルの読み書きやコマンドなどのツールは使わず、指示された出力ルールを厳守して本文だけを出力してください。前置きや後書きは書きません。';
const ENGINES = { claude: false, gemini: false };

let busy = false;

/* ===================== HTTP の共通処理 ===================== */

function send(res, status, body) {
  if (res.writableEnded) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}
const fail = (res, status, code, message) => send(res, status, { ok: false, error: { code, message } });

function allowCors(req, res) {
  const origin = req.headers.origin;
  if (!origin || !ORIGINS.includes(origin)) return false;
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Max-Age', '600');
  if (req.headers['access-control-request-private-network']) res.setHeader('Access-Control-Allow-Private-Network', 'true');
  return true;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error('too_large'), { code: 'too_large' })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** 画面から来た入力（文字列 or 会話の配列）を1つのプロンプトにまとめる */
function toPrompt(input) {
  if (typeof input === 'string' && input.trim()) return input;
  if (!Array.isArray(input) || input.length < 1 || input.length > 7) return null;
  for (const m of input) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string' || !m.content) return null;
  }
  if (input[0].role !== 'user' || input[input.length - 1].role !== 'user') return null;
  let p = input[0].content;
  for (const m of input.slice(1)) {
    p += m.role === 'assistant'
      ? `\n\n---\n## あなたの前回の出力\n${m.content}`
      : `\n\n---\n## 依頼者からの指示\n${m.content}`;
  }
  return p;
}

/* ===================== 子プロセス ===================== */

function cleanEnv() {
  const env = { ...process.env };
  for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'GEMINI_API_KEY', 'GOOGLE_API_KEY']) delete env[k];
  return env;
}

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (IS_WIN) execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {});
  else child.kill('SIGTERM');
}

/** コマンドを実行して stdout / stderr を集める */
function run(cmd, args, { shell = false, stdin = '' } = {}, onAbort) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(cmd, args, { cwd: WORKDIR, env: cleanEnv(), shell, windowsHide: true });
    } catch (e) {
      resolve({ code: 'spawn', detail: String(e) });
      return;
    }
    let out = '';
    let err = '';
    let settled = false;
    const done = (r) => { if (!settled) { settled = true; clearTimeout(timer); resolve(r); } };
    const timer = setTimeout(() => { killTree(child); done({ code: 'timeout' }); }, TIMEOUT_MS);
    onAbort(() => { killTree(child); done({ code: 'aborted' }); });
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => done({ code: e.code === 'ENOENT' ? 'not_installed' : 'spawn', detail: String(e) }));
    child.on('close', (exit) => done({ code: 'exit', exit, out, err }));
    child.stdin.on('error', () => {});
    child.stdin.end(stdin);
  });
}

const lastJson = (s) => {
  const line = String(s || '').trim().split(/\r?\n/).reverse().find((l) => l.trim().startsWith('{'));
  try { return line ? JSON.parse(line) : null; } catch { return null; }
};

function commonFailure(r, name) {
  if (r.code === 'not_installed') return [500, 'not_installed', `${name} のコマンドが見つかりません。インストールしてから中継を起動し直してください。`];
  if (r.code === 'timeout') return [504, 'timeout', '生成に時間がかかりすぎたため中断しました。もう一度お試しください。'];
  if (r.code === 'aborted') return [499, 'aborted', '生成を停止しました。'];
  if (r.code !== 'exit') return [500, 'spawn', `${name} を起動できませんでした。`];
  return null;
}

/* --- Claude Code --- */
async function genClaude(prompt, onAbort) {
  const args = ['-p', '--output-format', 'json', '--model', CLAUDE_MODEL, '--max-turns', '1'];
  // npm 版の claude は .cmd のため、Windows ではシェル経由で起動（引数は固定値のみ。本文は標準入力で渡す）
  const r = await run('claude', args, { shell: IS_WIN, stdin: `${SYSTEM}\n\n${prompt}` }, onAbort);
  const f = commonFailure(r, 'Claude Code（claude）');
  if (f) return f;
  const j = lastJson(r.out);
  const text = j && typeof j.result === 'string' ? j.result : '';
  if (j && !j.is_error && j.subtype === 'success' && r.exit === 0 && text.trim()) return [200, null, text.trim()];
  const all = `${text}\n${r.err}`;
  if (/usage limit|limit reached|rate.?limit/i.test(all)) return [429, 'limit', 'Claudeの利用上限に達しました。上限がリセットされるまでお待ちください。'];
  if (/not logged in|please run \/login|invalid api key|authentication|unauthorized/i.test(all)) {
    return [401, 'login', 'Claude Code にログインしていません。PCで claude を起動し、/login で Pro プランのアカウントにログインしてください。'];
  }
  if (r.err) console.error(r.err.slice(0, 500));
  return [502, 'claude_error', 'Claudeでの生成に失敗しました。もう一度お試しください。'];
}

/* --- Antigravity CLI（Gemini） --- */
async function genGemini(prompt, onAbort) {
  const full = `${SYSTEM}\n\n${prompt}`;
  if (full.length > MAX_ARG_CHARS) return [413, 'too_large', 'Geminiに渡すには入力が長すぎます。前のフェーズの内容を短くしてください。'];
  // 本文は引数で渡す（シェルを通さないので、記号や改行がそのまま届く）
  const args = ['-p', full, '--output-format', 'json', '--sandbox', '--print-timeout', `${Math.floor(TIMEOUT_MS / 1000) - 10}s`];
  if (GEMINI_MODEL) args.push('--model', GEMINI_MODEL);
  const r = await run('agy', args, { shell: false }, onAbort);
  const f = commonFailure(r, 'Antigravity CLI（agy）');
  if (f) return f;
  const j = lastJson(r.out);
  const text = j && typeof j.response === 'string' ? j.response : '';
  if (j && j.status === 'SUCCESS' && text.trim()) return [200, null, text.trim()];
  const all = `${j && j.error ? JSON.stringify(j.error) : ''}\n${r.err}`;
  if (/RESOURCE_EXHAUSTED|quota|rate.?limit|429|limit reached/i.test(all)) return [429, 'limit', 'Geminiの利用上限に達しました。上限がリセットされるまでお待ちください。'];
  if (/authentication required|not signed in|sign in|login|unauthenticated/i.test(all)) {
    return [401, 'login', 'Antigravity CLI にログインしていません。PCで agy を起動し、Google AI Pro のアカウントでログインしてください。'];
  }
  if (!r.out.trim() && r.exit === 0) {
    return [502, 'gemini_empty', 'Geminiから応答が返りませんでした。PCで「agy update」を実行して最新版にしてから、もう一度お試しください。'];
  }
  if (r.err) console.error(r.err.slice(0, 500));
  return [502, 'gemini_error', 'Geminiでの生成に失敗しました。もう一度お試しください。'];
}

const GENERATORS = { claude: genClaude, gemini: genGemini };

/** インストールされているCLIを確認する */
function detect(cmd) {
  return new Promise((resolve) => {
    execFile(IS_WIN ? 'where' : 'which', [cmd], { windowsHide: true }, (e) => resolve(!e));
  });
}

/* ===================== サーバー ===================== */

const server = http.createServer(async (req, res) => {
  const host = String(req.headers.host || '').toLowerCase();
  if (host !== `127.0.0.1:${PORT}` && host !== `localhost:${PORT}`) return fail(res, 403, 'forbidden', '許可されていない接続です。');
  if (!allowCors(req, res)) return fail(res, 403, 'forbidden', 'このサイトからの依頼は受け付けていません。');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

  const path = (req.url || '').split('?')[0];
  if (req.method === 'GET' && path === '/health') {
    return send(res, 200, { ok: true, data: { engines: ENGINES, models: { claude: CLAUDE_MODEL, gemini: GEMINI_MODEL || 'agyの既定' }, busy } });
  }
  if (req.method !== 'POST' || path !== '/generate') return fail(res, 404, 'not_found', '不明な操作です。');
  if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) return fail(res, 415, 'bad_request', 'リクエストが不正です。');
  if (busy) return fail(res, 409, 'busy', '別の生成を実行中です。終わってからお試しください。');

  let body;
  try { body = JSON.parse(await readBody(req)); }
  catch (e) {
    const big = e && e.code === 'too_large';
    return fail(res, big ? 413 : 400, big ? 'too_large' : 'bad_request', big ? '入力が長すぎます。' : 'リクエストが不正です。');
  }
  const engine = body && typeof body.engine === 'string' ? body.engine : 'claude';
  if (!Object.prototype.hasOwnProperty.call(GENERATORS, engine)) return fail(res, 400, 'bad_request', '生成エンジンの指定が不正です。');
  const prompt = toPrompt(body && body.input);
  if (!prompt) return fail(res, 400, 'bad_request', '生成の入力が不正です。');

  busy = true;
  const t0 = Date.now();
  let abortFn = null;
  res.on('close', () => { if (!res.writableEnded && abortFn) abortFn(); });
  try {
    const [status, code, value] = await GENERATORS[engine](prompt, (fn) => { abortFn = fn; });
    console.log(`[${new Date().toLocaleTimeString('ja-JP')}] ${engine} 生成 ${code ? '失敗(' + code + ')' : '完了'} ${Math.round((Date.now() - t0) / 1000)}秒 入力${prompt.length}文字`);
    if (code) fail(res, status, code, value);
    else send(res, 200, { ok: true, data: { text: value, engine } });
  } finally {
    busy = false;
  }
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.error(`ポート ${PORT} は使用中です。中継がすでに起動していないか確認してください。`);
  else console.error(e);
  process.exit(1);
});

const [hasClaude, hasAgy] = await Promise.all([detect('claude'), detect('agy')]);
ENGINES.claude = hasClaude;
ENGINES.gemini = hasAgy;

server.listen(PORT, HOST, () => {
  console.log('Instagram投稿ワークフロー 中継を起動しました');
  console.log(`  待ち受け  : http://${HOST}:${PORT}`);
  console.log(`  許可サイト: ${ORIGINS.join(', ')}`);
  console.log(`  Claude    : ${hasClaude ? `利用可（モデル ${CLAUDE_MODEL}）` : '未インストール（claude コマンドが見つかりません）'}`);
  console.log(`  Gemini    : ${hasAgy ? `利用可（モデル ${GEMINI_MODEL || 'agyの既定'}）` : '未インストール（agy コマンドが見つかりません）'}`);
  console.log('  ※ APIキーの環境変数は子プロセスに渡さず、各サブスクの利用枠で実行します');
  console.log('このウィンドウを閉じると中継は止まります。');
});
