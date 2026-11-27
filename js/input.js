// ==================================
// センサー処理
// ==================================

function handleMotion(event) {

  if (
    condition?.inputType !== "shake" ||
    (gameState !== "ready" && gameState !== "playing")
  ) {
    return;
  }

  const a =
    event.accelerationIncludingGravity;

  if (
    !a ||
    a.x === null ||
    a.y === null ||
    a.z === null
  ) {
    return;
  }

  const current = {
    x: a.x,
    y: a.y,
    z: a.z
  };

  if (lastAcceleration === null) {
    lastAcceleration = current;
    return;
  }

  const dx = current.x - lastAcceleration.x;
  const dy = current.y - lastAcceleration.y;
  const dz = current.z - lastAcceleration.z;

  const delta = Math.sqrt(
    dx * dx +
    dy * dy +
    dz * dz
  );

  motionLevel = delta;
  lastAcceleration = current;

  const now = performance.now();

  // 小さな動きも終了判定に使用
  if (delta >= MOVEMENT_THRESHOLD) {
    lastMovementTime = now;
  }

  // Shake検出
  if (
    delta >= SHAKE_THRESHOLD &&
    now - lastShakeTime >= SHAKE_COOLDOWN
  ) {
    lastShakeTime = now;
    registerGesture(now);
  }

  // 最初の有効Shakeを含め、操作中の全センサーイベントを記録する。
  if (gameState === "playing") {
    motionSamples.push({
      timeMs: now - firstGestureTime,
      accelerationIncludingGravity: current,
      accelerationDifference: { x: dx, y: dy, z: dz },
      motionLevel: delta
    });
  }
}

// clickだけを使用し、タッチイベントとの二重登録を防ぐ。
// 長押し中に入力を繰り返すタイマーは設けない。
function handleTap(event) {
  if (
    condition?.inputType !== "touch" ||
    (gameState !== "ready" && gameState !== "playing") ||
    event.button !== 0
  ) {
    return;
  }

  const now = performance.now();
  if (now - lastTapTime < TAP_COOLDOWN) {
    return;
  }

  lastTapTime = now;
  registerGesture(now);
}
