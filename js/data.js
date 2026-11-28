"use strict";

window.TestData = (() => {
  let databasePromise = null;
  let sendPromise = null;
  let lastEnvelope = null;

  function open() {
    if (!databasePromise) {
      databasePromise = new Promise((resolve, reject) => {
        const databaseName = window.ResearchConsentEnabled ? "lucky-wheel-research-consent-data" : "lucky-wheel-test-data";
        const request = indexedDB.open(`${databaseName}-${window.SaveTestConfig.projectRef}`, 2);
        request.onupgradeneeded = () => {
          const database = request.result;
          if (!database.objectStoreNames.contains("pendingGames")) {
            const store = database.createObjectStore("pendingGames", { keyPath: "submissionId" });
            store.createIndex("participantId", "participantId", { unique: true });
          }
          if (!database.objectStoreNames.contains("saveReceipts")) {
            database.createObjectStore("saveReceipts", { keyPath: "participantId" });
          }
        };
        request.onsuccess = () => {
          const database = request.result;
          database.onversionchange = () => { database.close(); databasePromise = null; };
          resolve(database);
        };
        request.onerror = () => reject(new Error("IndexedDBを開けません。ブラウザの保存設定を確認してください。"));
        request.onblocked = () => reject(new Error("別タブの保存処理が残っています。別タブを閉じて再読み込みしてください。"));
      }).catch(error => { databasePromise = null; throw error; });
    }
    return databasePromise;
  }

  async function transaction(mode, operation, storeName = "pendingGames") {
    const database = await open();
    return new Promise((resolve, reject) => {
      const tx = database.transaction(storeName, mode);
      let result;
      tx.oncomplete = () => resolve(result);
      tx.onabort = tx.onerror = () => reject(new Error("IndexedDBへの保存・読取に失敗しました。画面を閉じずに再試行してください。"));
      try {
        const request = operation(tx.objectStore(storeName));
        request.onsuccess = () => { result = request.result; };
      } catch (error) {
        tx.abort();
        reject(error);
      }
    });
  }

  function listPending() {
    return transaction("readonly", store => store.getAll());
  }

  function getReceipt(participantId) {
    return transaction("readonly", store => store.get(participantId), "saveReceipts");
  }

  async function checkStorage() {
    // ゲーム開始前に書込み可能か確認する。研究データは書かない。
    const probe = { submissionId: "storage-probe", participantId: "storage-probe" };
    await transaction("readwrite", store => {
      store.put(probe);
      return store.delete(probe.submissionId);
    });
  }

  function createEnvelope(rawData, participant, completedAt) {
    // 時系列配列から独立したコピーを作り、再送時も同じ内容を使う。
    const rawJson = JSON.stringify(rawData);
    return {
      submissionId: crypto.randomUUID(),
      participantId: participant.participant_id,
      conditionCode: participant.condition_code,
      rawBytes: new Blob([rawJson]).size,
      parameters: {
        p_submission_id: null,
        p_raw_data: JSON.parse(rawJson),
        p_app_version: participant.app_version,
        p_client_game_completed_at: completedAt,
        p_client_upload_started_at: null
      }
    };
  }

  async function persist(envelope) {
    envelope.parameters.p_submission_id = envelope.submissionId;
    const existing = await transaction("readonly", store => store.get(envelope.submissionId));
    if (existing) return existing;
    // addを使い、別の確定済みログを上書きしない。
    await transaction("readwrite", store => store.add(envelope));
    return envelope;
  }

  async function requestSave(envelope) {
    const user = await window.TestSession.getUser();
    if (!user || user.id !== envelope.participantId) {
      throw new Error("保存データの参加者と認証情報が一致しません。データは保持しています。");
    }
    const started = performance.now();
    const receipt = await window.TestConnection.rpc("submit_game", envelope.parameters);
    const durationMs = performance.now() - started;
    if (receipt?.saved !== true || receipt.submission_id !== envelope.submissionId) {
      throw new Error("サーバーの保存確認が得られませんでした。データは保持しています。");
    }
    return { receipt, durationMs, rawBytes: envelope.rawBytes, savedAt: new Date().toISOString() };
  }

  async function finalizeLocalSave(envelope, result) {
    const database = await open();
    await new Promise((resolve, reject) => {
      const tx = database.transaction(["pendingGames", "saveReceipts"], "readwrite");
      tx.oncomplete = resolve;
      tx.onabort = tx.onerror = () => reject(new Error("保存確認情報を保持できませんでした。"));
      try {
        // 詳細ログは削除し、容量と通信時間の小さな確認記録だけを残す。
        tx.objectStore("saveReceipts").put({
          participantId: envelope.participantId,
          submissionId: envelope.submissionId,
          rawBytes: result.rawBytes,
          durationMs: result.durationMs,
          savedAt: result.savedAt,
          receivedAt: result.receipt.received_at
        });
        tx.objectStore("pendingGames").delete(envelope.submissionId);
      } catch (error) {
        tx.abort();
        reject(error);
      }
    });
  }

  function send(submissionId) {
    if (sendPromise) return sendPromise;
    sendPromise = (async () => {
      let envelope = await transaction("readonly", store => store.get(submissionId));
      if (!envelope) throw new Error("送信対象の一時保存データが見つかりません。");
      if (!envelope.parameters.p_client_upload_started_at) {
        envelope.parameters.p_client_upload_started_at = new Date().toISOString();
        // 送信開始時刻も、ネットワーク要求前に永続化する。
        await transaction("readwrite", store => store.put(envelope));
      }
      const result = await requestSave(envelope);
      lastEnvelope = envelope;
      try {
        await finalizeLocalSave(envelope, result);
      } catch {
        return { ...result, localDeleted: false };
      }
      return { ...result, localDeleted: true };
    })().finally(() => { sendPromise = null; });
    return sendPromise;
  }

  async function verifyDuplicate() {
    if (sendPromise || !lastEnvelope) throw new Error("再送確認できる保存済みデータがありません。");
    sendPromise = requestSave(lastEnvelope).finally(() => { sendPromise = null; });
    return sendPromise;
  }

  return { open, listPending, getReceipt, checkStorage, createEnvelope, persist, send, verifyDuplicate };
})();
