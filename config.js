// 接続設定（どちらも秘密情報ではありません）
// ここを書き換えてコミットするか、画面の「接続設定」から端末ごとに入力してください。
window.APP_CONFIG = {
  // GAS の Webアプリ URL（https://script.google.com/macros/s/……/exec）
  gasUrl: "https://script.google.com/macros/s/AKfycbwqaYQI-xEZncZsDl33Y29lk9__e3iCHUN-ajheFTzdZbjXMtu2Xzv8j8rLPYLdbQKKOg/exec",
  // PC上の中継（bridge/server.mjs）の URL。通常は変更不要
  bridgeUrl: "http://127.0.0.1:8787",
  // Google Cloud で作成した OAuth クライアントID（……apps.googleusercontent.com）
  googleClientId: "554719328351-ksfaiagvsm56eljs90i3hibuouaui8if.apps.googleusercontent.com"
};
