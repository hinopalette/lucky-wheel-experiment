// ローカル専用。Supabaseのネットワークへ接続しない。
// STEP4_TEST_MODULESで検証ライブラリのnode_modulesディレクトリを指定できる。
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const dependency = name => require(process.env.STEP4_TEST_MODULES
  ? path.join(process.env.STEP4_TEST_MODULES, name) : name);
const { PGlite } = dependency('@electric-sql/pglite');
const { IDBFactory } = dependency('fake-indexeddb');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

class Element {
  constructor() {
    this.textContent = ''; this.innerHTML = ''; this.disabled = false;
    this.hidden = false; this.checked = false; this.open = true; this.style = {};
    const classes = new Set();
    this.attributes = {}; this.listeners = new Map();
    this.classList = {add: name => classes.add(name), contains: name => classes.has(name), remove: name => classes.delete(name)};
    this.parentElement = {hidden:false};
  }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  focus() {}
  appendChild() {}
  addEventListener(type, callback) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(callback);
  }
  removeEventListener(type, callback) {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter(fn => fn !== callback));
  }
  async emit(type, event = {}) {
    if (type === 'click' && this.disabled) return;
    await Promise.all((this.listeners.get(type) ?? []).map(fn => fn(event)));
  }
}

function lockManager() {
  const held = new Set();
  return {request: async (name, options, callback) => {
    if (held.has(name)) return callback(null);
    held.add(name);
    try { return await callback({name}); } finally { held.delete(name); }
  }};
}

async function until(predicate) {
  for (let attempt = 0; attempt < 1000; attempt++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 2));
  }
  throw new Error('Asynchronous UI state did not settle');
}

function page(code, server, options = {}) {
  const nodes = new Map();
  const node = id => {
    if (!nodes.has(id)) nodes.set(id, new Element());
    return nodes.get(id);
  };
  if (options.debriefing) {
    node('goToRewardCode').hidden = true;
    node('retryDebriefingReward').hidden = true;
  }
  if (options.instructions) node('gameInstructionsContent').hidden = true;
  node('continueFromReward').disabled = true;
  node('questionnaireButton').disabled = true;
  if (options.researchEntry) {
    const form = node('researchConsentForm');
    const checks = Array.from({length: 4}, (_, index) => node(`researchCheck${index}`));
    form.querySelectorAll = () => checks;
    form.hidden = true;
    form.querySelector = selector => node(selector === 'fieldset' ? 'researchChecks' : 'researchStart');
    form.reset = () => checks.forEach(check => {check.checked = false;});
  }
  let now = 1000;
  const timers = [];
  let nextFrame = null;
  const logs = [];
  const window = new Element();
  window.location = {pathname: options.debriefing ? '/debriefing.html' : options.reward ? '/reward-code.html' : options.instructions ? '/game-instructions.html' : options.researchEntry ? '/research-consent.html' : options.entry ? '/participate.html' : '/index.html',
    search: options.search ?? `?condition=${code}${options.connected ? '&save_test=1' : ''}`,
    reload() { window.reloaded = true; }, assign(url) {window.redirected=url;}, replace(url) {window.redirected=url;}};
  window.isSecureContext = true;
  const storage = options.storage ?? new Map();
  window.sessionStorage = {getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value)};
  window.supabase = {createClient: (...args) => server.createClient ? server.createClient(...args) : server.client};
  const sensor = {requestPermission: async () => { server.events.push('permission'); return 'granted'; }};
  if (options.live || code.startsWith('s_') || options.entry || options.search?.includes('participant_flow=1')) window.DeviceMotionEvent = sensor;
  const sandbox = {
    window, URL, URLSearchParams, Blob, crypto, AbortController,
    indexedDB: options.indexedDB ?? new IDBFactory(),
    navigator: {locks: options.locks ?? lockManager(), clipboard: options.clipboard},
    document: {getElementById: node, querySelector: () => node('wheel'),
      createElementNS: () => new Element(), createElement: () => new Element(), head: new Element()},
    performance: {now: () => now},
    requestAnimationFrame(callback) {nextFrame=callback; return 1;},
    cancelAnimationFrame() {nextFrame=null;},
    setInterval: () => 1, clearInterval() {},
    // RPC timeoutには実タイマー、結果表示には手動タイマーを使う。
    setTimeout(callback, delay) {
      if (delay === 1000) { timers.push(callback); return 1; }
      return setTimeout(callback, delay);
    },
    clearTimeout, console: {log: (...args) => logs.push(args)}
  };
  if (window.DeviceMotionEvent) sandbox.DeviceMotionEvent = sensor;
  const context = vm.createContext(sandbox);
  const files = options.baseline
    ? ['config','game','input','main']
    : options.instructions
      ? ['public-config','supabase','data','session','config','experiment','game-instructions']
    : options.debriefing
      ? ['public-config','supabase','session','debriefing']
    : options.reward
      ? ['public-config','supabase','session','reward-code']
    : options.researchEntry
      ? ['public-config','supabase','data','session','config','experiment','recruitment-source','research-consent']
      : options.entry
      ? ['public-config','supabase','data','session','config','experiment','participate']
      : ['public-config','supabase','data','session','config','experiment','game','input','main','save-test'];
  for (const file of files) {
    let source = options.baseline
      ? require('node:child_process').execFileSync('git',['show',`HEAD:js/${file}.js`],{encoding:'utf8'})
      : read(`js/${file}.js`);
    if (file === 'public-config') {
      // ネットワークを使わず、旧テスト入口と本番入口を個別に検証する。
      if (!options.live) {
        source = source.replace('runMode: "live"', 'runMode: "test"')
          .replaceAll('zwowswljqvrmeeagppva', 'qklfmjnvlpzgukuuysxz')
          .replace('gradthesis-consent-v1', 'step4-save-test-v1')
          .replace('gradthesis-live-v1', 'step4-save-test-v1');
      }
    }
    vm.runInContext(source, context, {filename: `js/${file}.js`});
  }
  return {context,window,node,logs,timers,run: source => vm.runInContext(source,context),
    renderFrame() {
      const callback = nextFrame;
      nextFrame = null;
      callback(now);
    },
    time(value) {now=value;}, async close() {await window.emit('pagehide'); await new Promise(resolve=>setTimeout(resolve,0));}};
}

async function play(app, code) {
  app.time(1000);
  await app.run('startGame()');
  assert.equal(app.run('gameState'), 'ready');
  const gesture = x => code.startsWith('s_')
    ? app.context.handleMotion({accelerationIncludingGravity:{x,y:9.81,z:0}})
    : app.context.handleTap({button:0});
  if (code.startsWith('s_')) gesture(0);
  app.time(1500); gesture(6);
  app.context.animatePointer(1500);
  app.time(1600); gesture(0);
  app.time(1720); gesture(6);
  for (let t=1516;t<=1716;t+=16) app.context.animatePointer(t);
  for (let t=1736;t<=4700;t+=16) app.context.animatePointer(t);
  app.time(4700); app.context.recordStateSample(4700,'interval');
  app.time(4720); app.context.checkInactivity();
  assert.equal(app.run('gameState'),'finished');
  return JSON.parse(JSON.stringify(app.window.experimentData));
}

async function main() {
  // 同梱SDKのAPI形状も、外部通信を遮断したfetchで確認する。
  const sdk = vm.runInThisContext(`(function () { ${read('vendor/supabase.js')}\nreturn supabase; })()`, {filename:'bundled-sdk.js'});
  const sdkUser = {id:crypto.randomUUID(),is_anonymous:true,aud:'authenticated'};
  const jwt = [Buffer.from('{}').toString('base64url'),
    Buffer.from(JSON.stringify({sub:sdkUser.id,role:'authenticated',exp:Math.floor(Date.now()/1000)+3600})).toString('base64url'),
    'fixture-signature'].join('.');
  const sdkClient = sdk.createClient('https://example.invalid','sb_publishable_fixture',{
    auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
    global:{fetch:async(url)=>{
      assert.ok(String(url).startsWith('https://example.invalid/'));
      const body=String(url).includes('/auth/v1/signup')
        ? {access_token:jwt,refresh_token:'fixture-refresh',expires_in:3600,token_type:'bearer',user:sdkUser}
        : {saved:true};
      return new Response(JSON.stringify(body),{status:200,headers:{'Content-Type':'application/json'}});
    }}
  });
  const sdkSignedIn=await sdkClient.auth.signInAnonymously();
  assert.equal(sdkSignedIn.error,null);
  assert.equal((await sdkClient.auth.getSession()).data.session.user.id,sdkUser.id);
  const sdkRpc=await sdkClient.rpc('submit_game',{}).abortSignal(new AbortController().signal);
  assert.equal(sdkRpc.error,null);assert.equal(sdkRpc.data.saved,true);
  await sdkClient.auth.signOut({scope:'local'});
  console.log('PASS bundled SDK: anonymous sign-in/session/rpc/abortSignal with mocked HTTP only');
  const db = new PGlite();
  try {
    await db.exec(`create role anon nologin; create role authenticated nologin;
      create schema auth; create table auth.users(id uuid primary key,is_anonymous boolean,created_at timestamptz,updated_at timestamptz);
      create function auth.uid() returns uuid language sql stable as $$ select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid $$;
      grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;`);
    for (const file of ['supabase/migrations/202611280001_schema.sql',
      'supabase/migrations/202611280002_rpc.sql', 'supabase/test_support/01_enroll_test_participant.sql']) {
      await db.exec(read(file));
    }
    await db.exec(read('supabase/tests/01_integration.sql'));
    console.log('PASS existing SQL integration: ownership, denied direct access, conflicting payloads, immutability, block allocation');
    await db.exec(read('supabase/tests/06_save_test_rpc.sql'));
    await db.exec(read('supabase/test_support/02_open_save_test.sql'));
    console.log('PASS SQL: test enrollment, permissions, fixed assignment, test/live gating, no block-slot consumption');

    const server = {events: [], requests: [], session:null, fail:null, signOutCalls:0};
    const signatures = {
      enroll_test_participant:['p_consent_given','p_consent_version','p_condition_code'],
      get_my_progress:[], begin_game:[],
      submit_game:['p_submission_id','p_raw_data','p_app_version','p_client_game_completed_at','p_client_upload_started_at']
    };
    server.client = {
      auth: {
        getSession: async()=>({data:{session:server.session},error:null}),
        signInAnonymously: async()=>{
          const user={id:crypto.randomUUID(),is_anonymous:true};
          await db.query('insert into auth.users(id,is_anonymous) values($1,true)',[user.id]);
          server.session={user}; server.events.push('signIn');
          return {data:{user},error:null};
        },
        signOut:async()=>{server.signOutCalls++;server.session=null;return {error:null};}
      },
      rpc(name, parameters) {
        return {abortSignal:async()=>{
          server.events.push(name);
          if(name==='submit_game') {
            server.requests.push(JSON.parse(JSON.stringify(parameters)));
            if(server.fail==='before') throw new Error('simulated network loss');
          }
          await db.exec('begin');
          try {
            await db.query("select set_config('request.jwt.claims',$1,true)",
              [JSON.stringify({sub:server.session?.user.id,role:'authenticated',is_anonymous:true})]);
            await db.exec('set local role authenticated');
            const fields=signatures[name];
            const values=fields.map(key=>key==='p_raw_data'?JSON.stringify(parameters[key]):parameters[key]);
            const slots=fields.map((key,index)=>`$${index+1}`).join(',');
            const result=await db.query(`select public.${name}(${slots}) as result`,values);
            await db.exec('commit');
            if(name==='submit_game'&&server.fail==='after') {server.fail=null;throw new Error('simulated lost success response');}
            return {data:result.rows[0].result,error:null};
          } catch(error) {
            await db.exec('rollback');
            throw error;
          }
        }};
      }
    };

    for (const code of ['s_c','t_c','s_uc','t_uc']) {
      server.session=null;
      const app=page(code,server,{connected:true});
      await until(()=>!app.node('prepareTestButton').disabled);
      assert.equal(server.session,null); // 同意前に匿名ユーザーを作らない
      await app.node('prepareTestButton').emit('click');
      assert.equal(server.session,null);
      app.node('saveTestConsent').checked=true;
      await app.node('prepareTestButton').emit('click');
      assert.equal(app.window.SaveTest.ready,true);
      const participantId=server.session.user.id;
      const beforePlay=server.events.length;
      const raw=await play(app,code);
      assert.equal(raw.schemaVersion,2);
      assert.equal(raw.summary.firstGestureLatencyMs,500);
      assert.equal(raw.summary.interactionTimeMs,220);
      assert.equal(raw.summary.gestureCount,2);
      assert.ok(raw.summary.cumulativeAngleDeg>360);
      assert.ok(Math.abs(raw.summary.cumulativeAngleDeg%360-raw.stateSamples.at(-1).angleDeg)<1e-8);
      assert.equal(raw.summary.cumulativeAngleDeg,raw.stateSamples.at(-1).cumulativeAngleDeg);
      await until(()=>app.node('saveTestHeading').textContent.includes('保存成功'));
      assert.equal((await app.window.TestData.listPending()).length,0);
      const localReceipt=await app.window.TestData.getReceipt(participantId);
      assert.equal(localReceipt.rawBytes,new Blob([JSON.stringify(raw)]).size);
      assert.ok(localReceipt.durationMs>=0);
      const stored=await db.query('select raw_data,first_gesture_latency_ms,cumulative_angle_deg from public.game_records where participant_id=$1',[participantId]);
      assert.deepEqual(stored.rows[0].raw_data,raw);
      assert.equal(stored.rows[0].first_gesture_latency_ms,500);
      assert.equal(stored.rows[0].cumulative_angle_deg,raw.summary.cumulativeAngleDeg);
      assert.equal(server.events.slice(beforePlay).filter(name=>name==='submit_game').length,1);
      if(code.startsWith('s_')) assert.ok(server.events.indexOf('permission',beforePlay)<server.events.indexOf('begin_game',beforePlay));
      await app.node('duplicateSaveButton').emit('click');
      assert.ok(app.node('saveTestMessage').textContent.includes('再送確認'));
      const count=await db.query('select count(*)::int as n from public.game_records where participant_id=$1',[participantId]);
      assert.equal(count.rows[0].n,1);
      assert.equal(app.node('rewardLogos').attributes.visibility,'visible');
      if (!code.endsWith('_uc')) {
        assert.equal(app.node('cokeLogo').attributes.width,'156.8');
        assert.equal(app.timers.length,0);
        app.renderFrame();
        assert.equal(app.timers.length,0);
        app.renderFrame();
      }
      assert.equal(app.timers.length,1);
      app.timers[0]();
      assert.equal(app.node('saveTestPanel').hidden,true);
      const reward = app.node('resultModal');
      const continueButton = app.node('continueFromReward');
      const pointer = {isPrimary:true, button:0, pointerId:1};
      const click = {target:reward, detail:1};
      await reward.emit('pointerdown', pointer);
      await reward.emit('click', click);
      assert.equal(reward.classList.contains('visible'),true);
      await reward.emit('animationend', {animationName:'reward-pop'});
      await reward.emit('pointerup', pointer);
      await reward.emit('click', click);
      assert.equal(reward.classList.contains('visible'),true);
      if (code.startsWith('s_')) {
        await reward.emit('pointerdown', pointer);
        await reward.emit('pointerup', pointer);
        await reward.emit('click', click);
      } else {
        await reward.emit('click', {target:continueButton,detail:0});
      }
      assert.equal(reward.classList.contains('visible'),false);
      assert.equal(app.node('saveTestPanel').hidden,false);
      await app.close();
      if (code === 's_c') {
        const participantsBefore = await db.query('select to_jsonb(p) as row from public.participants p');
        const gamesBefore = await db.query('select to_jsonb(g) as row from public.game_records g');
        await db.exec(read('supabase/migrations/202611280003_participant_code.sql'));
        const participantsAfter = await db.query("select to_jsonb(p) - 'participant_code' as row from public.participants p");
        assert.deepEqual(participantsAfter.rows, participantsBefore.rows);
        assert.deepEqual((await db.query('select to_jsonb(g) as row from public.game_records g')).rows, gamesBefore.rows);
        const permissions = await db.query(`select
          has_column_privilege('authenticated', 'public.participants', 'participant_code', 'SELECT') as read_code,
          has_sequence_privilege('authenticated', 'experiment_private.participant_code_seq', 'USAGE') as issue_code`);
        assert.deepEqual(permissions.rows[0], {read_code:false, issue_code:false});
        await assert.rejects(db.query("update public.participants set participant_code = 'P9999' where participant_id = $1", [participantId]),
          {code:'55000'});
        console.log('PASS participant code backfill: existing UUID, progress, assignment and game row preserved; code immutable');
      }
      const assigned = await db.query('select participant_code from public.participants where participant_id = $1', [participantId]);
      assert.equal(assigned.rows[0].participant_code, `P000${['s_c','t_c','s_uc','t_uc'].indexOf(code) + 1}`);
      const restored=page(code,server,{connected:true});
      await until(()=>!restored.node('prepareTestButton').disabled);
      assert.equal(server.session.user.id,participantId);
      assert.equal(restored.node('startButton').disabled,true);
      assert.ok(restored.node('saveTestHeading').textContent.includes('保存済み'));
      assert.equal((await restored.window.TestSession.progress()).participant_code, undefined);
      await restored.window.TestSession.enroll(code);
      assert.deepEqual((await db.query('select participant_code from public.participants where participant_id = $1', [participantId])).rows, assigned.rows);
      await restored.close();
      console.log(`PASS ${code}: schema 2, original raw JSON, columns, save/delete, duplicate replay, session restore`);
    }

    // 応答だけを失った後の再読み込み・再送。同じIDと時刻を使用する。
    server.session=null;
    const idb=new IDBFactory(), locks=lockManager();
    const interrupted=page('t_c',server,{connected:true,indexedDB:idb,locks});
    await until(()=>!interrupted.node('prepareTestButton').disabled);
    interrupted.node('saveTestConsent').checked=true;
    await interrupted.node('prepareTestButton').emit('click');
    const uid=server.session.user.id;
    const duplicateTab=page('t_c',server,{connected:true,indexedDB:idb,locks});
    await until(()=>duplicateTab.node('saveTestHeading').textContent.includes('別タブ'));
    assert.equal(duplicateTab.node('startButton').disabled,true);
    server.fail='after';
    await play(interrupted,'t_c');
    await until(()=>interrupted.node('saveTestHeading').textContent.includes('保存失敗'));
    assert.equal((await interrupted.window.TestData.listPending()).length,1);
    assert.equal(interrupted.node('newTestParticipantButton').disabled,true);
    const signOutCount=server.signOutCalls;
    await assert.rejects(interrupted.window.TestSession.switchParticipant());
    assert.equal(server.signOutCalls,signOutCount);
    const frozenRequest=server.requests.at(-1);
    await interrupted.close();
    const retry=page('t_uc',server,{connected:true,indexedDB:idb,locks});
    await until(()=>retry.node('saveTestHeading').textContent.includes('未送信'));
    await retry.node('retrySaveButton').emit('click');
    assert.ok(retry.node('saveTestHeading').textContent.includes('保存成功'));
    assert.deepEqual(server.requests.at(-1),frozenRequest);
    assert.equal((await retry.window.TestData.listPending()).length,0);
    assert.equal((await db.query('select count(*)::int as n from public.game_records where participant_id=$1',[uid])).rows[0].n,1);
    await retry.node('newTestParticipantButton').emit('click');
    assert.equal(server.session,null);assert.equal(retry.window.reloaded,true);
    await retry.close();await duplicateTab.close();
    console.log('PASS: lost response, pending-data protection, page reload/condition change, exact replay, multi-tab lock, explicit signout');

    // 通信前の失敗と、一時保存そのものの失敗を別々に検証する。
    for (const failure of ['network', 'indexeddb']) {
      server.session=null;
      const failed=page('t_uc',server,{connected:true});
      await until(()=>!failed.node('prepareTestButton').disabled);
      failed.node('saveTestConsent').checked=true;
      await failed.node('prepareTestButton').emit('click');
      const originalPersist=failed.window.TestData.persist;
      if(failure==='network') server.fail='before';
      else failed.window.TestData.persist=async()=>{throw new Error('simulated storage quota');};
      const data=await play(failed,'t_uc');
      await until(()=>failed.node('saveTestHeading').textContent.includes('保存失敗'));
      const originalUser=server.session.user.id;
      await failed.node('newTestParticipantButton').emit('click');
      assert.equal(server.session.user.id,originalUser);
      assert.equal(failed.node('retrySaveButton').hidden,false);
      assert.equal((await db.query('select count(*)::int as n from public.game_records where participant_id=$1',[originalUser])).rows[0].n,0);
      server.fail=null;
      failed.window.TestData.persist=originalPersist;
      await failed.node('retrySaveButton').emit('click');
      assert.ok(failed.node('saveTestHeading').textContent.includes('保存成功'));
      const stored=await db.query('select raw_data from public.game_records where participant_id=$1',[originalUser]);
      assert.deepEqual(stored.rows[0].raw_data,data);
      await failed.close();
    }
    console.log('PASS: offline failure and IndexedDB write failure retain data and block participant switching');

    // 保存確認後のローカル削除だけが失敗した場合、成功と未削除を区別する。
    server.session=null;
    const cleanup=page('t_c',server,{connected:true});
    await until(()=>!cleanup.node('prepareTestButton').disabled);
    cleanup.node('saveTestConsent').checked=true;
    await cleanup.node('prepareTestButton').emit('click');
    const handle=await cleanup.window.TestData.open();
    const originalTransaction=handle.transaction;
    handle.transaction=function(...args) {
      const tx=originalTransaction.apply(this,args);
      const originalStore=tx.objectStore;
      tx.objectStore=function(...storeArgs) {
        const store=originalStore.apply(this,storeArgs);
        store.delete=()=>{throw new Error('simulated cleanup failure');};
        return store;
      };
      return tx;
    };
    await play(cleanup,'t_c');
    await until(()=>cleanup.node('saveTestHeading').textContent.includes('削除待ち'));
    assert.equal((await cleanup.window.TestData.listPending()).length,1);
    assert.equal(cleanup.node('newTestParticipantButton').disabled,true);
    handle.transaction=originalTransaction;
    await cleanup.node('retrySaveButton').emit('click');
    assert.ok(cleanup.node('saveTestHeading').textContent.includes('保存成功'));
    assert.equal((await cleanup.window.TestData.listPending()).length,0);
    await cleanup.close();
    console.log('PASS: server success/local deletion failure, idempotent cleanup retry');

    // 保存データを持たないローカルfixtureを削除し、発行済み番号が再利用されないことを確認する。
    server.session = null;
    const previous = page('t_c',server,{connected:true});
    await until(()=>!previous.node('prepareTestButton').disabled);
    await previous.window.TestSession.signIn();
    const first = await previous.window.TestSession.enroll('t_c');
    const readCode = async id => (await db.query(
      'select participant_code from public.participants where participant_id = $1',[id])).rows[0].participant_code;
    const deletedCode = await readCode(first.participant_id);
    await db.query('delete from public.participants where participant_id = $1',[first.participant_id]);
    await previous.close();
    server.session = null;
    const next = page('t_c',server,{connected:true});
    await until(()=>!next.node('prepareTestButton').disabled);
    await next.window.TestSession.signIn();
    const second = await next.window.TestSession.enroll('t_c');
    assert.equal(Number((await readCode(second.participant_id)).slice(1)), Number(deletedCode.slice(1)) + 1);
    await next.close();
    console.log('PASS participant code: deleted number is not reused');

    // 同じ入力イベントと時刻で確定ログ全体と最終角度を照合する。
    for(const code of ['s_c','t_c','s_uc','t_uc']) {
      const original=page(code,server,{baseline:true});
      const updated=page(code,server);
      const before=await play(original,code),after=await play(updated,code);
      assert.deepEqual(after,before);
      assert.equal(updated.run('currentAngle'),original.run('currentAngle'));
      assert.equal(updated.run('angularVelocity'),original.run('angularVelocity'));
      await original.close();await updated.close();
    }
    console.log('PASS regression: exact game log, pointer angle, inertia and finish timing in all conditions');
  } finally {await db.close();}
}
module.exports = {dependency, read, page, play, until, lockManager};
if (require.main === module) main().catch(error=>{console.error(error);process.exitCode=1;});
