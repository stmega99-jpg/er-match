# タスク（tasks.md）

★ はプロデューサー本人の作業。

状態の凡例: `[x]` 完了、`[~]` 書いたが未実行（実行環境がなかった）、`[ ]` 未着手。

- [x] 1. ★ 準備：AWS アカウント、AWS CLI、Node.js、`aws login`、`aws-amplify` スキルの導入、公開 GitHub リポジトリ
- [x] 2. アプリを作り、何もない状態で preview に公開して、URL が開けることを確かめる
- [x] 3. バックエンドを付け、PostGIS を有効にし、表をマイグレーションで作る（SQL は `migrations/`）
- [x] 4. 架空の病院と当直表のデータを作る（`migrations/20261229000003_seed.sql`、病院15か所）
- [x] 5. 病院を色分けする関数と、全部か無しかで枠を押さえる関数を作る（`migrations/20261229000002_functions.sql`）
- [ ] 3a. 残り：デプロイ時のセキュリティ lint が未実行（この PC に psql も Docker もないため）。psql 16 以上を入れるか AWS_AMPLIFY_PSQL_BIN を設定して ws amplifygen3 db lint --env preview を実行し、結果を確かめる。production へ公開する前（タスク17）までに必ず行う
- [x] 6. 二重割り当てがないことのテストを作り、結果を数字で残す（`db/tests/`、結果は `db/tests/results/concurrency.json`。preview の DB で 50回×20件×3種類。A・B は毎回1件だけ成立、C は「受け入れる」と「医師が抜ける」・時計の変更を同時に実行して0〜1件成立・エラー0。二重割り当て 0件。C で見つかったデッドロックは migration 0006 で修正し、修正後に2回続けて合格）
- [ ] 6a. 残り：本番公開（タスク17）の前に、並行実行テスト `CLOUD_ENV=preview node db/tests/concurrency.mjs 50 20` を数回（目安5回）続けて回し、毎回合格（A・B は毎回1件だけ成立、C はエラー0、二重割り当て 0件）を確かめる。デッドロックは出たり出なかったりする不具合で、修正前も50回中2回しか出なかったため、1〜2回の合格では足りない。DB の関数を変えたときもやり直す
- [x] 7. 1画面のシミュレータを作る（`aws-amplify` スキルで作る）（preview の URL で画面と `/api/sim` の動作を確認済み。地図は枠だけで、タスク8で入れる）
- [x] 7a. `/api/sim` の回数制限（タスク14で対応。migration 0012。新しい練習用データは24時間で400件、操作は練習用データごとに1分60回・全体で1時間2000回。IP は使わない。超えたら 429。新規と全体の上限ではデモ表示に切り替え。preview で確認済み）
- [x] 7b. 古い練習用データの自動削除（タスク12で対応。新しい練習用データを作るときに、24時間使われていないものを消す。migration 0011）
- [x] 8. ★ Location Service の API キーを作り、地図を表示する（キーは geo-maps のみ・リファラー制限つき。病院の丸、救急車の EMS マーカー、凡例を preview で確認済み）
- [x] 9. ★ 権限モードを確かめてから、サーバー側で到着時間を出す（方式を変更：権限モードは scoped のまま。到着時間は `scripts/calc-travel-times.mjs` で実際の道路で事前に一度だけ計算し、migration 0008 の `travel_times` 表に入れた。15病院すべてに表示し、緑は到着時間の早い順。preview で確認済み）
- [x] 10. ★ Bedrock を一次連携でつなぎ、科の候補を出す（統合 `er_match_ai`、Nova Lite `us.amazon.nova-lite-v1:0` に固定、preview のみ接続、scoped のまま。`/api/suggest` は入力を保存しない。呼び出しの上限は練習用データごとに1日10回・全体で1日200回（migration 0010）、超えたらキーワードの規則で候補を返す。文字入力のみ。production への接続はタスク17の前に行う）
- [x] 11. 見本ボタン3つと、冒頭の3枚の図を入れる（見本は決まった入力で AI を呼ばない、押すと条件は「全部そろう病院だけ」。図は画面冒頭の折りたためる「How it works」と `docs/how-it-works-*.svg` / `.png`。元は `lib/figures.mjs`、書き出しは `scripts/export-figures.mjs`。preview で確認済み）
- [x] 12. 見る人ごとの練習用データ、リセット、古いデータの自動削除（`create_simulation()` が作る前に24時間使われていないデータを消し、上限500件も維持。画面を開き直すと `touch_simulation()` で使用中として記録。消えたデータで操作すると 410 を返し、画面は新しいデータに切り替える。定期実行はタスク15で作るときに削除も呼べる。preview で確認済み）
- [x] 13. ブラウザだけで動くデモ表示を入れる（範囲は色分け、事故ボタン、23:00、リセットの4つ。`/api/sim` が応答しないか 5xx のとき自動で切り替え、`?demo=1` でも開ける。保存なし。規則は `lib/demo-engine.mjs`、データは `lib/demo-data.mjs`。DB と同じ結果かは `db/tests/demo-parity.mjs`（15項目）で確認。preview で確認済み）
- [x] 14. 呼び出し回数の上限と、エラー時の表示を入れる（`/api/sim` の上限は 7a。Bedrock は タスク10。地図は動かせる範囲とズーム 10〜16 に制限。AWS Budgets `er-match-monthly-5usd`：月5ドル、実際の費用と予測が超えたら funwarisay@gmail.com にメール。つながらないときの表示を短い英文に統一。preview で確認済み）
- [x] 15. 定期的な軽いアクセスを入れる（`/api/keepalive` と `.github/workflows/keepalive.yml`、3日おき。呼ぶと Last used が更新されることを preview で確認済み。GitHub Actions の手動実行 #1 が成功）
- [ ] 15a. 残り：本番公開（タスク17）の後に、`.github/workflows/keepalive.yml` の `KEEPALIVE_URL` を production の URL に切り替え、手動で1回実行して成功を確かめる
- [~] 16. README を書く
- [ ] 17. ★ production への公開を確かめてから「はい」を出す
- [ ] 18. ★ 応募の提出物をそろえる

## 応募の提出物

- 公開 URL：評価の時点で、人と AI の両方が開けること。
- 公開 GitHub リポジトリと README、OSI 承認のライセンス（MIT）。
- ★ デモ動画：3分未満。動画の中で大会名を声に出す。説明文の先頭に `#AWSAmplifyCompetition`。YouTube、Vimeo、Facebook Video、Youku のどれか。第三者の商標や著作権のある音楽は使わない。
- ★ Builder Center の記事：500語以上。概要と課題、気づき、コミュニティ向けのヒント、学び、運用コスト、部門、アプリ・リポジトリ・動画へのリンク。
- ★ 部門を1つ選び、タグを付ける（社会貢献 `#social-good` を想定）。
- ★ 応募フォームから提出する。【未確認】
- AI を使ったことの申告：【未確認】提出前にルールのページで確かめる。
