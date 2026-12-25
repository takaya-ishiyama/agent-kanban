# agent-kanban

Linux / macOS で Claude Code、Muse、Codex の作業を追う Tauri 2 デスクトップアプリ。プロジェクト別にセッションを絞り、返答待ちやエラー停止を確認してターミナルに戻れます。

## 開発環境

Node.js 24、pnpm 12.21.0、Rust stable（rustup と Cargo）、Git、tmux が必要です。GitHub 連携には認証済みの gh を使います。利用するエージェントの CLI をインストールして認証し、起動元の PATH から実行できるようにするか、後述の環境変数でコマンドを指定してください。

### Linux（Ubuntu 24.04）

```sh
sudo apt update
sudo apt install build-essential curl file pkg-config libssl-dev libwebkit2gtk-4.1-dev \
  libappindicator3-dev librsvg2-dev libxdo-dev patchelf git tmux gh xterm
```

### macOS

```sh
xcode-select --install
brew install git tmux gh
```

Terminal.app を開く際にオートメーションの許可を求められる場合があります。

### 起動

```sh
npm install --global pnpm@12.21.0
cargo install tauri-cli --version '^2' --locked
pnpm install --frozen-lockfile
pnpm run dev
```

配布用インストーラーの生成は無効です。実行バイナリは `pnpm run build` で生成します。Vite+ 1.10.0 の vp はテスト、lint、整形に使用します。vp build は専用の Vite エイリアスを要求するため、Tauri の開発・ビルド処理からは指定版の Vite 8.3.8 を直接呼びます。フロントは Tauri の IPC に依存します。

## 動作確認

1. 左下の「サンプルを投入」で7枚を表示します。検索、状態フィルタ、ドラッグ、詳細表示を試し、「サンプルを消去」で取り除けます。サンプルは CLI を起動しません。
2. 「＋ セッション追加」で信頼できるローカルディレクトリを選び、タイトルと指示を入力します。worktree を選ぶと、追加時にコミット済みの HEAD から agent/ 配下のブランチと専用作業ディレクトリを作成します。
3. 未着手カードを実行中へ移動するか、詳細で「起動」を押します。現在は claude、muse または codex に指示文を単一の位置引数として渡す想定です。先頭がハイフンの指示文は受け付けません。
4. ログ末尾と要対応判定を確認します。「ターミナルを開く」で応答し、Ctrl+B の後に D で切り離せます。端末からも `tmux -L agent-kanban ls` で一覧を確認できます。
5. 再起動して状態の復元を確認します。Issue / PR 番号がある場合、詳細に gh から取得したタイトルと状態を表示します。番号を押すとブラウザで開きます。

## エージェントのコマンド指定

既定では PATH 上の `claude` / `muse` / `codex` を起動します。別の場所にある CLI を使いたい場合や、固定の引数を付けたい場合は、環境変数でエージェントごとに上書きできます。TUI版も同じ環境変数を使います。

```sh
export AGENT_KANBAN_CODEX_CMD="$HOME/workspace/tools/codex/bin/codex"
export AGENT_KANBAN_CLAUDE_CMD="claude"
export AGENT_KANBAN_MUSE_CMD="muse"
pnpm run dev
```

- 未設定または空なら従来どおり PATH のコマンドを使います。新規起動と resume（`codex resume <id>` / `claude --resume <id>`）のどちらにも適用されます。
- パスに空白が含まれる場合は引用符で囲みます。固定の引数も続けられます。例: `AGENT_KANBAN_CODEX_CMD='"/opt/my tools/codex" -c model=x'`
- シェルは経由しません。引用符は単語の分割にだけ使われ、`~` や `$HOME` の展開、パイプ、リダイレクトは行われません（上の例のように、設定する時点でシェルに展開させてください）。指示文と resume の ID は、常に最後の1引数としてそのまま渡ります。
- 引用符が閉じていないなど、解釈できない指定は起動せずにエラーとして表示します。
- 環境変数はアプリの起動元の環境から読みます。デスクトップから起動する場合は、その起動環境に設定されている必要があります（シェルで export しただけでは届かないことがあります）。

## 詳細パネルの操作

| 対象 | 操作 |
| --- | --- |
| 未着手 | 「編集」で追加時と同じフォームを開き、「保存」または「キャンセル」 |
| 起動済み | 「追加指示」に1行入力し、「送信」または Enter |

未着手ではタイトル、プロジェクトパス、指示文、エージェントを変更できます。タイトルと指示文は必須で、指示文の先頭に `-` は使えません。保存時に実在するディレクトリの正規パスと作業先のブランチを取得します。プロジェクトを変更すると元の worktree はディスクに残し、カードからは関連付けを外します。一度起動したカードは未着手へ戻せず、編集もできません（編集した指示文が生きているセッションに渡らないため）。指示の変更は追加指示で送ってください。

実行中・要対応のカードは、監視開始または追加指示から30秒以上経過し、出力が10秒以上変わらず、末尾15行に入力プロンプトがあると自動でレビュー可になります。Codex は `Ask Codex to do anything`、Claude Code は行頭の `❯` または `? for shortcuts`、Muse はそのいずれかを検知します。質問・エラーは要対応を優先し、`Working (` や `esc to interrupt` の表示中はレビュー可にしません。アプリ再起動時は監視時間を数え直します。完了への移動は手動です。

追加指示は空白だけでは送信できません。tmux に文字列と Enter を順に送り、要対応・レビュー可なら実行中に戻します。セッションが見つからない場合はエラーを表示し、入力を残します。

## カードの依存関係と自動起動

追加・編集ダイアログの「依存先」で、先に終えてほしいカードにチェックを入れて保存します。 複数選択でき、変更できるのは起動前の未着手カードだけです。自己依存や循環依存は保存できません。

kanban の稼働中のみ、依存先を指定したカードは、全ての依存先が「レビュー可」または「完了」になると自動起動します。依存先が「要対応」の間や、削除されて見つからない場合は待ち続けます。詳細で各依存先の状態を確認できます。待ちを上書きするには手動で「実行中」へ移してください。自動起動に失敗すると「要対応」になり、自動で再試行しません。

## PC 再起動後の会話の復元

自動復元は行いません。tmux セッションが消えると、実行中・要対応のカードは監視時に「要対応（エラー停止）」になります。カードを実行中列へドラッグするか、詳細で「再開」を押してください。レビュー可のカードも同じ操作で再開できます。会話 ID（`agent_session_id`）が保存されていれば元の指示文を再送せずに再開し、ID がなければ指示文で新規起動します。

- Claude は初回に `claude --session-id <uuid>` で ID を指定し、復元時は `claude --resume <id>` を使います。
- Codex は起動直前と起動後の `~/.codex/sessions` を比較し、起動ディレクトリが一致する新しい `rollout-*.jsonl` から ID を取得します。復元時は `codex resume <id>` を使います。比較用の一覧はメモリ内だけに保持するため、起動直後はカンバンを動かしておいてください。検出前に終了した場合や、10分以内に検出できなかった場合は、次回の起動時に新しい会話になります。
- Muse は復元対象外です。tmux セッションが消えた場合は指示文で新規起動します。
- 一時停止中に再起動した場合も、実行中へ移せば同じく再開できます（完了・アーカイブへの移動もできます）。作業ディレクトリ（worktree 含む）が移動・削除されている場合は、別の場所で起動せずエラーとして表示します。

未着手のカードでエージェントまたはプロジェクトパスを変更すると、保存した会話 ID はクリアされます。

## 構成

```text
src/main.tsx  React 画面 ── src/model.ts  表示・検索・時間計算
       │ Tauri invoke（4秒ごとに list_sessions）
src-tauri/src/main.rs  CRUD・seed・操作コマンド
       ├── lib.rs   Session / Agent / Store ── sessions.json
       ├── tmux.rs  起動・capture-pane・要対応判定・端末
       ├── agent_session.rs  会話 ID の指定・検出・resume 起動
       ├── git.rs   ブランチ・worktree 作成と削除・変更数
       └── gh.rs    Issue / PR 情報・ブラウザ起動
```

保存先は Tauri の app data dir（Linux は通常 ~/.local/share/dev.agent-kanban.desktop、macOS は ~/Library/Application Support/dev.agent-kanban.desktop）。指示文は JSON に平文保存され、CLI 引数にも含まれるため秘密情報は入力しないでください。ログはメモリ上だけに保持します。worktree は同じディレクトリの worktrees/ 配下です。

TUI版と同時起動しても、保存時にディスクの現状とカード単位でマージされるため、片方の追加・変更・削除がもう片方の保存で消えることはありません（同じカードを両方で変更した場合は更新時刻の新しい方が残ります）。ただし相手の変更が画面に出るのは次回の保存時か再起動時です。

### 操作の範囲

- 一時停止と再開はペインのプロセスに STOP / CONT を送ります。子プロセスが動き続ける場合があります。一時停止中に別の状態へ移すと再開します。
- 実行中・要対応のセッションを監視し、出力の最終行と入力欄の直前から判定します。誤検知や見落としがあり、tmux ペイン消失時は正常終了でもエラー停止として扱います。ペイン消失後の再開は、会話 ID が保存されていれば resume で再開し、なければ元の指示で新規起動します。
- 完了は手動です。未起動カードの未着手への移動、完了、アーカイブはプロセスを終了しません。起動済みカードは未着手へ戻せません。アーカイブは一覧から隠し、削除コマンドはレコードのみを消します。作業終了後の tmux 終了と worktree 整理は手動です。

## 検証

```sh
pnpm run typecheck
pnpm run lint
pnpm run test
pnpm exec vite build
cd src-tauri
cargo test --no-default-features --lib
cargo check --all-targets
cargo clippy --all-targets
```

コアのテストは WebKitGTK なしで実行できます。GitHub Actions では Ubuntu 上でコアテスト後に GUI 依存を導入し、デスクトップ部分も check と clippy の対象にします。
