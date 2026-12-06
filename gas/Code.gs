/**
 * Instagram投稿ワークフロー — バックエンド（Google Apps Script）
 *
 * 役割
 *  - Claude API（Anthropic Messages API）の呼び出し
 *  - 投稿データ・既定プロンプトの保存（このスクリプトが紐付いたスプレッドシート）
 *
 * 認証
 *  - GitHub Pages から Google ログインの ID トークンを本文に入れて送る
 *  - Google の tokeninfo で署名・aud・iss・exp・email_verified を検証し、
 *    スクリプトプロパティ ALLOWED_EMAILS の許可リストと照合する
 *
 * スクリプトプロパティ（プロジェクトの設定 → スクリプト プロパティ）
 *  - ANTHROPIC_API_KEY : Claude API キー（必須）
 *  - GOOGLE_CLIENT_ID  : Google ログイン用 OAuth クライアントID（必須）
 *  - ALLOWED_EMAILS    : 利用を許可するメールアドレス。カンマ区切り（必須）
 *  - MODEL             : 使うモデル（任意。既定 claude-sonnet-5-5）
 *
 * 注意：スクリプトプロパティはこのスプレッドシート／スクリプトの編集者全員が読めます。
 *       スプレッドシートは他の人と共有しないでください。
 */

const SHEET_POSTS = 'posts';
const SHEET_SETTINGS = 'settings';
const SHEET_LOG = 'log';
const POST_HEADER = ['id', 'owner', 'title', 'format', 'approved', 'updatedAt', 'createdAt', 'json…'];
const META_COLS = 7;
const CHUNK = 40000;              // 1セル50,000文字の上限より小さく分割
const CHUNK_MARK = '~';           // 分割セルの先頭に付ける印（数式として解釈させない）
const MAX_BODY = 600000;
const MAX_POST_CHARS = 400000;
const MAX_PROMPT_CHARS = 120000;
const PHASE_KEYS = ['plan', 'structure', 'caption', 'hashtags', 'visual'];
const RATE = {
  generate: { limit: 40, windowSec: 600 },
  other: { limit: 400, windowSec: 600 },
  auth: { limit: 300, windowSec: 600 }   // 未キャッシュのトークン検証（全体）
};

/** 許可した処理だけの対応表（動的な関数呼び出しはしない） */
const HANDLERS = {
  ping: ping_,
  generate: generate_,
  list: list_,
  get: get_,
  save: save_,
  remove: remove_,
  getSettings: getSettings_,
  saveSettings: saveSettings_
};

function doGet() {
  // 更新処理は行わない。疎通確認用の固定応答のみ。
  return json_({ ok: true, data: { service: 'ig-post-workflow' } });
}

function doPost(e) {
  let email = '';
  let action = '';
  try {
    const req = parseBody_(e);
    action = typeof req.action === 'string' ? req.action : '';
    if (!Object.prototype.hasOwnProperty.call(HANDLERS, action)) fail_('bad_request', '不明な操作です。');
    email = verifyIdToken_(req.idToken);               // データに触れる前に必ず本人確認
    rateLimit_(email, action === 'generate' ? 'generate' : 'other');
    const data = HANDLERS[action](req, email);
    if (action !== 'list' && action !== 'get' && action !== 'ping') {
      log_(email, action, (req.id || (req.post && req.post.id) || '').toString().slice(0, 60));
    }
    return json_({ ok: true, data: data });
  } catch (ex) {
    if (ex && ex.appCode) return json_({ ok: false, error: { code: ex.appCode, message: ex.appMessage } });
    console.error('[' + action + '] ' + (ex && ex.stack ? ex.stack : ex));   // 詳細はログにのみ残す
    return json_({ ok: false, error: { code: 'internal', message: 'サーバーでエラーが発生しました。時間をおいて再度お試しください。' } });
  }
}

/* ===================== 共通 ===================== */

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function fail_(code, message) {
  const err = new Error(message);
  err.appCode = code;
  err.appMessage = message;
  throw err;
}

function parseBody_(e) {
  const raw = e && e.postData && typeof e.postData.contents === 'string' ? e.postData.contents : '';
  if (!raw || raw.length > MAX_BODY) fail_('bad_request', 'リクエストが不正です。');
  let req;
  try { req = JSON.parse(raw); } catch (x) { fail_('bad_request', 'リクエストが不正です。'); }
  if (!req || typeof req !== 'object' || Array.isArray(req)) fail_('bad_request', 'リクエストが不正です。');
  return req;
}

function prop_(key) {
  return (PropertiesService.getScriptProperties().getProperty(key) || '').trim();
}

function sha256Hex_(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

/** シートに書く文字列の数式インジェクション対策 */
function safeText_(v) {
  const s = String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  return /^[=+\-@\t\r\n]/.test(s) ? "'" + s : s;
}

function validId_(id) {
  if (typeof id !== 'string' || !/^p-[a-z0-9]{4,40}$/.test(id)) fail_('bad_request', '投稿IDが不正です。');
  return id;
}

/* ===================== 認証 ===================== */

function verifyIdToken_(token) {
  if (typeof token !== 'string' || token.length > 4096 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) {
    fail_('auth', 'ログインしてください。');
  }
  const cache = CacheService.getScriptCache();
  const key = 'tok:' + sha256Hex_(token);
  const hit = cache.get(key);
  if (hit) return hit;

  rateLimit_('*', 'auth');   // 不正なトークンで tokeninfo を連打されないように
  const clientId = prop_('GOOGLE_CLIENT_ID');
  if (!clientId) fail_('config', 'サーバーの設定（GOOGLE_CLIENT_ID）が未完了です。');

  // Google の tokeninfo で署名と有効期限を検証
  const res = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token), { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) fail_('auth', 'ログインの有効期限が切れました。もう一度ログインしてください。');
  let p;
  try { p = JSON.parse(res.getContentText()); } catch (x) { fail_('auth', 'ログインを確認できませんでした。'); }

  const nowSec = Math.floor(Date.now() / 1000);
  const exp = Number(p.exp);
  const okIss = p.iss === 'accounts.google.com' || p.iss === 'https://accounts.google.com';
  const okVerified = p.email_verified === true || p.email_verified === 'true';
  if (p.aud !== clientId || !okIss || !(exp > nowSec) || !okVerified || !p.email) {
    fail_('auth', 'ログインを確認できませんでした。もう一度ログインしてください。');
  }
  const email = String(p.email).toLowerCase();
  const allowed = prop_('ALLOWED_EMAILS').toLowerCase().split(/[\s,]+/).filter(String);
  if (allowed.indexOf(email) < 0) fail_('auth', 'このアカウントは利用を許可されていません。');

  const ttl = Math.min(21600, Math.max(1, exp - nowSec - 30));
  cache.put(key, email, ttl);
  return email;
}

function rateLimit_(email, kind) {
  const r = RATE[kind];
  const bucket = Math.floor(Date.now() / (r.windowSec * 1000));
  const key = 'rl:' + kind + ':' + sha256Hex_(email).slice(0, 32) + ':' + bucket;
  const cache = CacheService.getScriptCache();
  const n = Number(cache.get(key) || 0) + 1;
  cache.put(key, String(n), r.windowSec);
  if (n > r.limit) fail_('rate_limited', '短時間に操作が集中しています。しばらく待ってから再度お試しください。');
}

/* ===================== Claude ===================== */

function ping_(req, email) {
  return { email: email, model: prop_('MODEL') || 'claude-sonnet-5-5' };
}

function generate_(req) {
  let messages = req.input;
  if (typeof messages === 'string') messages = [{ role: 'user', content: messages }];
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > 7) fail_('bad_request', '生成の入力が不正です。');
  let total = 0;
  messages = messages.map(function (m, i) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string' || !m.content) {
      fail_('bad_request', '生成の入力が不正です。');
    }
    total += m.content.length;
    return { role: m.role, content: m.content };
  });
  if (messages[messages.length - 1].role !== 'user') fail_('bad_request', '生成の入力が不正です。');
  if (total > MAX_PROMPT_CHARS) fail_('too_large', '入力が長すぎます。前のフェーズの内容を短くしてください。');

  const apiKey = prop_('ANTHROPIC_API_KEY');
  if (!apiKey) fail_('config', 'サーバーの設定（ANTHROPIC_API_KEY）が未完了です。');
  const maxTokens = Math.max(256, Math.min(4000, Number(req.maxTokens) || 3000));

  const res = UrlFetchApp.fetch('https://api.anthropic.com/v1/messages', {
    method: 'post',
    contentType: 'application/json',
    headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    payload: JSON.stringify({
      model: prop_('MODEL') || 'claude-sonnet-5-5',
      max_tokens: maxTokens,
      system: 'あなたは日本語のInstagram投稿制作を支援するアシスタントです。指示された出力ルールを厳守し、前置きや後書きは書きません。',
      messages: messages
    }),
    muteHttpExceptions: true
  });
  const code = res.getResponseCode();
  if (code === 200) {
    const body = JSON.parse(res.getContentText());
    const text = (body.content || []).filter(function (c) { return c.type === 'text'; }).map(function (c) { return c.text; }).join('');
    return { text: text, truncated: body.stop_reason === 'max_tokens' };
  }
  console.error('Claude API ' + code + ': ' + res.getContentText().slice(0, 500));
  if (code === 429) fail_('rate_limited', 'Claude APIの利用上限に達しました。しばらく待ってから再度お試しください。');
  if (code === 529 || code >= 500) fail_('overloaded', 'Claudeが混み合っています。少し待ってから再度お試しください。');
  if (code === 401 || code === 403) fail_('config', 'Claude APIキーを確認してください。');
  fail_('upstream', 'Claude APIの呼び出しに失敗しました（' + code + '）。');
}

/* ===================== スプレッドシート ===================== */

function book_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) fail_('config', 'スプレッドシートに紐付いていません。');
  return ss;
}

function sheet_(name, header) {
  const ss = book_();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, header.length).setValues([header]);
    sh.setFrozenRows(1);
  }
  return sh;
}

function postsSheet_() { return sheet_(SHEET_POSTS, POST_HEADER); }
function settingsSheet_() { return sheet_(SHEET_SETTINGS, ['owner', 'json…']); }

function findRow_(sh, value) {
  if (sh.getLastRow() < 2) return 0;
  const hit = sh.getRange(2, 1, sh.getLastRow() - 1, 1).createTextFinder(value).matchEntireCell(true).findNext();
  return hit ? hit.getRow() : 0;
}

function toChunks_(s) {
  const out = [];
  for (let i = 0; i < s.length; i += CHUNK) out.push(CHUNK_MARK + s.slice(i, i + CHUNK));
  return out.length ? out : [CHUNK_MARK];
}

function fromChunks_(cells) {
  return cells.filter(function (c) { return typeof c === 'string' && c.charAt(0) === CHUNK_MARK; })
    .map(function (c) { return c.slice(1); }).join('');
}

function writeRow_(sh, row, values) {
  sh.getRange(row, 1, 1, values.length).setValues([values]);
  const last = sh.getLastColumn();
  if (last > values.length) sh.getRange(row, values.length + 1, 1, last - values.length).clearContent();
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) fail_('busy', '保存が混み合っています。もう一度お試しください。');
  try { return fn(); } finally { lock.releaseLock(); }
}

function list_(req, email) {
  const sh = postsSheet_();
  if (sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, META_COLS).getValues()
    .filter(function (r) { return r[1] === email; })
    .map(function (r) {
      return { id: r[0], title: String(r[2]).replace(/^'/, ''), format: String(r[3]), approved: Number(r[4]) || 0, updatedAt: Number(r[5]) || 0 };
    })
    .sort(function (a, b) { return b.updatedAt - a.updatedAt; });
}

function get_(req, email) {
  const id = validId_(req.id);
  const sh = postsSheet_();
  const row = findRow_(sh, id);
  if (!row) fail_('not_found', '投稿が見つかりません。');
  const vals = sh.getRange(row, 1, 1, sh.getLastColumn()).getValues()[0];
  if (vals[1] !== email) fail_('not_found', '投稿が見つかりません。');   // 本人の投稿だけ返す
  return JSON.parse(fromChunks_(vals.slice(META_COLS)));
}

function save_(req, email) {
  const post = req.post;
  if (!post || typeof post !== 'object' || Array.isArray(post)) fail_('bad_request', '保存する内容が不正です。');
  const id = validId_(post.id);
  delete post.owner;
  const json = JSON.stringify(post);
  if (json.length > MAX_POST_CHARS) fail_('too_large', '投稿のデータが大きすぎます。履歴の多いフェーズを整理してください。');

  const input = post.input && typeof post.input === 'object' ? post.input : {};
  const phases = post.phases && typeof post.phases === 'object' ? post.phases : {};
  const approved = PHASE_KEYS.filter(function (k) { return phases[k] && phases[k].status === 'approved'; }).length;
  const now = Date.now();
  const createdAt = Number(post.createdAt) > 0 ? Number(post.createdAt) : now;

  return withLock_(function () {
    const sh = postsSheet_();
    let row = findRow_(sh, id);
    if (row) {
      if (sh.getRange(row, 2).getValue() !== email) fail_('not_found', '投稿が見つかりません。');   // 他人の投稿は上書きしない
    } else {
      row = sh.getLastRow() + 1;
    }
    writeRow_(sh, row, [
      id, email,
      safeText_(String(input.theme || '無題の投稿').slice(0, 200)),
      safeText_(String(input.format || '').slice(0, 20)),
      approved, now, createdAt
    ].concat(toChunks_(json)));
    return { updatedAt: now };
  });
}

function remove_(req, email) {
  const id = validId_(req.id);
  return withLock_(function () {
    const sh = postsSheet_();
    const row = findRow_(sh, id);
    if (!row || sh.getRange(row, 2).getValue() !== email) fail_('not_found', '投稿が見つかりません。');
    sh.deleteRow(row);
    return { id: id };
  });
}

function getSettings_(req, email) {
  const sh = settingsSheet_();
  const row = findRow_(sh, email);
  if (!row) return { prompts: {} };
  const vals = sh.getRange(row, 1, 1, sh.getLastColumn()).getValues()[0];
  try { return JSON.parse(fromChunks_(vals.slice(1))); } catch (x) { return { prompts: {} }; }
}

function saveSettings_(req, email) {
  const src = req.settings && req.settings.prompts && typeof req.settings.prompts === 'object' ? req.settings.prompts : {};
  const prompts = {};
  PHASE_KEYS.forEach(function (k) {
    if (typeof src[k] === 'string' && src[k].trim()) prompts[k] = src[k].slice(0, 8000);
  });
  const json = JSON.stringify({ prompts: prompts });
  return withLock_(function () {
    const sh = settingsSheet_();
    const row = findRow_(sh, email) || sh.getLastRow() + 1;
    writeRow_(sh, row, [email].concat(toChunks_(json)));
    return { prompts: prompts };
  });
}

function log_(email, action, detail) {
  try {
    const sh = sheet_(SHEET_LOG, ['at', 'email', 'action', 'detail']);
    sh.appendRow([new Date(), email, action, safeText_(detail)]);
    if (sh.getLastRow() > 5000) sh.deleteRows(2, 1000);
  } catch (x) {
    console.error('log failed: ' + x);
  }
}

/* ===================== 初期設定（エディタから手動で実行） ===================== */

/**
 * 初回に一度だけエディタで実行してください。
 * シートを作成し、権限の承認とスクリプトプロパティの確認を行います。
 */
function setup() {
  postsSheet_();
  settingsSheet_();
  sheet_(SHEET_LOG, ['at', 'email', 'action', 'detail']);
  const missing = ['ANTHROPIC_API_KEY', 'GOOGLE_CLIENT_ID', 'ALLOWED_EMAILS'].filter(function (k) { return !prop_(k); });
  UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo', { muteHttpExceptions: true });   // 外部通信の権限承認用
  if (missing.length) {
    console.warn('未設定のスクリプトプロパティ: ' + missing.join(', '));
  } else {
    console.log('設定はそろっています。デプロイしてください。');
  }
}
