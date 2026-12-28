# 設計（design.md）

## 使うもの

| 部品 | 役割 | 確認 |
|---|---|---|
| 新しい Amplify（Gen 3） | ホスティング、PostgreSQL 17、サインイン（Better Auth）、データ API（PostgREST 互換）、行ごとの権限（RLS） | 確認済み |
| PostGIS | 半径内の病院を絞る | 付属 DB で使えることは確認済み |
| Amazon Location Service | 地図の表示と、上位の病院への到着時間 | 確認済み |
| Amazon Bedrock | 症状の文から科の候補を出す。Amplify の一次連携で呼ぶ | 確認済み。使うモデルは未決定 |

Aurora DSQL は作品に入れない。記事で「広い範囲に広げるとき」の話として書く。

## 画面とサーバー

- 画面は Amplify で公開できる枠組みを使う。【未確認】どれが一番スムーズかは、`aws-amplify` スキルに従って選ぶ。
- 地図の表示は、ブラウザから Location Service の API キーで呼ぶ。キーで使える操作は地図の表示（`geo-maps:*`）だけ、自分のサイトのドメインに限る。
- 到着時間の計算はサーバー側のコード（ルートハンドラ）で呼ぶ。上位の病院だけに絞り、結果は短い時間ためておく。
- Bedrock の呼び出しもサーバー側のコードで行う。

## 権限の注意

- サーバー側から Location Service を呼ぶにはカスタム統合が要る。カスタム統合は権限を付けないので、環境の権限モードを full にし、環境の役割に到着時間の計算の権限だけを付ける。
- full にすると、役割に付いた権限をすべて使えるようになる。付ける権限は最小限にする。
- Bedrock のモデルを AWS コンソールで使える状態にする作業が要るかもしれない。【未確認】
- Location Service の API キーを作る作業が要る。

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

## 全部か無しかで枠を押さえる処理

- データベースの関数として作り、データ API の RPC で呼ぶ（1回1,000行まで）。
- 関数の中で、その病院の必要な科の空き枠を `SELECT ... FOR UPDATE` で押さえ、全部そろったときだけ確保済みにして `assignments` に書く。1科でも足りなければ何も変えずに「受け入れ不可」を返す。
- 同じ要請に別の病院がすでに受け入れていれば、何も変えずに「すでに決まっています」を返す。
- 確定したら、ほかの病院への要請を取り下げにする。
- 「事故」ボタンは、10件の要請と受け入れを1つの関数でまとめて処理して結果を返す。毎秒の問い合わせはしない。
- 二重割り当てがないことを確かめるテストを作り、「同時に何回押しても1件だけ通る」ことを数字で出す（例：50回×20件）。

## 病院を色分けする処理

- データベースの関数で、半径内（PostGIS）の病院ごとに、必要な科のうち今いる科と欠けている科を返す。
- 全部そろえば緑、1つ以上欠ければ黄色。病院は返す一覧から外さない。

## サインインと権限

- 審査員と AI 採点はサインインなしで使える。
- 「隊員として見る」「病院Aとして見る」の表示切替を付け、RLS でそれぞれ見える範囲が違うことを見せる。【未確認】サインインなしの利用者にどこまで権限を与えるかの書き方は、公式資料で確かめる。

## 止まらない工夫

- 無料プランでは、7日使われないとバックエンドが止まる。何をすれば「使った」と数えるかは公式資料に書かれていない。
- 数日おきに、データ API へ軽い問い合わせを自動で送る。Lambda + EventBridge Scheduler か、GitHub Actions の定期実行。【未確認】どちらで止まるのを防げるか。
- 計算時間の上限は毎月100時間。5分使われない間は数えられない。自動アクセスは少ない回数にする。
- バックエンドが止まっていても見せ場が動くよう、ブラウザだけで動くデモ表示を用意する。
- 審査期間中は週に一度公開 URL を開いて確かめる。止まっていたら `aws amplifygen3 backend resume --app アプリ名` で戻す。

## 費用

- Bedrock、Location Service、定期実行の Lambda は、Amplify の無料プランの上限の外で課金される。
- 1人あたりの呼び出し回数の上限と、見本ボタン用の決まった入力を用意する。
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
