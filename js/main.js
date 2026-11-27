// ==================================
// 開始
// ==================================

async function startGame() {

  if (!condition || gameState !== "idle" || startButton.disabled) {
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

    if (condition.inputType === "shake") {
      window.addEventListener("devicemotion", handleMotion);
    } else {
      wheelArea.addEventListener("click", handleTap);
    }

    gameState = "ready";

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
      updateDebug,
      200
    );

  } catch (error) {

    status.textContent =
      "開始できません: " + error.message;

    startButton.disabled = false;
  }
}

if (!condition) {
  status.textContent =
    "指定された条件は未対応です。URLのconditionにs_cまたはt_cを指定してください。";
  startButton.disabled = true;
} else {
  if (condition.inputType === "touch") {
    document.getElementById("inputInstruction").textContent =
      "ルーレットをタップして";
    startButton.textContent = "ゲームを開始";
    wheelArea.classList.add("touch-input");
    updateDebug();
  }

  startButton.addEventListener("click", startGame);
}
