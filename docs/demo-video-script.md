# ER Match: demo video script

Uploaded: <https://youtu.be/aY6NM4jgj4c> (YouTube, unlisted), 2:26.

Target length **2:40** (limit: under 3:00). About 310 words of narration. Read by Amazon Polly at
about 150 words per minute, that is about 2:05 of speech, which leaves time for pauses while the
screen changes. The final scene lengths follow the length of each generated audio file.

Rules this script follows (checked against the official rules):

- Under 3 minutes.
- The contest name, **"Amplify Your Ideas"**, is said aloud (0:12 and 2:30).
- The video description starts with `#AWSAmplifyCompetition` (draft at the end).
- No copyrighted music. Use no music, or a track you made or that is licensed for this use.

## Amazon Polly

- Engine `neural`, language `en-US`. Voice: **Matthew** (male) or **Joanna** (female), to be chosen.
- One audio file per scene, from SSML, so the pauses and pronunciation are fixed:
  - "ER Match" is read as letters: `<say-as interpret-as="characters">ER</say-as> Match`.
  - The URL is read as "E R match dot amplify dot app":
    `<say-as interpret-as="characters">er</say-as> match dot amplify dot app`.
  - "11 p.m." is written "eleven p m"; "2,750" stays as a number.
  - A short `<break time="300ms"/>` between sentences where the screen changes.
- Files: `video/audio/01.mp3` ... `09.mp3` (MP3, 24 kHz). The video is assembled with these.
- Cost: neural voices are billed per character; about 1,900 characters in total for one take.
## Before recording

1. Open <https://er-match.amplify.app> in a new browser window, 1440 px wide or more.
2. Press **Reset**, so the clock is 14:00 and there are no requests. The Accident results
   below (6 matched, 4 without a hospital) assume this starting state.
3. Turn off browser translation and close other tabs and notifications.
4. Keep the "Fictional demo with made-up data" banner visible in the first shots.
5. Have the proof screen ready: a terminal with `aws agent-toolkit list-installed-skills`
   (or `docs/agent-toolkit-proof.txt`) and the GitHub repository page.

## Script

| Time | Screen (what to show) | Narration (English) | 日本語訳 |
|---|---|---|---|
| 0:00-0:12 | Black title card, then the top of the page with the "Fictional demo" banner. | A patient has a deep cut on the face, broken teeth and a head injury. That takes three doctors. Which hospital has all three on duty right now? | 顔に深い傷、歯の破折、頭のけががある患者。必要な医師は3人です。その3人が今そろっている病院はどこでしょう。 |
| 0:12-0:24 | Page title "ER Match". Point at the banner. | This is ER Match, my entry for Amplify Your Ideas. It is a simulator with fictional hospitals and data. It is not for real emergencies. | これは ER Match、Amplify Your Ideas への応募作品です。架空の病院とデータで動くシミュレータで、実際の救急には使えません。 |
| 0:24-0:40 | Scroll slowly over "How it works": Tell, Match, Lock. | Today, crews often call hospitals one by one, and a hospital can say yes while one of the doctors has just left. ER Match works in three steps: tell, match and lock. | 今は病院に1件ずつ電話をかけることが多く、受け入れると言った病院で、必要な医師の1人がちょうど抜けていることもあります。ER Match は「伝える・照らし合わせる・押さえる」の3段階で動きます。 |
| 0:40-1:00 | Type the symptoms (or press **Facial injury**), press **Suggest specialties**, uncheck and recheck one box. | The paramedic types the symptoms. Amazon Bedrock suggests specialties from a fixed list, and the paramedic edits them. The AI only suggests. It never removes a hospital or picks one. | 隊員が症状を入力すると、Amazon Bedrock が決まった一覧の中から科の候補を出し、隊員がそれを直します。AI は候補を出すだけで、病院を外したり選んだりはしません。 |
| 1:00-1:20 | The map and the list. Hover a yellow hospital to show "Plastic surgery not on duty". Point at "6 min, 2.2 km by road". | On the map, green hospitals have every needed doctor on duty. Yellow ones say exactly what is missing, and they stay on the map. Arrival times were calculated in advance on real roads with Amazon Location Service. | 地図では、必要な医師が全員いる病院が緑、欠けている科がある病院は黄色で、何が欠けているかが出ます。黄色の病院も地図から消えません。到着時間は、Amazon Location Service で実際の道路を使って事前に計算した値です。 |
| 1:20-1:45 | Keep "Only hospitals with every specialty", press **Send request to all**. Press **Accept** on Northbridge General, then **Accept** on a second hospital. | One request goes to every matching hospital. The first hospital to accept books all three doctors in one database transaction, or nothing at all. The others are withdrawn, so a second hospital is told it is already decided. | 要請は、条件に合うすべての病院に一度に届きます。最初に受け入れた病院は、3人の医師をデータベースの1回の処理でまとめて押さえます。押さえられなければ何も押さえません。ほかの病院への要請は取り下げられ、2つ目の病院には「すでに決まっています」と返ります。 |
| 1:45-2:08 | Press **Reset**, then **Accident: 10 ambulances at once**. Show the list of ambulances and "Double assignments: 0". Then press **Reset** (6 green again) and **Go to 23:00**; all 15 turn yellow. | Now ten ambulances at once. Each one gets the fastest hospital that still has the doctors. Six are matched, four find no hospital, and no doctor is booked twice. After a reset, I move the clock to 11 p.m. The night roster applies, and every hospital turns yellow. | 次は救急車10台が同時です。それぞれが、まだ医師がそろっている一番早く着く病院に決まります。6台は決まり、4台は見つかりません。同じ医師が二重に割り当てられることはありません。リセットしてから時計を夜11時に進めると、夜の当直表になり、すべての病院が黄色に変わります。 |
| 2:08-2:28 | Show the README "Tests and evidence" table, then `db/tests/results/concurrency.json`. | My aha moment came from a test. I fired 2,750 simultaneous calls at the booking functions. It found a real deadlock, which I fixed. Ten runs later: zero double assignments. And if the server is down, the page switches to an offline demo. | 気づきはテストから来ました。予約の関数に2,750回の同時呼び出しをぶつけると、本物のデッドロックが見つかり、それを直しました。その後10回実行して、二重割り当ては0件です。サーバーが止まっても、画面はブラウザだけで動くデモに切り替わります。 |
| 2:28-2:43 | Terminal with `aws agent-toolkit list-installed-skills` (aws-amplify for Kiro), then the GitHub repo page and the URL. | I built it in Kiro with the Amplify skill from the AWS Agent Toolkit, on the free Basic plan. ER Match, for Amplify Your Ideas, in the social good category. Try it at er-match.amplify.app. | Kiro と AWS Agent Toolkit の Amplify スキルを使い、無料の Basic プランで作りました。Amplify Your Ideas の社会貢献部門、ER Match でした。er-match.amplify.app で試せます。 |

## Video description (draft)

```
#AWSAmplifyCompetition

ER Match: a one-screen simulator that matches an ambulance with an emergency room where every
needed doctor is on duty right now. Built for Amplify Your Ideas (category: #social-good) with
AWS Amplify Gen 3, PostgreSQL + PostGIS, Amazon Bedrock and Amazon Location Service, using the
Amplify skill from the AWS Agent Toolkit in Kiro.

Fictional demo with made-up data. It cannot be used in a real emergency.

Live app: https://er-match.amplify.app
Code: https://github.com/stmega99-jpg/er-match
```

## Notes for the recording

- If a line runs long, cut words rather than speed up. Keep both mentions of "Amplify Your Ideas".
- The Accident order and counts are fixed only from the starting state; press Reset first.
- After the Accident every hospital is already yellow (the six green ones are booked), so press
  Reset before moving the clock to 23:00. Checked on production on 2026-12-29: Reset 6 green,
  after the Accident 0 green, Reset then 23:00 0 green of 15.
- The AI suggestion can differ from run to run. If it leaves out a specialty, that is fine to
  show: the paramedic edits it.
- Numbers in the narration come from the repository: 2,750 calls per run
  (`db/tests/results/concurrency.json`), ten passing runs (tasks.md 6a), 6 matched and 4 without
  a hospital (`db/tests/functional.sql`).
