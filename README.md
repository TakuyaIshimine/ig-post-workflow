# Instagram投稿ワークフロー

Instagram投稿を「企画 → 構成 → キャプション → ハッシュタグ → 画像指示」の5フェーズで作るアプリです。
最初の「企画」を承認すると、構成から画像指示までの残りの工程を自動で作成・承認し、1投稿が完成します。
完成後は各フェーズで個別に、指示を書いて差し戻す・直接編集する・過去の版に戻すことができます。
修正したフェーズを承認すると、その後ろのフェーズも自動で作り直します（「この段だけ承認」を押せば後ろはそのまま残せます）。

公開URL：<https://takuyaishimine.github.io/ig-post-workflow/>

## 構成

- 画面：GitHub Pages（`index.html` / `app.js` / `config.js`）
- 保存：Google Apps Script（`gas/Code.gs`）＋ スプレッドシート
- 生成：PC上の中継（`bridge/server.mjs`）→ 画面で選んだCLI
  - **Claude**：Claude Code（`claude -p`）。Claude Pro / Max でログインしていればサブスクの利用枠で生成
  - **Gemini**：Antigravity CLI（`agy -p`）。Google AI Pro / Ultra でログインしていればサブスクの利用枠で生成
  - どちらもAPI料金はかかりません。投稿ごとに「投稿の条件 → 生成エンジン」で切り替えられます
- 認証：Googleログイン（IDトークンをGASで検証し、許可したメールアドレスだけ保存・閲覧できる）

```
ブラウザ（GitHub Pages）
  ├─ 生成：POST http://127.0.0.1:8787/generate → 中継 → claude -p / agy -p（サブスク）
  └─ 保存：POST text/plain {action, idToken, ...} → GAS Webアプリ
                ├─ tokeninfo でIDトークン検証 + 許可リスト照合
                └─ スプレッドシート（posts / settings / log シート）
```

## PCの中継を起動する（生成に必要）

> かんたんセットアップ：リポジトリ直下の `setup-pc.cmd` をダブルクリックすると、Node.js・Claude Code・Antigravity CLI のインストール確認、ログイン、中継の起動までを順に案内します。

初回のみ：

1. [Node.js](https://nodejs.org/)（18以降）をインストール
2. 使うCLIをインストールしてログインします（片方だけでも動きます）
   - **Claude（Claude Code）**：コマンドプロンプトで実行
     ```bat
     npm install -g @anthropic-ai/claude-code
     claude
     ```
     起動したら `/login` で **Claude Pro のアカウント**にログインし、`/exit` で終了します。
   - **Gemini（Antigravity CLI）**：PowerShell で実行（最新の手順は [公式ドキュメント](https://antigravity.google/docs/cli) を確認してください）
     ```powershell
     irm https://antigravity.google/cli/install.ps1 | iex
     agy
     ```
     新しいウィンドウで `agy` を起動し、ブラウザで **Google AI Pro のアカウント**にログインして終了します。
     使えるモデルは `agy models` で確認できます。
3. このリポジトリを取得
   ```bat
   git clone https://github.com/TakuyaIshimine/ig-post-workflow.git
   ```

毎回：

- `ig-post-workflow\bridge\start-bridge.cmd` をダブルクリックします。黒いウィンドウは開いたままにしてください（閉じると止まります）。
- 画面右上が「PC接続中（Claude・Gemini）」のようになれば生成できます。括弧内は、このPCで見つかったCLIです。
- 初回はブラウザが「ローカルネットワーク上のデバイスへのアクセス」の許可を求めることがあります。許可してください。

### 中継の安全対策

- `127.0.0.1` だけで待ち受けるため、他のPCからは届きません。
- `https://takuyaishimine.github.io` 以外のサイトからの依頼は拒否します（Origin と Host を確認）。
- 環境変数 `ANTHROPIC_API_KEY` / `GEMINI_API_KEY` / `GOOGLE_API_KEY` があっても子プロセスに渡さないため、API従量課金にはなりません。
- 作業フォルダは空の一時フォルダです。Claude は `--max-turns 1`、Gemini は `--sandbox` で実行します。

### 中継の設定（任意の環境変数）

| 変数 | 既定値 | 内容 |
|---|---|---|
| `BRIDGE_MODEL` | `sonnet` | Claude のモデル（`opus` / `haiku` なども可。上位モデルほど利用枠を多く使います） |
| `GEMINI_MODEL` | （agyの既定） | Gemini のモデル（`agy models` で表示される名前） |
| `BRIDGE_PORT` | `8787` | 待ち受けポート（変えた場合は画面の「接続設定」も変更） |
| `BRIDGE_ORIGINS` | `https://takuyaishimine.github.io` | 依頼を受け付けるサイト（カンマ区切り） |

## GAS（保存）のセットアップ

1. スプレッドシートを作り、「拡張機能 → Apps Script」に [`gas/Code.gs`](gas/Code.gs) を貼り付けます。
2. 「プロジェクトの設定」で「appsscript.json をエディタで表示」をオンにし、[`gas/appsscript.json`](gas/appsscript.json) を貼り付けます。
3. スクリプトプロパティを設定します。

   | プロパティ | 値 |
   |---|---|
   | `GOOGLE_CLIENT_ID` | Googleログイン用 OAuth クライアントID |
   | `ALLOWED_EMAILS` | 利用を許可するメールアドレス（カンマ区切り） |

4. 「デプロイ → 新しいデプロイ → ウェブアプリ」（実行：自分／アクセス：全員）。権限を承認して、表示された URL を [`config.js`](config.js) の `gasUrl` に入れます。

OAuth クライアントID は Google Cloud の「Google Auth Platform → クライアント」で「ウェブ アプリケーション」を作り、承認済みの JavaScript 生成元に `https://takuyaishimine.github.io` を登録します。公開ステータスが「テスト中」の間は、「対象 → テストユーザー」に登録したアカウントだけがログインできます。

### GAS のコードを更新したとき

「デプロイ → デプロイを管理 → 編集（鉛筆）→ バージョン：新バージョン → デプロイ」で更新すると URL が変わりません。使わなくなったデプロイはアーカイブしてください。

## セキュリティについて

- GAS の URL は誰でも呼べる公開APIになるため、すべての操作の前に Google の IDトークンを検証し、`ALLOWED_EMAILS` にないアカウントは拒否します。
- IDトークンはブラウザのメモリにだけ保持します。
- 投稿は所有者のメールアドレスと紐付け、本人の投稿だけを読み書きできます。
- 操作回数の制限、書き込みの排他制御、シートの数式インジェクション対策、操作ログ（`log` シート）があります。
- スクリプトプロパティはスプレッドシートとスクリプトの編集者全員が読めます。スプレッドシートは共有しないでください。

## 制限事項

- 生成は PC で中継を起動している間だけ使えます（スマホからは保存した内容の閲覧・編集のみ）。
- 生成は各サブスクの利用枠を使います。上限に達すると、リセットされるまで生成できません。もう一方のエンジンに切り替えて続けることもできます。
- サブスクの利用は、本人が自分のPCで使う範囲に限ってください（他の人に中継を使わせるのは各社の利用規約の対象外です）。
- Antigravity CLI の古い版には、別のプログラムから呼ぶと出力が返らない不具合が報告されています。Geminiで「応答が返りませんでした」と出たら、`agy update` で最新版にしてください。
