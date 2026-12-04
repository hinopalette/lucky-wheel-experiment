// ==================================
// 状態
// ==================================

let gameState = "idle";

let gestureCount = 0;

let firstGestureTime = null;
let lastGestureTime = null;
let inputReadyTime = null;
let firstGestureLatencyMs = null;

let lastShakeTime = -Infinity;
let lastTapTime = -Infinity;
let lastMovementTime = -Infinity;

let lastAcceleration = null;

// 針の回転角度
let currentAngle = 0;
let cumulativeAngleDeg = 0;

// 現在の角速度（度/秒）
let angularVelocity = 0;

let lastFrameTime = null;
let motionLevel = 0;

let checkTimer = null;
let debugTimer = null;
let animationFrame = null;

// 最初の有効操作から終了までの分析用データ
const gestureEvents = [];
const stateSamples = [];
const motionSamples = [];


// ==================================
// DOM
// ==================================

const pointer =
  document.getElementById("pointer");

const status =
  document.getElementById("status");

const startButton =
  document.getElementById("startButton");

const resultModal =
  document.getElementById("resultModal");

const rewardCard = document.getElementById("rewardCard");
const continueFromReward = document.getElementById("continueFromReward");
const gameApp = document.getElementById("gameApp");

let rewardPointer = null;
let rewardTap = false;

function enableRewardContinue() {
  if (resultModal.classList.contains("visible")) continueFromReward.disabled = false;
}

resultModal.addEventListener("animationend", event => {
  if (event.animationName === "reward-pop") enableRewardContinue();
});
resultModal.addEventListener("animationcancel", event => {
  if (event.animationName === "reward-pop") enableRewardContinue();
});
resultModal.addEventListener("pointerdown", event => {
  rewardTap = false;
  rewardPointer = !continueFromReward.disabled && event.isPrimary && event.button === 0
    ? event.pointerId : null;
});
resultModal.addEventListener("pointerup", event => {
  rewardTap = rewardPointer !== null && rewardPointer === event.pointerId;
  rewardPointer = null;
});
resultModal.addEventListener("pointercancel", () => {
  rewardPointer = null;
  rewardTap = false;
});
resultModal.addEventListener("click", event => {
  const activatedButton = event.target === continueFromReward && event.detail === 0;
  const canContinue = !continueFromReward.disabled && (rewardTap || activatedButton);
  rewardTap = false;
  if (!canContinue) return;

  continueFromReward.disabled = true;
  resultModal.classList.remove("visible");
  gameApp.inert = false;
  window.SaveTest?.onRewardDismissed();
});

const debug =
  document.getElementById("debug");

const wheelArea =
  document.querySelector(".wheel-area");


// ==================================
// ライト生成
// ==================================

const lights =
  document.getElementById("lights");

for (let i = 0; i < 16; i++) {
  const angle = i * Math.PI / 8;

  const circle = document.createElementNS(
    "http://www.w3.org/2000/svg",
    "circle"
  );

  circle.setAttribute(
    "cx",
    150 + 103 * Math.sin(angle)
  );

  circle.setAttribute(
    "cy",
    137 - 103 * Math.cos(angle)
  );

  circle.setAttribute("r", "5.2");
  circle.setAttribute("fill", "#fff5c0");

  lights.appendChild(circle);
}


// ==================================
// 針の表示
// ==================================

function setPointerAngle(angle) {
  pointer.setAttribute(
    "transform",
    `rotate(${angle} 150 145)`
  );
}


// ==================================
// 慣性回転アニメーション
// ==================================

function animatePointer(timestamp) {

  if (lastFrameTime === null) {
    lastFrameTime = timestamp;
  }

  // フレーム間隔を秒に変換
  const dt = Math.min(
    (timestamp - lastFrameTime) / 1000,
    0.05
  );

  lastFrameTime = timestamp;

  if (angularVelocity > 0) {

    // 指数関数的に減速
    const decay = Math.exp(-FRICTION * dt);

    const newVelocity =
      angularVelocity * decay;

    // フレーム内の回転角を計算
    const angleStep =
      (angularVelocity - newVelocity) /
      FRICTION;

    cumulativeAngleDeg += angleStep;
    currentAngle =
      (currentAngle + angleStep) % 360;

    angularVelocity = newVelocity;

    if (angularVelocity < STOP_VELOCITY) {
      angularVelocity = 0;
    }

    setPointerAngle(currentAngle);
  }

  if (gameState !== "finished") {
    animationFrame =
      requestAnimationFrame(animatePointer);
  }
}


// ==================================
// デバッグ表示
// ==================================

function updateDebug() {

  const now = performance.now();

  const elapsed =
    lastGestureTime === null
      ? "--"
      : Math.round(now - lastGestureTime);

  const duration =
    firstGestureTime === null
      ? "--"
      : Math.round(
          lastGestureTime - firstGestureTime
        );

  debug.innerHTML =
    (condition.inputType === "shake" ? "Shake count: " : "Tap count: ") +
      gestureCount + "<br>" +
    "Motion level: " +
      motionLevel.toFixed(2) + "<br>" +
    "Angular velocity: " +
      angularVelocity.toFixed(1) +
      " deg/s<br>" +
    (condition.inputType === "shake" ? "Last shake: " : "Last tap: ") +
      elapsed + " ms ago<br>" +
    "Interaction time: " + duration + " ms";
}

// ==================================
// 分析用の状態記録（時刻は最初の有効操作からのms）
// ==================================

function recordStateSample(now, source) {
  if (gameState !== "playing") {
    return;
  }

  stateSamples.push({
    timeMs: now - firstGestureTime,
    source: source,
    gestureCount: gestureCount,
    angleDeg: currentAngle,
    cumulativeAngleDeg: cumulativeAngleDeg,
    angularVelocityDegPerSec: angularVelocity,
    motionLevel: condition.inputType === "shake" ? motionLevel : null,
    sinceLastGestureMs: now - lastGestureTime,
    lastGestureTimeMs: lastGestureTime - firstGestureTime,
    lastShakeTimeMs: Number.isFinite(lastShakeTime)
      ? lastShakeTime - firstGestureTime : null,
    lastTapTimeMs: Number.isFinite(lastTapTime)
      ? lastTapTime - firstGestureTime : null,
    lastMovementTimeMs: Number.isFinite(lastMovementTime)
      ? lastMovementTime - firstGestureTime : null,
    interactionTimeMs: lastGestureTime - firstGestureTime
  });
}


const gestureGlow = document.getElementById("gestureGlow");
const gestureRipple = document.getElementById("gestureRipple");
const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
let glowAnimation;
let rippleAnimation;

function playGestureFeedback() {
  if (!gestureGlow?.animate || !gestureRipple?.animate) return;

  if (!glowAnimation) {
    glowAnimation = gestureGlow.animate([{ opacity: 0.55 }, { opacity: 0 }], {
      duration: 120, easing: "ease-out"
    });
  } else {
    glowAnimation.currentTime = 0;
    glowAnimation.play();
  }

  if (reducedMotion?.matches) {
    rippleAnimation?.cancel();
  } else if (!rippleAnimation) {
    rippleAnimation = gestureRipple.animate([
      { transform: "scale(1)", opacity: 0.6 },
      { transform: "scale(1.18)", opacity: 0 }
    ], { duration: 200, easing: "ease-out" });
  } else {
    rippleAnimation.currentTime = 0;
    rippleAnimation.play();
  }
}

// ==================================
// ShakeとTouchに共通の有効入力登録
// ==================================

function registerGesture(now) {

  if (gameState !== "ready" && gameState !== "playing") {
    return;
  }

  if (gameState === "ready") {
    gameState = "playing";
    firstGestureTime = now;
    firstGestureLatencyMs = now - inputReadyTime;
  }

  lastGestureTime = now;
  gestureCount++;

  const velocityBefore = angularVelocity;

  // 有効入力ごとに一定の角速度を加算
  angularVelocity = Math.min(
    angularVelocity + ANGULAR_IMPULSE,
    MAX_ANGULAR_VELOCITY
  );

  status.textContent =
    "ルーレット回転中！";

  gestureEvents.push({
    timeMs: now - firstGestureTime,
    gestureCount: gestureCount,
    angularVelocityBeforeDegPerSec: velocityBefore,
    angularVelocityAfterDegPerSec: angularVelocity
  });
  recordStateSample(now, "gesture");

  updateDebug();
  playGestureFeedback();
}


// ==================================
// 終了判定
// ==================================

function checkInactivity() {

  if (gameState !== "playing") {
    return;
  }

  const now = performance.now();

  const sinceGesture =
    now - lastGestureTime;

  const sinceMovement =
    now - lastMovementTime;

  if (
    sinceGesture >= INACTIVITY_MS &&
    (condition.inputType === "touch" || sinceMovement >= INACTIVITY_MS)
  ) {
    finishGame();
  }
}


// ==================================
// 終了角度に応じた報酬ロゴの表示
// ==================================

function showRewardLogos(finalAngle) {
  const cokeLogo = document.getElementById("cokeLogo");
  if (condition.rewardCertainty === "uncertain") {
    // 針は上向きが0度で時計回り。0度は右、180度は左に含める。
    const angle = ((finalAngle % 360) + 360) % 360;
    const pointsRight = angle < 180;

    cokeLogo.setAttribute("x", pointsRight ? "159" : "77");
    document.getElementById("spriteLogo").setAttribute(
      "x", pointsRight ? "77" : "159"
    );
    document.getElementById("spriteLogo").setAttribute("visibility", "visible");
  } else {
    // 中央の針と重なってもロゴが見えるよう、単独表示では大きくする。
    cokeLogo.setAttribute("x", "71.6");
    cokeLogo.setAttribute("y", "110.4");
    cokeLogo.setAttribute("width", "156.8");
    cokeLogo.setAttribute("height", "53.2");
  }

  document.getElementById("rewardLogos").setAttribute("visibility", "visible");
}


// ==================================
// ゲーム終了
// ==================================

function finishGame() {

  if (gameState !== "playing") {
    return;
  }

  const finishedAt = performance.now();
  const clientGameCompletedAt = new Date().toISOString();
  // 終了処理で角速度を0にする前の状態を残す。
  recordStateSample(finishedAt, "finish");
  gameState = "finished";
  glowAnimation?.cancel();
  rippleAnimation?.cancel();

  clearInterval(checkTimer);
  clearInterval(debugTimer);

  window.removeEventListener(
    "devicemotion",
    handleMotion
  );
  wheelArea.removeEventListener("click", handleTap);

  if (animationFrame !== null) {
    cancelAnimationFrame(animationFrame);
    animationFrame = null;
  }

  // 終了時に残っている角速度を停止
  angularVelocity = 0;

  // 針の最終位置は自然な角度のまま保持
  setPointerAngle(currentAngle);

  showRewardLogos(currentAngle);

  // 中央寄せの位置が変わらないよう、表示領域を残して文字だけ隠す。
  status.style.visibility = "hidden";
  startButton.style.display = "none";

  updateDebug();

  const record = {
    condition: condition.id,
    inputType: condition.inputType,
    rewardCertainty: condition.rewardCertainty,
    reward: "Cola",
    gestureCount: gestureCount,
    interactionTimeMs:
      lastGestureTime - firstGestureTime,
    completed: true
  };
  record.firstGestureLatencyMs = firstGestureLatencyMs;
  record.cumulativeAngleDeg = cumulativeAngleDeg;

  console.log(
    "Experiment record:",
    record
  );

  const scheduleResult = () => {
    setTimeout(() => {
      resultModal.classList.add("reward-reveal");
      resultModal.classList.add("visible");
      gameApp.inert = true;
      resultModal.focus();
      if (reducedMotion?.matches) {
        enableRewardContinue();
      } else {
        // アニメーションイベントが届かない場合も案内から先に進めるようにする。
        setTimeout(() => {
          const animation = rewardCard.getAnimations?.()
            .find(item => item.animationName === "reward-pop");
          if (!animation || animation.playState === "finished") enableRewardContinue();
        }, 650);
      }
    }, REWARD_REVEAL_DELAY_MS);
  };
  if (condition.rewardCertainty === "certain") {
    // ロゴが描画されるフレームを挟んでから、表示時間を計り始める。
    requestAnimationFrame(() => requestAnimationFrame(scheduleResult));
  } else {
    scheduleResult();
  }

  // ブラウザ内に保持する。再読み込みやタブ終了で消えるため、事前に取り出す。
  window.experimentData = {
    schemaVersion: 2,
    timeOrigin: "first_valid_gesture",
    nominalStateIntervalMs: 200,
    units: {
      time: "ms",
      angle: "deg",
      angularVelocity: "deg/s",
      acceleration: "m/s^2",
      accelerationDifference: "m/s^2",
      motionLevel: "m/s^2"
    },
    summary: record,
    finishedAtMs: finishedAt - firstGestureTime,
    gestureEvents: gestureEvents,
    stateSamples: stateSamples,
    motionSamples: motionSamples
  };
  console.log("Experiment time series:", JSON.stringify(window.experimentData));

  if (window.SaveTest?.enabled) {
    window.SaveTest.captureFinishedGame(window.experimentData, clientGameCompletedAt);
  }

}
