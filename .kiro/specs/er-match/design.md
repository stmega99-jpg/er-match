# 設計（design.md）

## 使うもの

| 部品 | 役割 | 確認 |
|---|---|---|
| 新しい Amplify（Gen 3） | ホスティング、PostgreSQL 17、サインイン（Better Auth）、データ API（PostgREST 互換）、行ごとの権限（RLS） | 確認済み |
| PostGIS | 半径内の病院を絞る | 付属 DB で使えることは確認済み |
| Amazon Location Service | 地図の表示と、15病院すべてへの到着時間（事前に一度だけ計算） | 確認済み |
| Amazon Bedrock | 症状の文から科の候補を出す。Amplify の一次連携で呼ぶ | 確認済み。使うモデルは未決定 |

Aurora DSQL は作品に入れない。記事で「広い範囲に広げるとき」の話として書く。

## 画面とサーバー

- 画面は Amplify で公開できる枠組みを使う。【未確認】どれが一番スムーズかは、`aws-amplify` スキルに従って選ぶ。
- 地図の表示は、ブラウザから Location Service の API キーで呼ぶ。キーで使える操作は地図の表示（`geo-maps:*`）だけ、自分のサイトのドメインに限る。
- 到着時間は、実際の道路で事前に一度だけ計算して DB に入れる。救急車の位置（`lib/specialties.ts` の `CITY`）と15病院の位置は固定なので、誰が開いても値は同じになるため。
  - `scripts/calc-travel-times.mjs` が、Location Service の `CalculateRouteMatrix`（Car、渋滞情報は使わない）を開発者の AWS 認証で1回呼び、結果を migration `0008` で `travel_times` 表に入れる。元の応答は `db/tests/results/travel_times.json`。
  - アプリは実行中に道のりの計算を呼ばない。`/api/sim` が `travel_times` を読み、15病院すべてに到着時間を付ける。緑の病院を到着時間の早い順に先頭に並べ、黄色の病院もその後に到着時間の早い順に並べる。
  - 画面に「到着時間は実際の道路で事前に計算した値で、時計を進めても変わらない」と書く。
  - 救急車や病院の位置を変えたときは、スクリプトをもう一度実行し、新しい migration で入れ直す。
- Bedrock の呼び出しもサーバー側のコードで行う。

## 権限の注意

- 到着時間を事前に計算する方式にしたため、サーバー側から Location Service を呼ばない。環境の権限モードは `scoped` のままでよく、IAM の役割も変えない。
- 将来、救急車を動かせるようにして実行中に道のりを計算する場合は、サーバー側から Location Service を呼ぶ権限が要る。カスタム統合は権限を付けない（環境変数を渡すだけ）ので、必要なのは権限モード `full` と、その権限を付けた役割のほう。CLI が作る役割には `PowerUserAccess` が付いているため、先に最小権限の役割（ログ、キャッシュ、`amplifygen3:Connect`、`signin:CreateOAuth2Token`、`geo-routes:CalculateRouteMatrix`）に差し替えてから `full` に切り替える。
- Bedrock のモデルを AWS コンソールで使える状態にする作業が要るかもしれない。【未確認】
- Location Service の API キーは作成済み（`er-match-map`。`geo-maps:*` のみ、リファラー制限つき、2027-03-31 まで）。

## データの形

すべての表に `sim_id` を持たせ、見る人ごとに分ける。

| 表 | 主な項目 |
|---|---|
| simulations | sim_id、作成時刻、最後に使った時刻 |
| hospitals | 病院 id、sim_id、架空の名前、位置（PostGIS の地点） |
| specialties | 科のコードと表示名 |
| doctor_shifts | 医師枠 id、sim_id、病院 id、科のコード、勤務の開始と終了、状態（空き・確保済み・不在） |
| requests | 要請 id、sim_id、必要な科の一覧、条件（3科だけ・2科以上）、状態（送信中・確定・取り下げ） |
| request_targets | 要請 id、病院 id、状態（待ち・受け入れ・取り下げ・受け入れ不可） |
| assignments | 要請 id、医師枠 id（医師枠 id に重複を許さない制約） |

## 練習用データの片づけ

- バックエンドには定期実行の仕組みがなく、`pg_cron` も使えない。そこで `create_simulation()` が新しい練習用データを作る前に、24時間使われていないデータを消す（migration 0011）。誰も開かない間は消えないが、増えもしない。
- 上限は500件。超えたら最後に使った時刻の古い順に消す。短時間に大量に作られると使用中のデータまで押し出すので、`/api/sim` の回数制限（tasks.md 7a）を本番公開の前に入れる。
- 画面を開き直すと `touch_simulation()` で最後に使った時刻を更新する。
- 消えたデータで操作すると `/api/sim` は 410 を返し、画面は新しい練習用データに切り替えて「Your practice data expired. A new one was created.」と出す。
- 容量の見積もり：1件は病院15か所と医師枠154件と要請。500件で約100 MB（DB の上限は1 GB）。2026-12-29 時点で DB 全体 18 MB、練習用データ6件。
- 定期実行（タスク15）を作るときは、そこから `cleanup_old_simulations()` も呼べる。
- 自動削除と「受け入れる」が同時に起きてデッドロックになっても、データ API が 503 と Retry-After を返し、サーバーのクライアント（@aws-amplifygen3/backend-client-js）が自動でやり直すので、画面は止まらない。db/tests/deadlock-cleanup.mjs で preview に対して再現し、見る人の側が止められた2回とも HTTP 200 で新しい練習用データが返ることを確認した（2026-12-29）。
## 全部か無しかで枠を押さえる処理

- データベースの関数として作り、データ API の RPC で呼ぶ（1回1,000行まで）。
- 関数の中で、その病院の必要な科の空き枠を `SELECT ... FOR UPDATE` で押さえ、全部そろったときだけ確保済みにして `assignments` に書く。1科でも足りなければ何も変えずに「受け入れ不可」を返す。
- 同じ要請に別の病院がすでに受け入れていれば、何も変えずに「すでに決まっています」を返す。
- 確定したら、ほかの病院への要請を取り下げにする。
- 「事故」ボタンは、10件の要請と受け入れを1つの関数でまとめて処理して結果を返す。毎秒の問い合わせはしない。
- 「事故」ボタンで救急車ごとに受け入れ先を試す順番は、画面の一覧と同じ到着時間の早い順（	ravel_times、migration 0009）。
- 二重割り当てがないことを確かめるテストを作り、「同時に何回押しても1件だけ通る」ことを数字で出す（例：50回×20件）。

## 病院を色分けする処理

- データベースの関数で、半径内（PostGIS）の病院ごとに、必要な科のうち今いる科と欠けている科を返す。
- 全部そろえば緑、1つ以上欠ければ黄色。病院は返す一覧から外さない。

## サインインと権限

- 審査員と AI 採点はサインインなしで使える。
- 「隊員として見る」「病院Aとして見る」の表示切替を付け、RLS でそれぞれ見える範囲が違うことを見せる。【未確認】サインインなしの利用者にどこまで権限を与えるかの書き方は、公式資料で確かめる。

## 止まらない工夫

- 無料プランでは、7日使われないとバックエンドが止まる。何をすれば「使った」と数えるかは公式資料に書かれていない。
- 3日おきに GitHub Actions（`.github/workflows/keepalive.yml`、毎月 1, 4, 7 … 31 日の 03:23 UTC と手動）から、公開 URL の `/api/keepalive` を POST で呼ぶ。AWS の認証情報は GitHub に置かない。200 以外なら実行が失敗し、GitHub から失敗のメールが届く。呼ぶ先は本番公開（タスク17）までは preview、その後は production。どのブランチが使われてもバックエンド全体が止まらない。
- `/api/keepalive` は全体の回数制限に1回分数え、`cleanup_old_simulations()` で24時間使われていない練習用データも消す。
- 確認（2026-12-29）：`aws amplifygen3 app get` の Last used（`DatabaseUsage.LastUsedAt`）が 15:55 のまま2時間動いていない状態で、公開中の `/api/keepalive` を 17:46:57 に1回呼ぶと、Last used は 18:00 に変わった。Last used は5分刻みで、最後のアクセスの約13分後の値になる（DB が5分で眠るため）。止める判断がこの値によるかは公式資料に書かれていないので、週に一度の確認は続ける。
- 2026-12-31：最初の定期実行（03:17 UTC）は動かなかった（`schedule` の実行が0件）。`gh workflow enable` のあと cron の分を 17 から 23 に変えた。2027-01-01 の定期実行（03:23 UTC の予定）は約8時間遅れの 11:30 UTC に動き、成功した（run 53132214534、応答 200）。GitHub は負荷が高いと定期実行を遅らせたり捨てたりするので、次の予定（1月4日）以降も `gh run list -w keepalive.yml` で `schedule` の実行が緑になっているかを見る。7日で止まる条件には、8時間の遅れは十分に収まる。
- 公開リポジトリに60日間動きがないと、GitHub は定期実行を止める。審査期間の終わり（2027年2月末）までに60日間動きのない期間はない。最後のコミットが1月15日でも、止まるのは3月中旬以降。地図のキーの期限（2027-03-31）と Location Service の無料枠（3か月）も2月末より後まで続く。
- 無料プランの上限（2026-12-29 の使用量、Amplify の使用量ページ https://console.aws.amazon.com/amplifygen3/plan/usage）：Active CPU 492.6 / 18,000 vCPU 秒（3%）、Compute Memory 1,703.5 / 1,440,000 GB 秒、Backend Capacity 2 / 200 BCU-hours（バックエンドごとの上限は100）。CLI と Free Tier API では読めない。
- 計算時間の上限は毎月100時間。5分使われない間は数えられない。自動アクセスは少ない回数にする。
- バックエンドが止まっていても見せ場が動くよう、ブラウザだけで動くデモ表示を用意する。
  - `lib/demo-engine.mjs` に、色分け、事故ボタン、時計を 23:00 に進める、リセットの4つだけ、DB の関数と同じ規則をブラウザ側に書いた。病院の位置と到着時間は `lib/demo-data.mjs`（`scripts/export-demo-data.mjs` で DB から書き出す）。
  - `/api/sim` が応答しないか 5xx を返したら自動で切り替える。400 と 410 では切り替えない。`?demo=1` で最初から開ける。手動の切り替えボタンは置かない。保存はしない。
  - デモ表示では、要請の送信、受け入れ、「医師が抜ける」、AI の候補、見本ボタンは押せない。画面に「本物の全部か無しかの確保と同時押しの防止はサーバーで動く。この表示はブラウザ内の再現」と出す。
  - `db/tests/demo-parity.mjs` が同じ手順を DB とブラウザ側で実行して比べる（15項目）。DB の関数を変えたら、デモ側も直してこのテストをやり直す。
- 審査期間中は週に一度公開 URL を開いて確かめる。止まっていたら `aws amplifygen3 backend resume --app アプリ名` で戻す。

## セキュリティ lint

- `aws amplifygen3 db lint --env <env>` は psql 16 以上が要る。この PC では EDB の PostgreSQL 17.12 の zip を `C:\Users\funwa\tools\pgsql-17.12` に置いて使う。`AWS_AMPLIFY_PSQL_BIN` に `pgsql\bin\psql.exe`、`SSL_CERT_FILE` に公開ルート CA の束（`node -e "...tls.rootCertificates..."` で書き出したもの）を指定する。証明書の確認は切らない。
- 2026-12-29 の結果：エラー 0。`search_path` の固定と外部キーの索引を migration 0013 で直した。残る `no_api_grant`（10表）は意図どおり（ブラウザは表を読まず、サーバーが service_role で関数を呼ぶ）。
- public の関数はすべて `search_path = public, extensions, pg_temp` で動く。`create or replace function` はこの設定を消すので、関数を置き換える migration では同じ `set search_path` を書く。
## 呼び出し回数の上限

- 無料プランの防火壁には回数で止める規則がないので、上限は DB で数える（migration 0010 と 0012）。IP アドレスは使わない。
- `/api/sim`：新しい練習用データは直近24時間で400件まで（上限500件に届かないので使用中のデータは押し出されない）。操作は練習用データごとに1分60回、アプリ全体で1時間2000回まで。超えたら 429 と `Retry-After: 60`。新規と全体の上限ではデモ表示に切り替え、練習用データごとの上限では「1分待って」と出す。
- `/api/suggest`（Bedrock）：練習用データごとに1日10回、全体で1日200回。超えたらキーワードの規則で候補を返す。
- 地図のタイルはブラウザがキーで直接取るのでサーバーでは数えない。動かせる範囲を架空の町の周りに、ズームを 10〜16 に絞って、1人が読むタイルの数を抑える。
## 費用

- Bedrock、Location Service、定期実行の Lambda は、Amplify の無料プランの上限の外で課金される。
- 1人あたりの呼び出し回数の上限と、見本ボタン用の決まった入力を用意する。
- AWS Budgets er-match-monthly-5usd：アカウント全体で月5ドル。実際の費用が超えたときと、月末に超えそうと予測されたときに funwarisay@gmail.com へメール。通知だけで課金は止めない。集計は数時間〜1日遅れる。
- Location Service の無料枠は3か月（地図タイル50万、場所2万、道のり1万）。

## 出典

- https://docs.aws.amazon.com/amplify/latest/userguide/deploy-with-ai-agents.html
- https://docs.aws.amazon.com/amplify/latest/userguide/deploy-backend.html
- https://docs.aws.amazon.com/amplify/latest/userguide/backend-server-logic.md
- https://docs.aws.amazon.com/amplify/latest/userguide/integrations-custom.html
- https://docs.aws.amazon.com/amplify/latest/userguide/backend-extensions.html
- https://docs.aws.amazon.com/amplify/latest/userguide/backend-capacity.html
- https://docs.aws.amazon.com/location/latest/developerguide/using-apikeys.html
- https://builder.aws.com/build/hackathons/f6996585-e410-3e91-911c-cffaf779e7ae/amplify-your-ideas
