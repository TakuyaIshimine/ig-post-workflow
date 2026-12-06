#!/usr/bin/env node
/**
 * Instagram投稿ワークフロー — ローカル中継
 *
 * GitHub Pages の画面から受け取った依頼を、このPCの Claude Code（`claude -p`）に渡して文章を生成します。
 * Claude Code に Pro / Max プランでログインしていれば、生成はサブスクの利用枠の中で行われます。
 *
 * 守っていること
 *  - 127.0.0.1 だけで待ち受ける（同じPCからしか届かない）
 *  - 許可したオリジン（既定：https://takuyaishimine.github.io）以外のブラウザからの依頼は拒否
 *  - Host ヘッダーを確認し、DNSリバインディングを防ぐ
 *  - ANTHROPIC_API_KEY を子プロセスに渡さない（API従量課金にならないように）
 *  - 生成中は1件ずつ。タイムアウトと本文サイズの上限あり
 *
 * 起動：  node server.mjs
 * 設定（任意の環境変数）：
 *   BRIDGE_PORT     待ち受けポート（既定 8787）
 *   BRIDGE_ORIGINS  許可するオリジン。カンマ区切り（既定 https://takuyaishimine.github.io）
 *   BRIDGE_MODEL    使うモデル（既定 sonnet。opus / haiku なども可）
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
const MODEL = /^[\w.\-]+$/.test(process.env.BRIDGE_MODEL || '') ? process.env.BRIDGE_MODEL : 'sonnet';
const TIMEOUT_MS = 240_000;
const MAX_BODY = 400_000;
const IS_WIN = process.platform === 'win32';
const WORKDIR = mkdtempSync(join(tmpdir(), 'ig-bridge-'));   // 空の作業フォルダ（ファイルを読ませない）
const SYSTEM = 'あなたは日本語のInstagram投稿制作を支援するアシスタントです。ツールは使わず、指示された出力ルールを厳守して本文だけを出力してください。前置きや後書きは書きません。';

let busy = false;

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

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (IS_WIN) execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {});
  else child.kill('SIGTERM');
}

function runClaude(prompt, onAbort) {
  return new Promise((resolve) => {
    const env = { ...process.env };
    delete env.ANTHROPIC_API_KEY;      // API従量課金を使わない
    delete env.ANTHROPIC_AUTH_TOKEN;
    const args = ['-p', '--output-format', 'json', '--model', MODEL, '--max-turns', '1'];
    const child = spawn('claude', args, { cwd: WORKDIR, env, shell: IS_WIN, windowsHide: true });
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
    child.stdin.end(`${SYSTEM}\n\n${prompt}`);
  });
}

function interpret(r) {
  if (r.code === 'not_installed') return [500, 'not_installed', 'Claude Code（claude コマンド）が見つかりません。インストールしてからもう一度お試しください。'];
  if (r.code === 'timeout') return [504, 'timeout', '生成に時間がかかりすぎたため中断しました。もう一度お試しください。'];
  if (r.code === 'aborted') return [499, 'aborted', '生成を停止しました。'];
  if (r.code !== 'exit') return [500, 'spawn', 'Claude Code を起動できませんでした。'];

  const line = r.out.trim().split(/\r?\n/).reverse().find((l) => l.startsWith('{'));
  let j = null;
  try { j = line ? JSON.parse(line) : null; } catch { j = null; }
  const text = j && typeof j.result === 'string' ? j.result : '';
  const ok = j && !j.is_error && j.subtype === 'success' && r.exit === 0 && text.trim();
  if (ok) return [200, null, text.trim()];
  const all = `${text}\n${r.err}`;
  if (/usage limit|limit reached|rate.?limit/i.test(all)) {
    return [429, 'limit', 'Claudeの利用上限に達しました。上限がリセットされるまでお待ちください。'];
  }
  if (/not logged in|please run \/login|invalid api key|authentication|unauthorized/i.test(all)) {
    return [401, 'login', 'Claude Code にログインしていません。PCで claude を起動し、/login で Pro プランのアカウントにログインしてください。'];
  }
  if (!j) return [502, 'claude_error', 'Claude Code の応答を読み取れませんでした。PCの中継画面のメッセージをご確認ください。'];
  if (j.is_error || j.subtype !== 'success' || !text.trim()) {
    return [502, 'claude_error', '生成に失敗しました。もう一度お試しください。'];
  }
  return [200, null, text.trim()];
}

const server = http.createServer(async (req, res) => {
  const host = String(req.headers.host || '').toLowerCase();
  if (host !== `127.0.0.1:${PORT}` && host !== `localhost:${PORT}`) return fail(res, 403, 'forbidden', '許可されていない接続です。');
  if (!allowCors(req, res)) return fail(res, 403, 'forbidden', 'このサイトからの依頼は受け付けていません。');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

  const path = (req.url || '').split('?')[0];
  if (req.method === 'GET' && path === '/health') return send(res, 200, { ok: true, data: { model: MODEL, busy } });
  if (req.method !== 'POST' || path !== '/generate') return fail(res, 404, 'not_found', '不明な操作です。');
  if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) return fail(res, 415, 'bad_request', 'リクエストが不正です。');
  if (busy) return fail(res, 409, 'busy', '別の生成を実行中です。終わってからお試しください。');

  let body;
  try { body = JSON.parse(await readBody(req)); }
  catch (e) { return fail(res, e && e.code === 'too_large' ? 413 : 400, e && e.code === 'too_large' ? 'too_large' : 'bad_request', e && e.code === 'too_large' ? '入力が長すぎます。' : 'リクエストが不正です。'); }
  const prompt = toPrompt(body && body.input);
  if (!prompt) return fail(res, 400, 'bad_request', '生成の入力が不正です。');

  busy = true;
  const t0 = Date.now();
  let abortFn = null;
  res.on('close', () => { if (!res.writableEnded && abortFn) abortFn(); });
  try {
    const r = await runClaude(prompt, (fn) => { abortFn = fn; });
    const [status, code, value] = interpret(r);
    console.log(`[${new Date().toLocaleTimeString('ja-JP')}] 生成 ${code ? '失敗(' + code + ')' : '完了'} ${Math.round((Date.now() - t0) / 1000)}秒 入力${prompt.length}文字`);
    if (code === 'claude_error' && r.err) console.error(r.err.slice(0, 500));
    if (code) fail(res, status, code, value);
    else send(res, 200, { ok: true, data: { text: value, truncated: false } });
  } finally {
    busy = false;
  }
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.error(`ポート ${PORT} は使用中です。中継がすでに起動していないか確認してください。`);
  else console.error(e);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log('Instagram投稿ワークフロー 中継を起動しました');
  console.log(`  待ち受け : http://${HOST}:${PORT}`);
  console.log(`  許可サイト: ${ORIGINS.join(', ')}`);
  console.log(`  モデル   : ${MODEL}（Claude Code のログイン中プランで実行）`);
  if (process.env.ANTHROPIC_API_KEY) console.log('  ※ 環境変数 ANTHROPIC_API_KEY は子プロセスに渡さず、サブスクの枠で実行します');
  console.log('このウィンドウを閉じると中継は止まります。');
});
