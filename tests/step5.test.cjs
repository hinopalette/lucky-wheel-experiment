// 外部通信なし。共有ハーネスと実際のSQLで参加開始→ゲーム→進捗を確認する。
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {dependency,read,page,play,until,lockManager} = require('./step4.test.cjs');
const {PGlite} = dependency('@electric-sql/pglite');
const {IDBFactory} = dependency('fake-indexeddb');

async function testLive(db, browser) {
  const opts = {live:true};
  const legacy = page('t_c', browser(), {...opts,entry:true,search:'?save_test=1&condition=t_c'});
  assert.equal(legacy.window.redirected,'research-consent.html');
  assert.equal(legacy.window.SaveTestEnabled,false);
  await legacy.close();

  const unopened = browser();
  const oldGame = page('t_c', unopened, {...opts,search:'?save_test=1&condition=t_c'});
  await until(()=>oldGame.window.redirected === 'research-consent.html');
  assert.equal(oldGame.run('condition'), null);
  assert.equal(oldGame.node('startButton').disabled, true);
  await oldGame.close();

  const preview = page('t_c', unopened, {...opts,instructions:true,search:'?preview=1&condition=t_c'});
  await until(()=>preview.window.redirected === 'research-consent.html');
  assert.equal(preview.node('gameInstructionsContent').hidden, true);
  await preview.close();

  const sharedServer = browser();
  const sharedIDB = new IDBFactory();
  const heldLocks = [];
  const locks = {request: async (key, options, callback) => {
    heldLocks.push(key);
    return callback({name:key});
  }};
  const testPage = page('t_c',sharedServer,{reward:true,indexedDB:sharedIDB,locks});
  const testAuth = await testPage.window.TestSession.signIn();
  const oldStoragePage = page('t_c',sharedServer,{researchEntry:true,indexedDB:sharedIDB,locks});
  const dummy = {submissionId:'legacy-test',participantId:testAuth.id,parameters:{}};
  await oldStoragePage.window.TestData.persist(dummy);
  const liveStoragePage = page('t_c',sharedServer,{...opts,researchEntry:true,indexedDB:sharedIDB,locks});
  assert.equal(await liveStoragePage.window.TestSession.getUser(),null);
  assert.equal((await oldStoragePage.window.TestData.listPending()).length,1);
  assert.equal((await liveStoragePage.window.TestData.listPending()).length,0);
  const testLock = oldStoragePage.window.TestSession.lockPage(async()=>{});
  const liveLock = liveStoragePage.window.TestSession.lockPage(async()=>{});
  assert.equal(new Set(heldLocks).size,2);
  await oldStoragePage.close();
  await liveStoragePage.close();
  await testPage.close();
  await Promise.all([testLock,liveLock]);

  const settings = (await db.query('select * from experiment_private.experiment_settings')).rows[0];
  assert.equal(settings.run_mode,'live');
  assert.equal(settings.enrollment_open,false);
  assert.equal(settings.app_version,'gradthesis-live-v1');
  const closed = page('t_c', unopened, {...opts, researchEntry:true});
  await closed.window.TestSession.signIn();
  await assert.rejects(closed.window.TestSession.enrollResearch('crowdworks'),/Enrollment is closed/);
  await closed.close();
  await db.exec("update experiment_private.experiment_settings set enrollment_open=true where id");
  const counts = {};
  for (let index = 0; index < 8; index++) {
    const source = index % 2 ? 'snowball' : 'crowdworks';
    const server = browser();
    const indexedDB = new IDBFactory();
    const entry = page('t_c',server,{...opts,researchEntry:true,indexedDB,search:`?source=${source}&condition=t_c`});
    await entry.window.TestSession.signIn();
    const assigned = await entry.window.TestSession.enrollResearch(source);
    const uid = assigned.participant_id;
    const code = assigned.condition_code;
    counts[code]=(counts[code]??0)+1;
    assert.equal(assigned.recruitment_source,source);
    const repeat = await entry.window.TestSession.enrollResearch(source === 'snowball' ? 'crowdworks' : 'snowball');
    assert.equal(repeat.condition_code, code);
    assert.equal(repeat.recruitment_source,source);
    await assert.rejects(entry.window.TestConnection.rpc('get_my_reward_code'), /unavailable/);
    await entry.close();

    const gameOpts = {...opts,indexedDB,search:'?condition=wrong&save_test=1&preview=1'};
    const game = page('t_c',server,gameOpts);
    await until(()=>game.window.SaveTest.ready);
    assert.equal(game.run('conditionCode'),code);
    // 最初の1件は送信に失敗させ、再読み込み後に同じデータを再送する。
    if (index === 0) server.fail = 'before';
    await play(game,code);
    const goal = index === 0 ? '保存失敗' : '保存成功';
    await until(()=>game.node('saveTestHeading').textContent.includes(goal));
    await game.close();
    const resumed = page('t_c',server,gameOpts);
    if (index === 0) {
      await until(()=>resumed.node('saveTestHeading').textContent.includes('未送信'));
      const forged = JSON.parse(JSON.stringify(server.requests[0]));
      forged.p_raw_data.summary.condition = 'wrong';
      server.fail = null;
      await assert.rejects(resumed.window.TestConnection.rpc('submit_game',forged), /condition/i);
      await resumed.node('questionnaireRetry').emit('click');
      assert.deepEqual(server.requests[0],server.requests.at(-1));
    }
    await until(()=>!resumed.node('questionnaireButton').disabled);
    assert.equal(resumed.node('startButton').disabled,true);
    assert.equal((await resumed.window.TestConnection.rpc('begin_game')).may_start,false);
    assert.equal(resumed.node('resultModal').classList.contains('visible'),false);
    await resumed.node('questionnaireButton').emit('click');
    const survey = new URL(resumed.window.redirected);
    assert.equal(survey.origin + survey.pathname,'https://utokyoeducation.qualtrics.com/jfe/form/SV_4IqyZUU7iZdBKVE');
    assert.equal(survey.searchParams.get('recruitment_source'),source);
    assert.equal(survey.searchParams.get('participant_id'),uid);
    assert.equal(survey.searchParams.get('condition'),code);
    if (source === 'crowdworks') {
      const reward = await resumed.window.TestConnection.rpc('get_my_reward_code');
      assert.equal(await resumed.window.TestConnection.rpc('get_my_reward_code'),reward);
      const row = await db.query('select participant_id from experiment_private.recruitment_reward_review where reward_code=$1',[reward]);
      assert.equal(row.rows[0].participant_id,uid);
    } else {
      await assert.rejects(resumed.window.TestConnection.rpc('get_my_reward_code'), /unavailable/);
    }
    await resumed.close();
  }
  assert.deepEqual(counts,{s_c:2,s_uc:2,t_c:2,t_uc:2});
  const physical = (await db.query('select count(*)::int as games, count(distinct condition_code)::int as conditions from public.game_records')).rows[0];
  assert.deepEqual(physical,{games:8,conditions:4});
  await assert.rejects(db.exec('set role authenticated; select * from public.participants'),/permission denied/);
  await db.exec('reset role');
  await assert.rejects(db.exec('set role authenticated; select * from experiment_private.reward_codes'),/permission denied/);
  await db.exec('reset role');
  console.log('PASS live fixture: closed enrollment, production routes, eight balanced assignments, tamper rejection, save/retry, no replay, private data, reward lookup and Qualtrics embedded data');
}

async function main() {
  const db = new PGlite();
  let queue = Promise.resolve();
  const serial = job => {
    const result = queue.then(job);
    queue = result.catch(()=>{});
    return result;
  };
  try {
    await db.exec(`create role anon nologin; create role authenticated nologin;
      create schema auth; create table auth.users(id uuid primary key,is_anonymous boolean,created_at timestamptz,updated_at timestamptz);
      create function auth.uid() returns uuid language sql stable as $$ select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid $$;
      grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;`);
    const live = process.argv.includes('--live');
    for (const file of ['migrations/202611280001_schema.sql','migrations/202611280002_rpc.sql']) {
      await db.exec(read(`supabase/${file}`));
    }
    if (!live) {
      for (const file of ['test_support/01_enroll_test_participant.sql','test_support/03_participant_flow.sql',
        'tests/07_participant_flow.sql','test_support/02_open_save_test.sql']) await db.exec(read(`supabase/${file}`));
      console.log('PASS SQL: eight-slot balance, registration retries, fixed progress, enrollment closed/live/ownership gates');
    }
    await db.exec(read('supabase/migrations/202611280003_participant_code.sql'));
    await db.exec(read('supabase/migrations/202612020001_recruitment_and_reward_codes.sql'));
    if (live) await db.exec(read('supabase/setup_live.sql'));

    const fields = {
      get_flow_test_progress:[],get_my_progress:[],begin_game:[],get_my_reward_code:[],
      enroll_research_participant:['p_consent_given','p_consent_version','p_recruitment_source'],
      enroll_flow_test_participant:['p_consent_given','p_consent_version'],
      enroll_test_participant:['p_consent_given','p_consent_version','p_condition_code'],
      submit_game:['p_submission_id','p_raw_data','p_app_version','p_client_game_completed_at','p_client_upload_started_at']
    };
    function browser() {
      const sessions = new Map(), clients = new Map();
      const server = {events:[],requests:[],fail:null,override:null,clients,sessions};
      server.createClient = (url,key,options) => {
        const storage = options.auth.storageKey;
        if (clients.has(storage)) return clients.get(storage);
        const client = {
          auth: {
            getSession:async()=>({data:{session:sessions.get(storage)??null},error:null}),
            signInAnonymously:async()=>{
              const user={id:crypto.randomUUID(),is_anonymous:true};
              await serial(()=>db.query('insert into auth.users(id,is_anonymous) values($1,true)',[user.id]));
              sessions.set(storage,{user}); server.events.push('signIn');
              return {data:{user},error:null};
            },
            signOut:async()=>{sessions.delete(storage);return {error:null};}
          },
          rpc(name,params) {return {abortSignal:()=>serial(async()=>{
            const uid=sessions.get(storage)?.user.id;
            server.events.push(name);
            if(name==='get_my_progress' && server.failProgress) throw new Error('simulated offline');
            if(name==='submit_game') {
              server.requests.push(JSON.parse(JSON.stringify(params)));
              if(server.fail==='before') throw new Error('simulated offline');
            }
            await db.exec('begin');
            try {
              await db.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:uid,role:'authenticated'})]);
              await db.exec('set local role authenticated');
              const keys=fields[name],values=keys.map(key=>key==='p_raw_data'?JSON.stringify(params[key]):params[key]);
              const result=await db.query(`select public.${name}(${keys.map((_,i)=>`$${i+1}`).join(',')}) as result`,values);
              await db.exec('commit');
              if(['enroll_flow_test_participant','enroll_research_participant'].includes(name) && server.failEnrollAfter) {
                server.failEnrollAfter=false;throw new Error('simulated enrollment response loss');
              }
              if(name==='begin_game' && server.failBeginAfter) {
                server.failBeginAfter=false;throw new Error('simulated begin response loss');
              }
              if(name==='submit_game' && server.fail==='after') {server.fail=null;throw new Error('simulated response loss');}
              return {data:server.override&&['get_flow_test_progress','get_my_progress'].includes(name)?server.override:result.rows[0].result,error:null};
            } catch(error) {await db.exec('rollback');throw error;}
          })};}
        };
        clients.set(storage,client);return client;
      };
      server.uid = () => [...sessions.values()][0]?.user.id;
      return server;
    }
    if (live) {
      await testLive(db, browser);
      return;
    }
    const openEntry = (server,opts={}) => page('wrong',server,{entry:true,...opts});
    const openGame = (server,opts={}) => page('wrong',server,{search:'?participant_flow=1&condition=wrong&save_test=1',...opts});
    const readyEntry = app => until(()=>!app.node('flowRefresh').disabled);
    const register = async app => {
      app.node('flowConsent').checked=true;
      await app.node('flowEnroll').emit('click');
      assert.equal(app.node('flowContinue').hidden,false,app.node('flowMessage').textContent);
    };

    // 独立した8ブラウザ。DBハーネスは単一接続なのでトランザクションを順番に実行する。
    const cohort = await Promise.all(Array.from({length:8},async(_,index)=>{
      const server=browser(),idb=new IDBFactory(),locks=lockManager();
      const app=openEntry(server,{indexedDB:idb,locks,search:'?condition=t_c&save_test=1'});
      await readyEntry(app);
      assert.equal(server.uid(),undefined);
      await app.node('flowEnroll').emit('click');
      assert.equal(server.uid(),undefined); // 確認チェックより前には認証しない。
      if(index===0) {
        server.failEnrollAfter=true;
        app.node('flowConsent').checked=true;
        await app.node('flowEnroll').emit('click');
        assert.equal(app.node('flowContinue').hidden,true);
        const retainedUid=server.uid();
        await app.node('flowRefresh').emit('click');
        assert.equal(app.node('flowContinue').hidden,false);
        assert.equal(server.uid(),retainedUid);
      } else await register(app);
      const uid=server.uid();
      const readCode = async () => (await serial(() => db.query(
        'select participant_code from public.participants where participant_id = $1',[uid]))).rows[0].participant_code;
      const participantCode = await readCode();
      await app.node('flowEnroll').emit('click');
      const progress=await app.window.TestSession.progress();
      assert.equal(progress.participant_id,uid);
      assert.equal(app.node('flowContinue').href,'index.html?participant_flow=1');
      await app.close();
      const reload=openEntry(server,{indexedDB:idb,locks});
      await readyEntry(reload);
      assert.equal(server.uid(),uid);
      assert.equal((await reload.window.TestSession.progress()).condition_code,progress.condition_code);
      assert.equal(await readCode(), participantCode);
      await reload.close();
      return {server,idb,locks,uid,code:progress.condition_code};
    }));
    const balance=await db.query('select condition_code,count(*)::int as n from public.participants group by condition_code');
    assert.equal(balance.rows.length,4);
    balance.rows.forEach(row=>assert.equal(row.n,2));
    assert.equal(new Set(cohort.map(value=>value.uid)).size,8);
    const codes = await db.query('select participant_code from public.participants order by participant_code');
    assert.deepEqual(codes.rows.map(row=>row.participant_code),
      Array.from({length:8},(_,index)=>`P000${index + 1}`));
    assert.equal((await db.query('select count(*)::int as n from experiment_private.allocation_slots where participant_id is not null')).rows[0].n,8);
    console.log('PASS eight browsers: consent before authentication, unique UUIDs and codes, 2 per condition, one slot per ID, reload restore');

    // 4条件をサーバー割当のまま実行。URLのwrong・save_test指定は影響しない。
    for(const code of ['s_c','t_c','s_uc','t_uc']) {
      const person=cohort.find(value=>value.code===code);
      const {server,idb,locks,uid}=person;
      const game=openGame(server,{indexedDB:idb,locks});
      assert.equal(game.run('condition'),null); // 割当取得前に既定条件を表示しない。
      await until(()=>game.window.SaveTest.ready);
      assert.equal(game.run('conditionCode'),code);
      assert.equal(game.window.SaveTestEnabled,false);
      assert.equal(game.node('newTestParticipantButton').hidden,true);
      if(code==='t_uc') server.fail='after';
      const raw=await play(game,code);
      if(code==='t_uc') {
        await until(()=>game.node('saveTestHeading').textContent.includes('保存失敗'));
        const frozen=server.requests.at(-1);
        await game.close();
        // 戻る先の参加開始画面も未送信ログを最優先にする。
        const entry=openEntry(server,{indexedDB:idb,locks});
        await readyEntry(entry);
        assert.equal(entry.node('flowContinue').textContent,'未送信データの再送へ進む');
        assert.equal(entry.node('flowNewParticipant').disabled,true);
        await entry.close();
        const retry=openGame(server,{indexedDB:idb,locks,search:'?participant_flow=1&condition=s_c'});
        await until(()=>retry.node('saveTestHeading').textContent.includes('未送信'));
        assert.equal(retry.node('startButton').disabled,true);
        await retry.node('retrySaveButton').emit('click');
        assert.deepEqual(server.requests.at(-1),frozen);
        assert.equal((await retry.window.TestData.listPending()).length,0);
        await retry.close();
      } else {
        await until(()=>game.node('saveTestHeading').textContent.includes('保存成功'));
        assert.equal(game.node('participantProgressLink').hidden,false);
        await game.close();
      }
      const stored=await db.query('select raw_data from public.game_records where participant_id=$1',[uid]);
      assert.deepEqual(stored.rows[0].raw_data,raw);
      const savedEntry=openEntry(server,{indexedDB:idb,locks});
      await readyEntry(savedEntry);
      assert.ok(savedEntry.node('flowMessage').textContent.includes('次は質問紙'));
      assert.equal(savedEntry.node('flowContinue').hidden,true);
      const progress=await savedEntry.window.TestSession.progress();
      assert.equal(progress.experiment_status,'game_saved');
      // 完了済み・未知の状態でもゲーム再開や再登録を表示しない。
      server.override={...progress,experiment_status:'completed',next_page:'complete'};
      await savedEntry.node('flowRefresh').emit('click');
      assert.ok(savedEntry.node('flowMessage').textContent.includes('再参加できません'));
      assert.equal(savedEntry.node('flowContinue').hidden,true);
      assert.equal(savedEntry.node('flowConsentArea').hidden,true);
      server.override={...progress,experiment_status:'unknown'};
      await savedEntry.node('flowRefresh').emit('click');
      assert.equal(savedEntry.node('flowContinue').hidden,true);
      assert.equal(savedEntry.node('flowConsentArea').hidden,true);
      server.override=null;
      await savedEntry.close();
      const savedGame=openGame(server,{indexedDB:idb,locks});
      await until(()=>!!savedGame.window.redirected);
      assert.equal(savedGame.window.redirected,'participate.html');
      assert.equal(savedGame.node('startButton').disabled,true);
      await savedGame.close();
    }
    console.log('PASS all assigned conditions: URL ignored, matching JSON saves, lost-response/reload replay, saved/completed guards');

    // 開始済みでログを持たないブラウザの再アクセス。枠は残る。
    const person=cohort.find(value=>value.code==='t_c'&&!value.server.requests.length);
    const interrupted=openGame(person.server,{indexedDB:person.idb,locks:person.locks});
    await until(()=>interrupted.window.SaveTest.ready);
    await interrupted.run('startGame()');
    await interrupted.close();
    const back=openEntry(person.server,{indexedDB:person.idb,locks:person.locks});
    await readyEntry(back);
    assert.ok(back.node('flowMessage').textContent.includes('再実施・途中再開はできません'));
    assert.equal(back.node('flowContinue').hidden,true);
    await back.window.emit('pageshow',{persisted:true});
    assert.equal(back.window.reloaded,true);
    await back.close();
    const interruptedGame=openGame(person.server,{indexedDB:person.idb,locks:person.locks});
    await until(()=>!!interruptedGame.window.redirected);
    assert.equal(interruptedGame.node('startButton').disabled,true);
    await interruptedGame.close();
    assert.equal((await db.query('select count(*)::int as n from experiment_private.allocation_slots where participant_id is not null')).rows[0].n,8);
    console.log('PASS interruption/back navigation: no replay, no slot reuse, server progress is authoritative');

    const ambiguous=cohort.find(value=>value.code==='s_c'&&!value.server.requests.length);
    const begin=openGame(ambiguous.server,{indexedDB:ambiguous.idb,locks:ambiguous.locks});
    await until(()=>begin.window.SaveTest.ready);
    ambiguous.server.failBeginAfter=true;
    await begin.run('startGame()');
    assert.equal(begin.run('gameState'),'idle');
    assert.equal(begin.node('startButton').disabled,true);
    await begin.close();
    const afterBegin=openEntry(ambiguous.server,{indexedDB:ambiguous.idb,locks:ambiguous.locks});
    await readyEntry(afterBegin);
    assert.ok(afterBegin.node('flowMessage').textContent.includes('再実施・途中再開はできません'));
    await afterBegin.close();
    console.log('PASS ambiguous responses: enrollment restores same ID/slot; committed begin does not permit retry');

    // 参加フローとSTEP 4で認証キーを分け、別フローの未送信データも削除しない。
    const server=browser(),idb=new IDBFactory(),locks=lockManager();
    const specified=page('t_c',server,{connected:true,indexedDB:idb,locks});
    await until(()=>!specified.node('prepareTestButton').disabled);
    specified.node('saveTestConsent').checked=true;
    await specified.node('prepareTestButton').emit('click');
    server.fail='before';
    await play(specified,'t_c');
    await until(()=>specified.node('saveTestHeading').textContent.includes('保存失敗'));
    await specified.close();
    const separate=openEntry(server,{indexedDB:idb,locks});
    await readyEntry(separate);
    assert.ok(separate.node('flowMessage').textContent.includes('別の認証情報'));
    assert.equal(separate.node('flowNewParticipant').disabled,true);
    assert.equal(separate.node('flowEnroll').disabled,true);
    assert.equal((await separate.window.TestData.listPending()).length,1);
    assert.equal(server.clients.size,2);
    await separate.close();
    server.fail=null;
    const rescue=page('t_c',server,{connected:true,indexedDB:idb,locks});
    await until(()=>rescue.node('saveTestHeading').textContent.includes('未送信'));
    await rescue.node('retrySaveButton').emit('click');
    assert.equal((await rescue.window.TestData.listPending()).length,0);
    await rescue.close();
    const noAuth=page('wrong',browser(),{search:'?participant_flow=1&condition=t_c'});
    await until(()=>!!noAuth.window.redirected);
    assert.equal(noAuth.window.redirected,'participate.html');
    assert.equal(noAuth.run('condition'),null);
    await noAuth.close();
    console.log('PASS separated authentication, cross-flow pending-data protection, no-consent game URL rejection');

    const gameUrl = 'index.html?participant_flow=1&research_consent=1';
    const researchGameOptions = {indexedDB:idb,locks,search:gameUrl.slice(gameUrl.indexOf('?'))};
    const direct = page('wrong',server,researchGameOptions);
    await until(()=>!!direct.window.redirected);
    assert.equal(direct.window.redirected,'research-consent.html');
    assert.equal(direct.node('startButton').disabled,true);
    await direct.close();

    const previewEvents = server.events.length;
    for (const code of ['s_c', 's_uc', 't_c', 't_uc']) {
      const preview = page(code, server, {
        instructions: true, indexedDB: idb, locks,
        search: `?preview=1&condition=${code}&save_test=1`
      });
      assert.equal(preview.node('gameInstructionsContent').hidden, false);
      assert.match(preview.node('rewardChance').textContent, code.endsWith('_uc') ? /必ず獲得/ : /100％/);
      assert.equal(preview.node('rewardDetailText').textContent.includes('50％'), code.endsWith('_uc'));
      assert.match(preview.node('operationInstruction').textContent, code.startsWith('s_') ? /スマートフォンを振って/ : /ルーレットをタップ/);
      assert.equal(preview.node('sensorPermissionNote').hidden, !code.startsWith('s_'));
      await preview.node('goToGame').emit('click');
      assert.equal(preview.window.redirected, `index.html?condition=${code}`);
      await preview.close();
    }
    const invalid = page('wrong', server, {instructions:true, search:'?preview=1&condition=constructor'});
    assert.match(invalid.node('gameInstructionsStatus').textContent, /確認/);
    assert.equal(invalid.window.redirected, undefined);
    await invalid.close();
    assert.equal(server.events.length, previewEvents);
    console.log('PASS four instruction previews and invalid preview, with no Supabase operations');

    const unauthenticatedReward = page('wrong', browser(), {
      reward:true,search:'?source=crowdworks&participant_id=00000000-0000-0000-0000-000000000000'
    });
    await until(()=>unauthenticatedReward.node('rewardStatus').textContent.includes('同じブラウザ'));
    assert.equal(unauthenticatedReward.node('rewardCode').value, '');
    await unauthenticatedReward.close();

    const priorEvents = server.events.length;
    const unknown = page('wrong', server, {researchEntry:true, search:'?source=invalid'});
    await until(()=>unknown.node('researchSourceStatus').textContent.includes('募集経路を確認できません'));
    assert.equal(unknown.node('researchConsentForm').hidden, true);
    await unknown.close();
    const sourceStorage = new Map();
    const initial = page('wrong',server,{researchEntry:true, search:'?source=crowdworks',storage:sourceStorage});
    await until(()=>!initial.node('researchConsentForm').hidden);
    assert.match(initial.node('researchRewardSentence').textContent, /クラウドワークス/);
    await initial.close();
    const entry = page('wrong',server,{researchEntry:true,indexedDB:idb,locks,search:'',storage:sourceStorage});
    await until(()=>!entry.node('researchConsentForm').hidden);
    assert.match(entry.node('researchRewardSentence').textContent, /クラウドワークス/);
    const form = entry.node('researchConsentForm');
    const start = entry.node('researchStart');
    const checks = form.querySelectorAll();
    const submit = () => form.emit('submit',{preventDefault() {}});
    assert.ok(checks.every(check=>!check.checked));
    assert.equal(start.disabled,true);
    for (const check of checks) {
      check.checked = true;
      await form.emit('change');
    }
    assert.equal(start.disabled,false);
    checks[0].checked = false;
    await form.emit('change');
    await submit();
    assert.equal(start.disabled,true);
    assert.equal(server.events.length,priorEvents);
    checks[0].checked = true;
    await form.emit('change');

    server.failEnrollAfter = true;
    await Promise.all([submit(),submit()]);
    assert.equal(start.disabled,false);
    assert.match(entry.node('researchConsentStatus').textContent,/response loss/);
    const transition = submit();
    await until(()=>!!entry.window.redirected);
    assert.equal(entry.window.redirected,'game-instructions.html');
    assert.equal(start.disabled,true);
    assert.deepEqual(server.events.slice(priorEvents),['signIn','enroll_research_participant','get_my_progress']);
    await entry.close();
    await transition;

    const instructions = page('wrong',server,{
      instructions:true, indexedDB:idb, locks, search:'?condition=wrong'
    });
    await until(()=>instructions.node('gameInstructionsContent').hidden === false);
    const eventsBeforeGame = ['signIn','enroll_research_participant','get_my_progress','get_my_progress'];
    assert.deepEqual(server.events.slice(priorEvents), eventsBeforeGame);
    let navigations = 0;
    const assign = instructions.window.location.assign;
    instructions.window.location.assign = url => { navigations++; assign(url); };
    await Promise.all([instructions.node('goToGame').emit('click'),instructions.node('goToGame').emit('click')]);
    assert.equal(navigations,1);
    assert.equal(instructions.window.redirected,gameUrl);
    assert.deepEqual(server.events.slice(priorEvents), eventsBeforeGame);
    await instructions.close();

    const game = page('wrong',server,researchGameOptions);
    await until(()=>game.window.SaveTest.ready);
    const researchParticipantId = (await game.window.TestSession.getUser()).id;
    const assignedCode = game.run('conditionCode');
    await assert.rejects(game.window.TestConnection.rpc('get_my_reward_code'), /unavailable/);
    server.fail = 'before';
    await play(game,assignedCode);
    assert.equal(game.node('questionnaireStatus').textContent,'ゲームは終了しました。\nデータを保存しています…');
    assert.equal(game.node('questionnaireModal').classList.contains('visible'),false);
    if (assignedCode.endsWith('_c')) {
      game.renderFrame();
      game.renderFrame();
    }
    game.timers[0]();
    assert.equal(game.node('resultModal').classList.contains('visible'),true);
    assert.equal(game.node('questionnaireModal').classList.contains('visible'),false);
    await until(()=>game.node('saveTestHeading').textContent.includes('保存失敗'));
    assert.equal(game.node('questionnaireButton').disabled,true);
    assert.equal(game.node('questionnaireRetry').hidden,false);
    await game.node('questionnaireButton').emit('click');
    assert.equal(game.window.redirected,undefined);
    const rewardModal = game.node('resultModal');
    await rewardModal.emit('animationend',{animationName:'reward-pop'});
    const clickContinue = {target:game.node('continueFromReward'),detail:0};
    await Promise.all([rewardModal.emit('click', clickContinue), rewardModal.emit('click', clickContinue)]);
    assert.equal(rewardModal.classList.contains('visible'),false);
    assert.equal(game.node('questionnaireModal').classList.contains('visible'),true);
    assert.match(game.node('questionnaireStatus').textContent,/再送信してください/);
    await game.close();

    const retry = page('wrong',server,researchGameOptions);
    await until(()=>retry.node('saveTestHeading').textContent.includes('未送信'));
    assert.equal(retry.node('startButton').disabled,true);
    assert.equal(retry.node('questionnaireButton').disabled,true);
    assert.equal(retry.node('resultModal').classList.contains('visible'),false);
    assert.equal(retry.node('questionnaireModal').classList.contains('visible'),true);
    server.fail = null;
    await retry.node('questionnaireRetry').emit('click');
    assert.equal(retry.node('questionnaireButton').disabled,false);
    assert.equal(retry.node('questionnaireRetry').hidden,true);
    await retry.close();

    const savedConsent = page('wrong',server,{researchEntry:true,indexedDB:idb,locks,search:'?source=snowball'});
    await until(()=>!savedConsent.node('researchConsentForm').hidden);
    assert.match(savedConsent.node('researchRewardSentence').textContent, /クラウドワークス/);
    const savedForm = savedConsent.node('researchConsentForm');
    for (const check of savedForm.querySelectorAll()) check.checked = true;
    await savedForm.emit('change');
    const savedTransition = savedForm.emit('submit',{preventDefault() {}});
    await until(()=>savedConsent.window.redirected === gameUrl);
    await savedConsent.close();
    await savedTransition;

    const restored = page('wrong',server,researchGameOptions);
    await until(()=>!restored.node('questionnaireButton').disabled);
    assert.equal(restored.node('startButton').disabled,true);
    assert.equal(restored.node('resultModal').classList.contains('visible'),false);
    assert.equal(restored.node('questionnaireModal').classList.contains('visible'),true);
    const eventsBeforeSurvey = server.events.length;
    const surveyNavigations = [];
    restored.window.location.assign = url => surveyNavigations.push(new URL(url));
    await Promise.all([restored.node('questionnaireButton').emit('click'),restored.node('questionnaireButton').emit('click')]);
    assert.equal(surveyNavigations.length,1);
    const [survey] = surveyNavigations;
    assert.equal(survey.origin + survey.pathname,'https://utokyoeducation.qualtrics.com/jfe/form/SV_4IqyZUU7iZdBKVE');
    assert.equal(survey.searchParams.get('participant_id'),researchParticipantId);
    assert.equal(survey.searchParams.get('condition'),assignedCode);
    assert.equal(survey.searchParams.get('recruitment_source'),'crowdworks');
    assert.equal(server.events.length,eventsBeforeSurvey);
    await restored.close();

    const openDebriefing = (client, search) => page('wrong', client, {debriefing:true,search});
    const disconnected = browser();
    const noSession = openDebriefing(disconnected, '?source=crowdworks');
    await until(()=>noSession.node('debriefingRewardStatus').textContent.includes('同じブラウザ'));
    assert.equal(noSession.node('goToRewardCode').hidden, true);
    assert.deepEqual(disconnected.events, []);
    await noSession.close();

    server.failProgress = true;
    const debriefing = openDebriefing(server, '?source=snowball&participant_id=wrong');
    assert.equal(debriefing.node('goToRewardCode').hidden, true);
    await until(()=>!debriefing.node('retryDebriefingReward').hidden);
    server.failProgress = false;
    await debriefing.node('retryDebriefingReward').emit('click');
    await until(()=>!debriefing.node('goToRewardCode').hidden);
    await debriefing.node('goToRewardCode').emit('click');
    assert.equal(debriefing.window.redirected, 'reward-code.html');
    await debriefing.close();
    const reloadedDebriefing = openDebriefing(server, '');
    await until(()=>!reloadedDebriefing.node('goToRewardCode').hidden);
    await reloadedDebriefing.close();

    const legacyBrowser = browser();
    const legacyPage = openDebriefing(legacyBrowser, '');
    await until(()=>legacyPage.node('debriefingRewardStatus').textContent.includes('同じブラウザ'));
    await legacyPage.window.TestSession.signIn();
    const legacy = await legacyPage.window.TestConnection.rpc('enroll_flow_test_participant', {
      p_consent_given:true, p_consent_version:'step4-save-test-v1'
    });
    assert.equal(legacy.recruitment_source, 'unknown');
    await legacyPage.close();
    const unknownDebriefing = openDebriefing(legacyBrowser, '?source=crowdworks');
    await until(()=>unknownDebriefing.node('debriefingRewardStatus').textContent === '');
    assert.equal(unknownDebriefing.node('goToRewardCode').hidden, true);
    await unknownDebriefing.close();

    const rewardCode = await restored.window.TestConnection.rpc('get_my_reward_code');
    assert.match(rewardCode, /^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    assert.equal(await restored.window.TestConnection.rpc('get_my_reward_code'), rewardCode);
    let copied;
    const clipboard = {writeText: async code => { copied = code; }};
    for (let reload = 0; reload < 2; reload++) {
      const reward = page('wrong', server, {reward:true,clipboard,search:'?source=snowball&participant_id=wrong'});
      await until(()=>reward.node('rewardCode').value === rewardCode);
      await reward.node('copyRewardCode').emit('click');
      assert.equal(copied, rewardCode);
      await reward.close();
    }
    const review = await db.query(
      'select * from experiment_private.recruitment_reward_review where reward_code = $1', [rewardCode]);
    assert.equal(review.rows[0].participant_id, researchParticipantId);
    assert.equal(review.rows[0].game_saved, true);
    assert.equal(review.rows[0].reward_explanation_version, 'v1');
    assert.equal(review.rows[0].reward_explanation_kind, 'crowdworks');
    assert.ok(review.rows[0].reward_code_issued_at);
    assert.equal(review.rows[0].experiment_status, 'game_saved');
    await assert.rejects(db.query(
      "update public.participants set recruitment_source = 'snowball' where participant_id = $1",
      [researchParticipantId]), /immutable/);
    const retryWithOtherSource = await restored.window.TestSession.enrollResearch('snowball');
    assert.equal(retryWithOtherSource.recruitment_source, 'crowdworks');
    const savedProgress = await db.query('select * from public.participants where participant_id = $1',[researchParticipantId]);
    const { condition_code, input_type, reward_certainty, run_mode, app_version, game_schema_version } = savedProgress.rows[0];
    server.override = {registered:true, condition_code, input_type, reward_certainty, run_mode,
      app_version, game_schema_version, experiment_status:'game_saved', next_page:'questionnaire'};
    const missing = page('wrong',server,researchGameOptions);
    await until(()=>missing.node('questionnaireStatus').textContent.includes('参加情報を確認できません'));
    assert.equal(missing.node('questionnaireButton').disabled,true);
    assert.equal(missing.window.redirected,undefined);
    await missing.close();
    assert.equal(savedProgress.rows[0].questionnaire_completed_at, null);
    assert.equal(savedProgress.rows[0].debrief_display_received_at, null);

    async function enrollAndSave(source) {
      const participant = browser(), storage = new IDBFactory();
      const consent = page('wrong',participant,{
        researchEntry:true,indexedDB:storage,search:`?source=${source}`
      });
      await until(()=>!consent.node('researchConsentForm').hidden);
      const form = consent.node('researchConsentForm');
      for (const check of form.querySelectorAll()) check.checked = true;
      await form.emit('change');
      const transition = form.emit('submit',{preventDefault() {}});
      await until(()=>!!consent.window.redirected);
      await consent.close();
      await transition;
      const game = page('wrong',participant,{...researchGameOptions,indexedDB:storage,locks:lockManager()});
      await until(()=>game.window.SaveTest.ready);
      await play(game,game.run('conditionCode'));
      await until(()=>!game.node('questionnaireButton').disabled);
      if (game.run('conditionCode').endsWith('_c')) {
        game.renderFrame();
        game.renderFrame();
      }
      game.timers[0]();
      assert.equal(game.node('questionnaireModal').classList.contains('visible'),false);
      await game.node('questionnaireButton').emit('click');
      assert.equal(game.window.redirected,undefined);
      const modal = game.node('resultModal');
      await modal.emit('animationend',{animationName:'reward-pop'});
      await modal.emit('click',{target:game.node('continueFromReward'),detail:0});
      assert.equal(game.node('questionnaireModal').classList.contains('visible'),true);
      assert.match(game.node('questionnaireStatus').textContent,/下のボタンからアンケート/);
      await game.close();
      return participant;
    }
    const snowball = await enrollAndSave('snowball');
    const snowballDebriefing = openDebriefing(snowball, '?source=crowdworks');
    await until(()=>snowballDebriefing.node('debriefingRewardStatus').textContent === '');
    assert.equal(snowballDebriefing.node('goToRewardCode').hidden, true);
    await assert.rejects(snowballDebriefing.window.TestConnection.rpc('get_my_reward_code'), /unavailable/);
    await snowballDebriefing.close();
    console.log('PASS debriefing: saved source, reload, retry, reward navigation and no sign-in without a session');
    await db.exec("update experiment_private.experiment_settings set run_mode = 'live' where id");
    const otherCrowdworks = await enrollAndSave('crowdworks');
    const otherDebriefing = openDebriefing(otherCrowdworks, '');
    await until(()=>!otherDebriefing.node('goToRewardCode').hidden);
    assert.notEqual(await otherDebriefing.window.TestConnection.rpc('get_my_reward_code'), rewardCode);
    await otherDebriefing.close();
    console.log('PASS reward code ownership, uniqueness, saved game gate, stable code and no questionnaire status update');
    console.log('PASS research consent and Qualtrics: save gating, retry, reload, server parameters, missing ID, and single navigation');

  } finally {await db.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
