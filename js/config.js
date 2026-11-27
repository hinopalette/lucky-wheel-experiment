"use strict";

// 開発・動作確認用の条件切替
const CONDITIONS = {
  s_c: { id: "shake_certain", inputType: "shake", rewardCertainty: "certain" },
  t_c: { id: "touch_certain", inputType: "touch", rewardCertainty: "certain" },
  s_uc: { id: "shake_uncertain", inputType: "shake", rewardCertainty: "uncertain" },
  t_uc: { id: "touch_uncertain", inputType: "touch", rewardCertainty: "uncertain" }
};

const conditionCode =
  new URLSearchParams(window.location.search).get("condition") ?? "s_c";

const condition = Object.prototype.hasOwnProperty.call(CONDITIONS, conditionCode)
  ? CONDITIONS[conditionCode]
  : null;

// ==================================
// 設定
// ==================================

// Shake検出感度：従来の60%
const SHAKE_THRESHOLD = 5.4;

// Shakeの連続検出を抑制
const SHAKE_COOLDOWN = 220;

// TouchもShakeと同じ受付間隔にする
const TAP_COOLDOWN = SHAKE_COOLDOWN;

// 終了判定
const INACTIVITY_MS = 3000;
const MOVEMENT_THRESHOLD = 3;

// ==================================
// 新しい慣性回転パラメータ
// ==================================

// Shake1回で追加する角速度（度/秒）
const ANGULAR_IMPULSE = 540;

// 最大角速度（度/秒）
const MAX_ANGULAR_VELOCITY = 1080;

// 摩擦による減速係数（1/秒）
// 約2〜3秒で十分低速になる設定
const FRICTION = 2.2;

// この速度以下になったら停止
const STOP_VELOCITY = 3;

// 終了時のロゴ表示から結果ポップアップまでの待機時間
const REWARD_REVEAL_DELAY_MS = 1000;
