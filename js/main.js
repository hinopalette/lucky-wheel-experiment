// ==================================
// 開始
// ==================================

async function startGame() {

  if (!condition || gameState !== "idle" || startButton.disabled) {
    return;
  }

  if (window.ConnectedGameEnabled && !window.SaveTest?.ready) {
    return;
  }

  if (condition.inputType === "shake") {
    if (!window.isSecureContext) {
      status.textContent =
        "HTTPS環境で開いてください。";
      return;
    }

    if (!("DeviceMotionEvent" in window)) {
      status.textContent =
        "モーションセンサー非対応です。";
      return;
    }
  }

  startButton.disabled = true;

  try {

    if (
      condition.inputType === "shake" &&
      typeof DeviceMotionEvent
        .requestPermission === "function"
    ) {
      const permission =
        await DeviceMotionEvent.requestPermission();

      if (permission !== "granted") {
        throw new Error(
          "センサーの許可がありません。"+
          "ブラウザを終了し、再度URLを開き直してください。"+
          "モーションセンサー使用のポップアップが出てきたら「許可」を押してください。"
        );
      }
    }

    // センサー許可はクリック直後に要求し、その後にサーバーへ開始登録する。
    if (window.SaveTest?.enabled) {
      await window.SaveTest.beginGame();
    }

    inputReadyTime = performance.now();
    if (condition.inputType === "shake") {
      window.addEventListener("devicemotion", handleMotion);
    } else {
      wheelArea.addEventListener("click", handleTap);
    }

    gameState = "ready";
    window.SaveTest?.onGameReady();

    status.textContent = condition.inputType === "shake"
      ? "準備完了！iPhoneを振ってください。"
      : "準備完了！ルーレットをタップしてください。";

    startButton.style.display = "none";

    lastFrameTime = null;

    animationFrame =
      requestAnimationFrame(
        animatePointer
      );

    checkTimer = setInterval(
      checkInactivity,
      100
    );

    debugTimer = setInterval(
      () => {
        updateDebug();
        recordStateSample(performance.now(), "interval");
      },
      200
    );

  } catch (error) {

    status.textContent =
      "開始できません: " + error.message;

    startButton.disabled = window.SaveTest?.enabled ? !window.SaveTest.ready : false;
  }
}

function renderCondition() {
  if (!condition) {
    status.textContent =
      "指定された条件は未対応です。URLのconditionにs_c、t_c、s_uc、t_ucのいずれかを指定してください。";
    startButton.disabled = true;
  } else {
    // 報酬の説明と背景は、操作方法から独立して切り替える。
    document.getElementById("rewardInstruction").innerHTML =
      condition.rewardCertainty === "certain"
        ? "無料でコーラを獲得できます！"
        : "無料でコーラかスプライトのどちらかを<br>獲得できます！";

    if (condition.rewardCertainty === "uncertain") {
      document.getElementById("wheelBackground").setAttribute(
        "fill", "url(#uncertainBackground)"
      );
    }

    if (condition.inputType === "touch") {
      document.getElementById("inputInstruction").textContent =
        "タップして";
      startButton.textContent = "ゲームを開始";
      wheelArea.classList.add("touch-input");
      updateDebug();
    }

  }
}

if (window.ParticipantFlowEnabled) {
  // 割当取得前に既定条件の説明や背景を見せない。
  document.getElementById("gameApp").hidden = true;
} else {
  document.getElementById("gameApp").hidden = false;
  renderCondition();
}
if (condition || window.ParticipantFlowEnabled) startButton.addEventListener("click", startGame);

// 保存テスト用スクリプトの読み込みが遅くても、未登録のまま開始させない。
if (window.ConnectedGameEnabled) startButton.disabled = true;
