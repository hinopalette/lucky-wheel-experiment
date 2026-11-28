# Lucky Wheel Experiment

卒業論文向けルーレット実験の開発版。Shake / Touch × Certain / Uncertainの4条件を実装済み。

## 構成
- `index.html`：画面のHTMLと外部ファイル読み込み
- `css/style.css`：共通デザインとTouch範囲の操作設定
- `js/config.js`：開発用の条件切替、入力間隔、終了時間、慣性などの定数
- `js/game.js`：状態、ルーレット描画、アニメーション、記録、終了判定
- `js/input.js`：Shake検出とルーレット全体へのTouch入力
- `js/main.js`：条件別の表示、Shakeのセンサー許可、共通のゲーム開始処理
- `js/public-config.js` / `js/supabase.js`：テスト用接続設定とクライアント初期化
- `js/session.js` / `js/data.js` / `js/save-test.js`：匿名認証、一時保存・再送、保存テスト画面

Supabaseへの保存テストは[STEP 4の設定・確認手順](supabase/STEP4.md)を参照してください。
`save_test=1`を付けたURLだけで接続し、通常の開発URLでは従来どおりコンソールに記録します。

サーバーのランダム割当を使うテスト用の共通入口は`participate.html`です。
[STEP 5の設定・進捗・確認手順](supabase/STEP5.md)を参照してください。
ゲームの`participant_flow=1`では、URLの`condition`を使わずサーバーの割当を取得します。
この仮画面と追加RPCはtest専用で、正式な研究参加の同意には使用しません。

## 研究説明・同意画面

動作確認用の入口は `research-consent.html` です。4項目を確認し開始ボタンを押すと、既存のテスト用Supabaseで参加登録と割付を行い、割付に対応する「ゲームの説明」へ進みます。「ゲームを開始する」を押すとゲーム画面が開き、ゲーム画面の開始ボタンから操作を開始します。従来の仮画面とは匿名認証と一時保存を分けています。

接続先と同意版は既存のテスト設定を使用します。本募集には、本番用の接続と同意版の設定、質問紙と終了画面が必要です。

## ゲーム事前教示のプレビュー

プロジェクトのルートで `python3 -m http.server 8000 --bind 127.0.0.1` を実行すると、以下のURLで確認できます。

- [s_c](http://127.0.0.1:8000/game-instructions.html?preview=1&condition=s_c)
- [s_uc](http://127.0.0.1:8000/game-instructions.html?preview=1&condition=s_uc)
- [t_c](http://127.0.0.1:8000/game-instructions.html?preview=1&condition=t_c)
- [t_uc](http://127.0.0.1:8000/game-instructions.html?preview=1&condition=t_uc)

プレビューは参加登録・割付・Supabase保存を行わず、ボタンから条件指定の単体ゲームを開きます。

## 重要
JavaScriptは従来どおりの通常の `<script>` を順に読み込み、**config → game → input → main** の順序を維持してください。
各JSファイルの関数・状態は従来と同じグローバルスコープを共有します。

## 開発用の条件切替
- URL指定なし、または `?condition=s_c`：Shake × Certain
- `?condition=t_c`：Touch × Certain
- `?condition=s_uc`：Shake × Uncertain
- `?condition=t_uc`：Touch × Uncertain
- その他の値：案内を表示し、開始を無効にする

この切替は動作確認用です。本実験での条件割当・ランダム化は未実装です。
開始前の報酬説明は、Certainで「無料でコーラを獲得できます！」、Uncertainで「無料でコーラかスプライトのどちらかを獲得できます！」と表示します。
操作方法の説明とは独立して切り替えます。

Touchは台座・余白を含む `.wheel-area` 全体のタップを受け付けます。
clickイベントだけで1回の操作を登録し、長押し中の連続入力は行いません。
有効入力の最短間隔は両条件とも220msです。それより短い間隔の入力は、操作回数や最終操作時刻に反映しません。

## 報酬の表示
Certainの背景は従来の1色です。UncertainはFig. 6を参考に、左をオレンジ、右を淡い黄色の半円にしています。
開始前・操作中はロゴを隠し、終了時に針の背面へ表示します。
ロゴは `assets/coke-logo.png` と `assets/sprite-logo.png` を使い、縦横比を維持します。表示枠はCertainで112×38、Uncertainで各64×24です。

Certainではコーラのロゴを中央に表示します。
Uncertainでは針の最終角度（上向き0度、時計回り）を0度以上360度未満に正規化して配置します。
0度以上180度未満は右、180度以上360度未満は左にコーラを表示し、反対側にスプライトを表示します。
境界は0度（360度）を右、180度を左と定義しています。針や背景の角度は変更しません。

全条件で実際の獲得報酬をコーラに固定し、ロゴ表示の1000ms後に共通のポップアップを表示します。
終了時に入力受付と計測を終了するため、この待機時間は操作時間に含みません。
背景タブなどではブラウザによってポップアップ表示が遅れる場合があります。
角度に応じたロゴ配置と1秒待機は今回独自の実装仕様です。

## 確認
iPhone Safariで以下を確認してください。実機テストは未実施です。

1. 指定なし・`?condition=s_c`・`?condition=s_uc` で「センサーを有効にして開始」と表示され、許可後にShakeで回転する。
2. `?condition=t_c` と `?condition=t_uc` では「ゲームを開始」と表示され、モーション許可なしでタップできる。
3. 最初の操作前は3秒を超えて待っても終了しない。開始前のタップやShakeは記録されない。
4. Touchでは台座や余白を含むルーレット領域だけが反応する。長押しで回数が増え続けず、連続タップは220ms間隔で制限される。
5. Shakeではルーレットのタップで回転せず、Touchでは端末を振っても操作が増えない。
6. 最後の有効なTouchから約3秒で終了する。Shakeでは最後のShakeと一定以上の端末の動きの両方から約3秒で終了する。
7. 4条件の慣性・最大速度が共通であることを確認する。Certainは1色、Uncertainは開始前から2色で、操作中はロゴが表示されないことを確認する。
8. コンソールで条件ID、入力方法、回数、操作時間を確認する。終了後の操作で記録が増えないことを確認する。
9. 終了時の針は動かず、Certainでは中央にコーラ、Uncertainでは針が指す側にコーラ、反対側にスプライトが表示されることを確認する。
10. ロゴ表示から約1秒後に共通のコーラ獲得ポップアップが表示され、その待機中の操作が反映されないことを確認する。
11. 小さい画面でも長い報酬説明、ロゴ、結果の文章と画像を確認する。`?condition=wrong` は開始できないことを確認する。
12. デバッグの数値とその余白が表示されず、拡大したルーレット・説明・開始ボタンが画面内に収まることを確認する。全条件を同じ端末・向きで比較する。

## 記録
完了時に共通形式でコンソールへ出力します。`save_test=1`では、テスト参加者の準備後にSupabaseへも保存します。

- `condition`：`shake_certain` / `touch_certain` / `shake_uncertain` / `touch_uncertain`
- `inputType`：`shake` / `touch`
- `rewardCertainty`：`certain` / `uncertain`
- `reward`：`Cola`
- `gestureCount`：有効入力回数。操作方法を共通化するため従来の `shakeCount` から変更
- `interactionTimeMs`：最初から最後の有効入力まで。終了待ちの3秒を含まず、入力1回では0ms
- `completed`：完了時に `true`
- `firstGestureLatencyMs`：入力受付開始から最初の有効入力までのms。許可待ち・開始登録待ちは含まない
- `cumulativeAngleDeg`：描画ごとに実際に加算した回転量の累積（度）。360度で折り返さない

### 分析用の追加記録
画面のデバッグ欄はCSSで非表示にしています。内部の計算と既存の完了ログは維持しています。
追加記録は `window.experimentData` に保持し、終了時に `Experiment time series:` に続けてJSON文字列をコンソールへ出力します。
コンソール・メモリだけのデータは再読み込みやタブ終了で失われるため、その前にJSONを取り出してください。
保存テストでは、終了時に確定したJSONをIndexedDBへ一時保存してから送信します。操作途中のログの永続化は行いません。
コンソールで `JSON.stringify(window.experimentData)` を実行すると、同じ形式で取り出せます。

時刻は最初の有効操作を0とするミリ秒です。記録範囲は最初の有効操作からゲーム終了までです。
終了後のロゴ表示待機・ポップアップ表示中は記録しません。

| 項目 | 内容 | 頻度 |
| --- | --- | --- |
| `summary` | 従来の7項目と初回操作待ち時間・累積回転角度 | 終了時 |
| `finishedAtMs` | 最初の有効操作から終了判定まで。無操作待ち時間を含む | 終了時 |
| `gestureEvents` | 操作時刻・累積回数・角速度加算前後（度/秒） | 有効操作ごと |
| `stateSamples` | 時刻・回数・角度と累積回転角度（度）・角速度（度/秒）・Motion level・最終操作からの経過時間・各入力/動きの最終時刻・操作時間 | 原則200ms間隔、有効操作直後、終了直前 |
| `motionSamples` | Shakeの重力込み加速度3軸・直前イベントからの3軸差分・差分の大きさ（すべてm/s²） | 操作中のセンサーイベントごと |

`stateSamples.source` は `interval` / `gesture` / `finish` です。終了直前の角速度は終了処理で0にする前の値です。
`lastGestureTimeMs` / `lastShakeTimeMs` / `lastTapTimeMs` / `lastMovementTimeMs` は最初の有効操作からの相対時刻です。
該当する操作がない場合は `null` です。
Touchはセンサーを取得しないため `motionSamples` は空配列、状態記録の `motionLevel` は `null` になります。
センサーの記録頻度はブラウザのイベント頻度に従います。200msの状態記録も実際の時刻を保存し、等間隔を保証するものではありません。
`motionLevel` は加速度の差分の大きさであり、端末の速度ではありません。
詳細JSONは`schemaVersion: 2`です。追加2項目以外の定義・単位・記録頻度は維持しています。

ローカル検証の実行方法は[tests/README.md](tests/README.md)を参照してください。

## 将来
質問紙、終了ページは未実装です。サーバー側のブロック割当はSTEP 3のSQLで用意し、STEP 5の仮画面からテスト用の入口RPCを通して検証できます。本実験への切替は行っていません。
