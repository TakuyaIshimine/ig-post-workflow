# Instagram投稿ワークフロー

Instagram投稿を「企画 → 構成 → キャプション → ハッシュタグ → 画像指示」の5フェーズで作るアプリです。
各フェーズで内容を確認し、承認して次へ進むか、指示を書いて差し戻して再生成できます。

- 画面：GitHub Pages（`index.html` / `app.js` / `config.js`）
- バックエンド：Google Apps Script（`gas/Code.gs`）
  - Claude API（Anthropic）の呼び出し
  - 投稿データ・既定プロンプトの保存（GASを紐付けたスプレッドシート）
- 認証：Googleログイン（IDトークンをGAS側で検証し、許可したメールアドレスだけ利用可）

```
ブラウザ（GitHub Pages）
  │  Googleログイン → IDトークン
  │  POST text/plain {action, idToken, ...}
  ▼
GAS Webアプリ（/exec）
  ├─ tokeninfo でIDトークン検証 + 許可リスト照合
  ├─ Claude API（APIキーはスクリプトプロパティ）
  └─ スプレッドシート（posts / settings / log シート）
```

## セットアップ

### 1. GAS（バックエンド）を作る

1. Googleドライブで新しいスプレッドシートを作成します（他の人とは共有しないでください）。
2. メニューの「拡張機能 → Apps Script」を開きます。
3. `コード.gs` の中身を [`gas/Code.gs`](gas/Code.gs) の内容に置き換えます。
4. 左の「プロジェクトの設定（歯車）」で「『appsscript.json』マニフェスト ファイルをエディタで表示する」をオンにし、
   エディタに出てきた `appsscript.json` を [`gas/appsscript.json`](gas/appsscript.json) の内容に置き換えます。

### 2. Googleログイン用の OAuth クライアントIDを作る

1. [Google Cloud Console](https://console.cloud.google.com/) でプロジェクトを選びます（新規作成でも可）。
2. 「APIとサービス → OAuth 同意画面」を設定します。
   - 個人の Google アカウントなら「外部」を選び、公開ステータスが「テスト」の場合は「テストユーザー」に自分のメールアドレスを追加します。
3. 「APIとサービス → 認証情報 → 認証情報を作成 → OAuth クライアント ID」
   - アプリケーションの種類：**ウェブ アプリケーション**
   - 承認済みの JavaScript 生成元：**`https://takuyaishimine.github.io`**
   - リダイレクト URI は不要です。
4. 作成されたクライアントID（`……apps.googleusercontent.com`）を控えます。

### 3. スクリプトプロパティを設定する

Apps Script の「プロジェクトの設定 → スクリプト プロパティ」に追加します。

| プロパティ | 値 |
|---|---|
| `ANTHROPIC_API_KEY` | Claude API キー（[Anthropic Console](https://console.anthropic.com/) で発行） |
| `GOOGLE_CLIENT_ID` | 手順2のクライアントID |
| `ALLOWED_EMAILS` | 利用を許可するメールアドレス（カンマ区切りで複数可） |
| `MODEL` | 任意。使うモデル名（既定：`claude-sonnet-5-5`） |

### 4. 権限を承認してデプロイする

1. エディタ上部の関数選択で `setup` を選び「実行」します。権限の承認画面が出たら許可します。
   実行ログに「設定はそろっています」と出ればOKです。
2. 「デプロイ → 新しいデプロイ → 種類：ウェブアプリ」
   - 次のユーザーとして実行：**自分**
   - アクセスできるユーザー：**全員**
3. 表示されたウェブアプリの URL（`https://script.google.com/macros/s/……/exec`）を控えます。

### 5. 画面に接続先を設定する

<https://takuyaishimine.github.io/ig-post-workflow/> を開くと「接続設定」が出るので、
GAS の URL とクライアントID を入力します（このブラウザに保存されます）。

毎回入力したくない場合は、[`config.js`](config.js) の `gasUrl` と `googleClientId` を書き換えてコミットしてください。
どちらも秘密情報ではないので、公開リポジトリに書いても問題ありません。**APIキーは絶対に書かないでください。**

## GAS のコードを更新したとき

「デプロイ → デプロイを管理 → 編集（鉛筆）→ バージョン：新バージョン → デプロイ」で更新すると、URL が変わりません。
「新しいデプロイ」を作るとURLが変わり、古いデプロイも動き続けるので、使わないデプロイはアーカイブしてください。

## セキュリティについて

- GAS の URL は誰でも呼べる公開APIになります。そのため、すべての操作の前に Google の IDトークンを検証し、`ALLOWED_EMAILS` にないアカウントは拒否します。
- IDトークンはブラウザのメモリにだけ保持し、localStorage には保存しません。
- 投稿は所有者のメールアドレスと紐付け、本人の投稿だけを読み書きできます。
- 生成は1アカウントあたり10分40回まで、トークン検証は全体で10分300回までに制限しています。
- シートへ書き込む文字列は数式として解釈されないよう無害化しています。
- スクリプトプロパティ（APIキーなど）はスプレッドシートとスクリプトの編集者全員が読めます。スプレッドシートは共有しないでください。
- 操作ログは `log` シートに残ります（最新5,000件程度）。

## 制限事項

- GAS 経由のため、生成結果は逐次表示されず、完了まで20〜60秒ほどかかります。
- 1つの投稿データは約40万文字まで（各フェーズの履歴は最新10版まで保持）。
- `spreadsheets.currentonly` 権限で動かしています。もし「権限がありません」というエラーが出る場合は、`appsscript.json` の該当行を `https://www.googleapis.com/auth/spreadsheets` に変えて再承認してください。
