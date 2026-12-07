import {createHash, randomUUID} from 'node:crypto';

import {decideActivityReview,openActivityReviews} from '../../../dist/plugin/claude-code/product/companion-state/activity-review.js';
import {diaryEvidence} from '../../../dist/plugin/claude-code/product/companion-state/diary.js';
import {openActivitySchedule,appointmentDay,calendarDay,dayLabel,scheduledOrder,assignDays} from '../../../dist/plugin/claude-code/product/companion-state/activity-schedule.js';
import {compareActivities} from '../../../dist/plugin/claude-code/product/companion-state/activity-choice.js';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fail = code => { throw Error(code); };
const text = (value, max) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max) fail('activity_invalid');
  return value.trim();
};
const terminal = new Set(['completed', 'cancelled']);

// This executor performs an actual local operation: it assembles a source-backed
// worksheet from the selected plan; completing the card does not establish a learned skill.
export async function recordExploration({request, signal}) {
  signal.throwIfAborted();
  return {
    format: 'local-exploration-card-v1', localOnly: true, modelDispatched: false,
    title: request.plan.title, question: request.plan.question,
    sources: request.sources,
    nextQuestions: [
      `关于“${request.interest.title}”，原话明确说了什么？`,
      '哪部分还只是猜测，需要由下一次观察核对？',
      request.feedback?.note || '下一次可以从哪个小问题继续？',
    ],
    completion: '已整理一张带来源的探索卡；没有完成现实活动，也不表示学会了新技能。',
  };
}

export function createActivities({db, scheduler, clock, sources, binding, interest, settings, diaryStep, diaryEnabled, journalCardBasis,
  gate, reserve, bump, revision, executor = recordExploration, timeoutMs = 10000, checkpoint = () => {}}) {
  db.exec(`CREATE TABLE IF NOT EXISTS companion_activities(
    id TEXT PRIMARY KEY, channel TEXT NOT NULL, topic TEXT NOT NULL,
    anchor TEXT NOT NULL, data TEXT NOT NULL, UNIQUE(channel,topic,anchor));
    CREATE INDEX IF NOT EXISTS companion_activity_channel ON companion_activities(channel);
    CREATE TABLE IF NOT EXISTS companion_activity_attempts(
    seq INTEGER PRIMARY KEY AUTOINCREMENT, job_id TEXT NOT NULL, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS companion_activity_log(
    seq INTEGER PRIMARY KEY AUTOINCREMENT, job_id TEXT NOT NULL, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS companion_activity_choices(
    signature TEXT PRIMARY KEY, origin TEXT NOT NULL, selected TEXT, basis TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS companion_current_activity_choice(origin TEXT PRIMARY KEY, signature TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS companion_choice_selected ON companion_activity_choices(origin,selected);
    CREATE INDEX IF NOT EXISTS companion_activity_pending ON companion_activities(channel,json_extract(data,'$.originChannel'))
      WHERE json_extract(data,'$.status')='suggested';
    CREATE TABLE IF NOT EXISTS companion_activity_operations(
    id TEXT PRIMARY KEY, signature TEXT NOT NULL, result TEXT NOT NULL);`);
  let closed = false, active = null, automaticCursor = 0;
  const put = job => db.prepare('UPDATE companion_activities SET data=? WHERE id=?').run(JSON.stringify(job), job.id);
  const get = id => {
    const row = db.prepare('SELECT data FROM companion_activities WHERE id=?').get(text(id, 100));
    if (!row) fail('activity_missing');
    return JSON.parse(row.data);
  };
  const reviews = openActivityReviews(db);
  const schedules = openActivitySchedule(db);
  const scheduleScope=channel=>digest(['activity-schedule-v1',binding(channel)]);
  const log = (job, kind, extra = {}) => {
    const at=clock();
    const inserted=db.prepare('INSERT INTO companion_activity_log(job_id,data) VALUES(?,?)')
    .run(job.id, JSON.stringify({kind, at, revision: job.revision, ...extra}));
    reviews.schedule(job,kind,at,Number(inserted.lastInsertRowid));
  };
  const save = (job, kind, extra) => db.transaction(() => { put(job); log(job, kind, extra); bump(job.channel); })();
  const operation = input => {
    const id = text(input.operationId, 160), signature = digest(input);
    const row = db.prepare('SELECT * FROM companion_activity_operations WHERE id=?').get(id);
    if (row && row.signature !== signature) fail('activity_conflict');
    return {id, signature, result: row ? JSON.parse(row.result) : null};
  };
  const remember = (op, result) => db.prepare('INSERT INTO companion_activity_operations VALUES(?,?,?)')
    .run(op.id, op.signature, JSON.stringify(result));
  const receipt = job => ({id: job.id, status: job.status, revision: job.revision});
  const updateAttempt = (seq, attempt) => db.prepare('UPDATE companion_activity_attempts SET data=? WHERE seq=?')
    .run(JSON.stringify(attempt), seq);
  for (const row of db.prepare("SELECT data FROM companion_activities WHERE json_extract(data,'$.status')='running'").all()) {
    const job = JSON.parse(row.data); job.status = 'interrupted'; job.revision++;
    save(job, 'restart_interrupted');
  }

  function scoped(input) {
    const job = get(input.id);
    if (((job.diaryTurnId || job.reviewOf) && job.originChannel !== (input.channel ?? 'local')) || job.channel !== binding(input.channel ?? 'local').stateChannel) fail('activity_missing');
    return job;
  }
  async function guard(job) {
    const version = revision(job.channel);
    if (job.reviewOf && !reviewScope(job)) fail('activity_stale');
    if (digest(binding(job.originChannel)) !== job.bindingHash) fail('activity_stale');
    let diary;
    if(job.journalPage){
      const page=await journalCardBasis?.(job.originChannel,job.journalPage.pageId,job.bindingHash);
      if(!page||page.fingerprint!==job.journalPage.fingerprint||page.sourceId!==job.sourceIds[0]||page.turnId!==job.diaryTurnId)fail('activity_stale');
      diary={question:page.question,sourceId:page.sourceId,evidence:[]};
    }else{
      const current = await interest(job.channel, job.interestKey);
      if (!current?.affectsResponse || current.choice.revision !== job.choiceRevision) fail('activity_interest_paused');
      diary = job.diaryTurnId ? await diaryStep(job.diaryTurnId, job.originChannel, job.interestKey) : null;
      if (job.diaryTurnId && !diary?.question) fail('activity_stale');
    }
    const head = await sources.head(), originals = [];
    for (const id of job.sourceIds) {
      const source = await sources.original(id);
      if (source.corrected) fail('activity_stale');
      originals.push(source);
    }
    if (head !== await sources.head()) fail('activity_stale');
    if (digest(binding(job.originChannel)) !== job.bindingHash || version !== revision(job.channel)) fail('activity_stale');
    if(job.journalPage&&diary)diary.evidence=diaryEvidence(originals);
    return {originals,diary};
  }
  async function available(job) { try { await guard(job); return true; } catch { return false; } }

  db.exec('CREATE TABLE IF NOT EXISTS qq_diary_activity_selections(scope TEXT NOT NULL,channel TEXT NOT NULL,selection TEXT NOT NULL,invitation TEXT NOT NULL,slot INTEGER NOT NULL,card TEXT NOT NULL,PRIMARY KEY(scope,channel,selection))');
  async function journalCardReceipt({scope,channel,selectionId}){
    const r=db.prepare('SELECT card,slot FROM qq_diary_activity_selections WHERE scope=? AND channel=? AND selection=?').get(scope,channel,selectionId);
    if(!r)return null;
    const job=scoped({channel,id:r.card});
    await guard(job);
    return {卡号:job.id,序号:r.slot,问题:job.plan.question,日记:job.journalPage.pageId,原话出处:job.sourceIds[0],状态:job.status};
  }
  async function adoptJournalPage({channel,option,scope,number,selectionId,invitationId,verify,verifyOwner}){
    const duplicate=await journalCardReceipt({channel,scope,selectionId});
    if(duplicate)return duplicate;
    const bound=binding(channel),bindingHash=digest(bound);
    const source=await journalCardBasis(channel,option.pageId,bindingHash);
    if(!source||digest(source)!==digest(option))fail('diary_source_changed');
    const anchor=digest(['owner-diary-card',scope,channel,option.pageId,option.fingerprint]);
    const topic='diary-'+anchor;
    const old=db.prepare('SELECT data FROM companion_activities WHERE channel=? AND topic=? AND anchor=?').get(bound.stateChannel,topic,anchor);
    const job=old?JSON.parse(old.data):{id:randomUUID(),originChannel:channel,channel:bound.stateChannel,bindingHash,interestKey:topic,
      interestTitle:'日记活动',sourceIds:[option.sourceId],diaryTurnId:option.turnId,journalPage:{pageId:option.pageId,fingerprint:option.fingerprint},anchor,
      plan:{action:'exploration_card',title:option.question,question:option.question,why:option.quote,successCriterion:'用日记和当时的原话核对后续',planningMethod:'private-journal-page-v1',realWorldCompletion:false},
      previousId:null,priorFeedback:null,status:'suggested',revision:0,createdAt:clock(),attempts:0,result:null,feedback:null,error:null,automaticSend:false};
    await guard(job);
    if(!await verifyOwner()||!verify())fail('diary_selection_stale');
    db.transaction(()=>{
      if(!old){
        db.prepare('INSERT INTO companion_activities VALUES(?,?,?,?,?)').run(job.id,job.channel,topic,anchor,JSON.stringify(job));
        log(job,'proposed',{planningMethod:job.plan.planningMethod});bump(job.channel);
      }
      db.prepare('INSERT INTO qq_diary_activity_selections VALUES(?,?,?,?,?,?)').run(scope,channel,selectionId,invitationId,number,job.id);
    })();
    return journalCardReceipt({scope,channel,selectionId});
  }
  async function recentDiary(channel, current) {
    for (const observation of current.history) {
      if (observation.confidence === 'low') continue;
      if (['cooling','pause','frustration'].includes(observation.signal)) break;
      const match = /^post-turn:([a-f0-9]{64})$/.exec(observation.operationId);
      const entry = match && await diaryStep(match[1], channel, current.key);
      if (entry && observation.sourceIds.includes(entry.sourceId)) return {...entry, turnId:match[1]};
      if (observation.signal === 'resume') break;
    }
    return null;
  }

  // Tie a selection from the activity page or owner chat to the draft shown there.
  async function previewDraft(channel,key) {
    if (!diaryEnabled(channel)) return null;
    const b=binding(channel), current=await interest(b.stateChannel,key);
    if (!current?.affectsResponse) return null;
    const row=db.prepare('SELECT data FROM companion_activities WHERE channel=? AND topic=? ORDER BY rowid DESC LIMIT 1').get(b.stateChannel,key);
    const parent=row && JSON.parse(row.data);
    if (!parent || parent.originChannel!==channel) return null;
    const readable=await available(parent);
    const noFeedback=parent.status==='completed' && !parent.feedback && readable;
    const hiddenBooking=Number.isSafeInteger(parent.fixedDay) && !readable;
    const pendingSuccessor=parent.status==='suggested' && (hiddenBooking ||
      (parent.researchConfirmation && (!readable || !(parent.fixedDay >= calendarDay(clock())))));
    if (!noFeedback && !pendingSuccessor) return null;
    const diary=await recentDiary(channel,current);
    if (!diary?.turnId || diary.pending || diary.turnId===parent.diaryTurnId ||
      (readable && diary.question===parent.plan.question)) return null;
    const token=digest(['diary-confirm-round2',b,current.choice.revision,parent.id,parent.revision,readable,diary.turnId,diary.sourceId,diary.question]);
    return {token,parent:parent.id,parentRevision:parent.revision,parentReadable:readable,turn:diary.turnId,question:diary.question};
  }
  async function acceptDraft({channel,key,token,confirm,commitWitness}) {
    if (confirm!==true || typeof token!=='string' || !/^[a-f0-9]{64}$/.test(token)) fail('draft_invalid');
    const findAccepted=()=>db.prepare("SELECT data FROM companion_activities WHERE channel=? AND topic=? AND json_extract(data,'$.researchConfirmation')=?").get(binding(channel).stateChannel,key,token);
    const existing=findAccepted();
    if (existing) {
      const job=JSON.parse(existing.data);
      if (job.originChannel!==channel || !(await available(job))) fail('draft_stale');
      if(commitWitness)db.transaction(()=>commitWitness(job,settings().localActivities))();
      return receipt(job);
    }
    const draft=await previewDraft(channel,key);
    if (!draft || draft.token!==token) fail('draft_stale');
    await propose(channel,[{key}],{...draft,commitWitness});
    const created=findAccepted();
    if (!created) fail('draft_stale');
    return receipt(JSON.parse(created.data));
  }
  async function propose(channel, candidates, consent = null) {
    if (closed) return;
    const bound = binding(channel);
    let added=false;
    for (const candidate of candidates.slice(0, 5)) {
      const current = await interest(bound.stateChannel, candidate.key);
      if (!current?.affectsResponse || !current.sourceIds.length) continue;
      const previousRow = db.prepare('SELECT data FROM companion_activities WHERE channel=? AND topic=? ORDER BY rowid DESC LIMIT 1')
        .get(bound.stateChannel, candidate.key);
      let previous = previousRow ? JSON.parse(previousRow.data) : null;
      let sameBinding = previous && digest(binding(previous.originChannel)) === previous.bindingHash;
      let replaced = null, latestDiary = null;
      if (previous && sameBinding && previous.choiceRevision === current.choice.revision) {
        if (previous.status === 'suggested' && previous.originChannel === channel && (!bound.partnerId || previous.diaryTurnId || previous.reviewOf) && previous.plan.planningMethod !== 'owner-feedback-v1') {
          // Keep a confirmed draft until an explicit adoption replaces it.
          // A hidden booking is not a reason to block the next readable draft.
          if (previous.researchConfirmation && !consent) continue;
          if (Number.isSafeInteger(previous.fixedDay)) {
            const readable = await available(previous);
            if (readable ? previous.fixedDay >= calendarDay(clock()) : !consent) continue;
          }
          latestDiary = await recentDiary(channel,current);
          if (!latestDiary?.turnId || latestDiary.pending || latestDiary.turnId === previous.diaryTurnId ||
            (latestDiary.question === previous.plan.question && consent?.parentReadable !== false)) continue;
          replaced = previous;
          previous = replaced.previousId ? get(replaced.previousId) : null;
          if (consent?.parentReadable === false) previous = null;
          sameBinding = previous && digest(binding(previous.originChannel)) === previous.bindingHash;
        } else if (!terminal.has(previous.status) || previous.status === 'completed' && !previous.feedback && !consent) continue;
      }
      const observation = current.history.find(e => e.confidence !== 'low');
      const lastObservation = observation?.id;
      // Only carry private feedback forward while its diary can still be read here.
      const canInherit = previous && sameBinding && (!(previous.diaryTurnId || previous.reviewOf) || previous.originChannel === channel && await available(previous));
      const feedback = canInherit && (!(previous.diaryTurnId || previous.reviewOf) || previous.feedback?.kind === 'adjust') ? previous.feedback : null;
      const adjust = feedback?.kind === 'adjust';
      const fromDiary = adjust ? null : latestDiary ?? await recentDiary(channel, current);
      if (fromDiary?.pending) continue;
      if (consent) {
        const held=replaced??previous;
        if (!held || held.id!==consent.parent || held.revision!==consent.parentRevision ||
            (!!(await available(held)))!==consent.parentReadable ||
            fromDiary?.turnId!==consent.turn || fromDiary?.question!==consent.question) continue;
        if (!consent.parentReadable) {
          // Do not pass on a cancelled card's hidden source or predecessor link.
          previous=null; sameBinding=false;
        }
      }
      const diaryTurnId = adjust ? previous.diaryTurnId : fromDiary?.turnId;
      const sourceIds = [...(fromDiary ? [fromDiary.sourceId] : []),
        ...(feedback && (previous.diaryTurnId || previous.reviewOf) ? previous.sourceIds : [])];
      if (new Set(sourceIds).size>8) continue;
      const anchor = digest({lastObservation:diaryTurnId ?? lastObservation, choiceRevision: current.choice.revision, stateChannel:bound.stateChannel,
        supersededBinding: previous && !sameBinding ? previous.id : null,
        adjustment: feedback?.kind === 'adjust' ? feedback.id : null});
      if (db.prepare('SELECT 1 FROM companion_activities WHERE channel=? AND topic=? AND anchor=?')
        .get(bound.stateChannel, candidate.key, anchor)) continue;
      const plan = {
        action: 'exploration_card', title: `为${current.title}整理一个小问题`.slice(0, 100),
        question: adjust ? feedback.note : fromDiary?.question ?? `我想从“${current.title}”的现有原话中，找一个值得继续问的小问题。`,
        why: current.note, successCriterion: '生成一张可核对来源的探索卡',
        planningMethod: adjust ? 'owner-feedback-v1' : fromDiary ? 'diary-next-v1' : 'local-template-v1', realWorldCompletion: false,
      };
      const job = {id: randomUUID(), channel: bound.stateChannel, originChannel: channel,
        bindingHash: digest(bound), interestKey: candidate.key, interestTitle: current.title,
        choiceRevision: current.choice.revision, sourceIds: [...new Set([...sourceIds,...current.sourceIds])].slice(0, 8),
        anchor, plan, ...(canInherit && previous?.reviewOf ? {reviewOf:previous.id} : {}), ...(diaryTurnId ? {diaryTurnId} : {}), previousId: canInherit && previous ? previous.id : null, priorFeedback: previous ? feedback : null,
        ...(consent ? {researchConfirmation:consent.token} : {}),
        status: 'suggested', revision: 0, createdAt: clock(), attempts: 0, result: null,
        feedback: null, error: null, automaticSend: false};
      try { await guard(job); } catch { continue; }
      db.transaction(() => {
        consent?.commitWitness?.(job,settings().localActivities);
        db.prepare('INSERT INTO companion_activities VALUES(?,?,?,?,?)').run(job.id, job.channel, job.interestKey, anchor, JSON.stringify(job));
        if (replaced) {
          replaced.status='cancelled'; replaced.revision++; put(replaced);
          log(replaced,'replanned_from_diary',{replacementId:job.id});
        }
        log(job, 'proposed', {planningMethod: plan.planningMethod}); bump(job.channel);
      })();
      added=true;
    }
    if(added)await calendar(channel);
  }

  async function list(channel, {before = Number.MAX_SAFE_INTEGER, limit = 20} = {}) {
    if (!Number.isSafeInteger(before) || before < 1 || !Number.isInteger(limit) || limit < 1 || limit > 100) fail('activity_invalid');
    const rows = db.prepare('SELECT rowid,data FROM companion_activities WHERE channel=? AND rowid<? AND (COALESCE(json_extract(data,\'$.diaryTurnId\'),json_extract(data,\'$.reviewOf\')) IS NULL OR json_extract(data,\'$.originChannel\')=?) ORDER BY rowid DESC LIMIT ?')
      .all(binding(channel).stateChannel, before, channel, limit + 1), items = [];
    for (const row of rows.slice(0, limit)) {
      const job = JSON.parse(row.data);
      items.push(await available(job) ? {...job, reason: gate(job.channel, job.attempts > 0), result: job.result ?
        {title: job.result.title, completion: job.result.completion, sha256: job.resultHash} : null} :
        {id: job.id, status: job.status, revision: job.revision, contentUnavailable: true});
    }
    return {items, next: rows.length > limit ? rows[limit - 1].rowid : null};
  }
  async function inspect(input) {
    const job = scoped(input);
    let checked;
    try { checked=await guard(job); } catch { return {id:job.id,status:job.status,contentUnavailable:true}; }
    const comparison = await lastChoice(input.channel ?? 'local', job.id);
    const dailyReviews = input.channel === job.originChannel || (!input.channel && job.originChannel === 'local')
      ? await readReviews(job,checked) : [];
    const followup=await previousReviews(job,input.channel??'local');
    return {job,...(followup.length?{followup}:{}),...(dailyReviews.length ? {dailyReviews} : {}),...(comparison ? {comparison} : {}),...(checked.diary?{diary:checked.diary}:{}), attempts: db.prepare('SELECT data FROM companion_activity_attempts WHERE job_id=? ORDER BY seq').all(job.id).map(r => JSON.parse(r.data)),
      history: db.prepare('SELECT data FROM companion_activity_log WHERE job_id=? ORDER BY seq').all(job.id).map(r => JSON.parse(r.data))};
  }
  async function context(channel) {
    const page = await list(channel, {limit: 20});
    const pointer = db.prepare('SELECT selected FROM companion_activity_choices JOIN companion_current_activity_choice USING(signature) WHERE companion_current_activity_choice.origin=?').get(channel);
    const visible = page.items.filter(j => !j.contentUnavailable && j.status !== 'cancelled');
    let picked = null;
    if (pointer) {
      const row = db.prepare('SELECT data FROM companion_activities WHERE id=?').get(pointer.selected);
      const job = row && JSON.parse(row.data);
      if (job?.status === 'suggested' && await lastChoice(channel,job.id)) picked = job;
    }
    const calendarView=await calendar(channel);
    if(picked?.fixedDay>calendarDay(clock()))picked=null;
    const scheduled=calendarView.entries.filter(e=>e.state==='scheduled').slice(0,2);
    const ordered=[];
    for(const e of scheduled)ordered.push(visible.find(j=>j.id===e.id)??get(e.id));
    if(picked&&!ordered.some(j=>j.id===picked.id))ordered.push(picked);
    const pinned=new Set(ordered.map(j=>j.id));
    ordered.push(...visible.filter(j=>!pinned.has(j.id)));
    const projected=[], seenTopics=new Set();
    for (const j of ordered.slice(0,3)) {
      let decision;
      if (j.originChannel===channel && !seenTopics.has(j.interestKey)) {
        const notes=j.status==='suggested' ? await previousReviews(j,channel)
          : reviews.forJob(j.id).length ? await readReviews(j,await guard(j)) : [];
        decision=notes.at(-1);
      }
      seenTopics.add(j.interestKey);
      const slot=scheduled.find(e=>e.id===j.id);
      projected.push({id: j.id, title: j.plan.title, ...(slot?{scheduledDay:slot.day,scheduleAsOf:calendarView.start,question:j.plan.question}:{}), ...(j.id === picked?.id ? {preferred:true,question:j.plan.question} : {}), ...(j.diaryTurnId ? {diaryLinked:true,question:j.plan.question} : {}), status: j.status, sourceIds: j.sourceIds,
        result: j.result, feedback: j.feedback, localOnly: true, skillLearned: false,
        ...(decision ? {dailyDecision:{action:decision.action,reason:decision.reason},question:decision.question} : {})});
    }
    return projected;
  }

  async function start(input) {
    const op = operation(input); if (op.result) return op.result;
    if (closed) fail('activity_closed');
    if (active) fail('activity_busy');
    const job = scoped(input);
    if (job.revision !== input.expectedRevision) fail('activity_stale');
    if (!['suggested', 'failed', 'interrupted'].includes(job.status)) fail('activity_retry_invalid');
    if (job.fixedDay>calendarDay(clock()))fail('activity_not_due');
    if (job.attempts >= 3) fail('activity_retry_limit');
    if (!['normal', 'fail_once'].includes(input.rehearsal ?? 'normal')) fail('activity_invalid');
    await guard(job);
    const reason = gate(job.channel, job.attempts > 0); if (reason !== 'eligible') return {id: job.id, reason};
    const ticket = scheduler?.begin('activity');
    if (scheduler && !ticket) return {id:job.id, reason:'shared_work_wait'};
    job.status = 'running'; job.revision++; job.attempts++; job.error = null;
    const result = receipt(job), p = digest(settings());
    try { db.transaction(() => { if(job.attempts===1&&job.originChannel===(input.channel??'local')) schedules.started(scheduleScope(job.originChannel),job.id,calendarDay(clock())); put(job); log(job, 'started'); reserve(job); bump(job.channel); remember(op, result); })(); } catch (error) { ticket?.(false); throw error; }
    const controller = new AbortController();
    const running = {id: job.id, channel: job.channel, controller, promise: null}; active = running;
    running.promise = run(job, p, controller, input.rehearsal ?? 'normal').finally(() => { ticket?.(job.status === 'completed'); if (active === running) active = null; });
    return result;
  }
  async function run(job, policyHash, controller, rehearsal) {
    let attempt, seq, timer;
    const signal = controller.signal;
    try {
      const {originals} = await guard(job); signal.throwIfAborted();
      const captured = originals.map(o => ({id: o.eventId, text: o.text.slice(0, 4000), truncated: o.text.length > 4000, sha256: digest(o.text)}));
      const request = {format: 'interest-activity-request-v1', plan: job.plan,
        interest: {key: job.interestKey, title: job.interestTitle}, sources: captured,
        feedback: job.priorFeedback, tools: [], network: false};
      const previous = db.prepare("SELECT data FROM companion_activity_attempts WHERE job_id=? AND json_extract(data,'$.received') IS NOT NULL ORDER BY seq DESC LIMIT 1").get(job.id);
      const received = previous ? JSON.parse(previous.data) : null;
      attempt = {number: job.attempts, at: clock(), request, requestHash: digest(request), received: null, status: 'running', rehearsal, executor: 'local-recorder'};
      seq = Number(db.prepare('INSERT INTO companion_activity_attempts(job_id,data) VALUES(?,?)').run(job.id, JSON.stringify(attempt)).lastInsertRowid);
      let artifact;
      if (received && received.requestHash === attempt.requestHash) {
        artifact = received.received; attempt.reusedReceivedResult = true;
      } else {
        if (rehearsal === 'fail_once' && job.attempts === 1) fail('activity_rehearsal_failure');
        const timeout = new Promise((_, reject) => {
          const abort = () => reject(signal.reason ?? Error('activity_cancelled'));
          signal.addEventListener('abort', abort, {once: true});
          timer = setTimeout(() => controller.abort(Error('activity_timeout')), timeoutMs);
        });
        artifact = await Promise.race([executor({request, signal}), timeout]);
        signal.throwIfAborted();
        // The closed offline executor may only return the requested worksheet,
        // with exactly the captured sources. A forged skill claim is rejected.
        if (JSON.stringify(artifact) !== JSON.stringify(await recordExploration({request, signal}))) fail('activity_result_invalid');
      }
      attempt.received = artifact; attempt.status = 'received'; updateAttempt(seq, attempt);
      await checkpoint('received', job.id);
      const version = revision(job.channel);
      await guard(job); signal.throwIfAborted();
      if (version !== revision(job.channel)) fail('activity_stale');
      if (digest(settings()) !== policyHash) fail('activity_stale');
      const current = get(job.id);
      if (current.status !== 'running' || current.revision !== job.revision) fail('activity_stale');
      job.result = artifact; job.resultHash = digest(artifact); job.completedAt = clock();
      job.status = 'completed'; job.revision++;
      attempt.status = 'completed'; attempt.finishedAt = clock();
      db.transaction(() => { put(job); updateAttempt(seq, attempt); log(job, 'completed', {resultHash: job.resultHash}); bump(job.channel); })();
    } catch (error) {
      const current = get(job.id);
      if (attempt) { attempt.status = current.status === 'cancelled' ? 'cancelled' : 'failed'; attempt.error = String(error.message); updateAttempt(seq, attempt); }
      if (current.status === 'running' && current.revision === job.revision) {
        current.status = closed ? 'interrupted' : 'failed'; current.error = String(error.message); current.revision++;
        save(current, current.status);
      }
    } finally { clearTimeout(timer); }
  }
  function cancel(input) {
    const op = operation(input); if (op.result) return op.result;
    const job = scoped(input); if (job.revision !== input.expectedRevision) fail('activity_stale');
    if (terminal.has(job.status)) fail('activity_retry_invalid');
    job.status = 'cancelled'; job.revision++;
    const result = receipt(job);
    db.transaction(() => { put(job); log(job, 'cancelled'); bump(job.channel); remember(op, result); })();
    if (active?.id === job.id) active.controller.abort(Error('activity_cancelled'));
    return result;
  }
  async function feedback(input) {
    const op = operation(input); if (op.result) return op.result;
    const job = scoped(input); if (job.revision !== input.expectedRevision) fail('activity_stale');
    if (job.status !== 'completed' || job.feedback) fail('activity_feedback_invalid');
    if (!['helpful', 'adjust', 'not_useful'].includes(input.kind)) fail('activity_invalid');
    await guard(job);
    job.feedback = {id: randomUUID(), kind: input.kind, note: text(input.note, 600),
      at: clock(), origin: 'owner_report', skillLearned: false};
    job.revision++;
    const result = receipt(job);
    db.transaction(() => { put(job); log(job, 'feedback', {feedback: job.feedback}); bump(job.channel); remember(op, result); })();
    return result;
  }
  async function choiceEvidence(job, channel) {
    if (job.originChannel !== channel || job.channel !== binding(channel).stateChannel) return null;
    let checked;
    try { checked = await guard(job); } catch { return null; }
    let previous = job.previousId ? get(job.previousId) : null;
    if (previous && (previous.originChannel !== channel || !await available(previous))) previous = null;
    const feedback = previous?.feedback;
    const usesAdjustment = job.plan.planningMethod === 'owner-feedback-v1';
    if (usesAdjustment && (!feedback || feedback.id !== job.priorFeedback?.id)) return null;
    const original = checked.originals[0];
    return {
      id: job.id, title: job.interestTitle, question: job.plan.question, usesAdjustment,
      diaryQuestion: checked.diary?.question ?? null, diaryQuotes: checked.diary?.evidence ?? [],
      source: original ? {id:original.eventId, excerpt:original.text.slice(0,400), truncated:original.text.length>400} : null,
      earlierQuestion: previous?.plan.question ?? null, outcome: previous?.status ?? null,
      completion: previous?.result?.completion ?? null, feedback: feedback ? {kind:feedback.kind,note:feedback.note} : null,
    };
  }

  async function ranked(channel) {
    const stateChannel = binding(channel).stateChannel, version = revision(stateChannel), head = await sources.head();
    const rows = db.prepare(`SELECT data FROM companion_activities WHERE channel=? AND json_extract(data,'$.originChannel')=?
      AND json_extract(data,'$.status')='suggested' ORDER BY rowid`).all(stateChannel,channel);
    const candidates = [], created=new Map(), dates=new Map();
    for (const row of rows) {
      const job=JSON.parse(row.data);
      if (!reviewScope(job)) continue;
      const evidence = await choiceEvidence(job, channel);
      if (evidence) { candidates.push(evidence); created.set(job.id,job.createdAt); if(Number.isSafeInteger(job.fixedDay))dates.set(job.id,job.fixedDay); }
    }
    if (version !== revision(stateChannel) || head !== await sources.head()) fail('activity_stale');
    const original=compareActivities(candidates);
    const ordered=scheduledOrder(original.ordered,created,calendarDay(clock()));
    const today=calendarDay(clock());
    const eligible=ordered.filter(item=>item.level>0&&!(dates.get(item.id)>today));
    const selected=eligible.find(item=>dates.get(item.id)===today)??eligible[0];
    const explained=ordered.map(item=>dates.get(item.id)>=today
      ? {...item,why:'你约在 '+dayLabel(dates.get(item.id))+'。'+item.why} : item);
    return {ordered:explained,selectedId:selected?.id??null,dates,
      tied:original.tied && selected?.why===original.ordered[0]?.why && selected?.id===original.selectedId};
  }

  async function choose(channel, comparison) {
    const stateChannel=binding(channel).stateChannel;
    comparison??=await ranked(channel);
    db.transaction(() => {
      const pointer = db.prepare('SELECT signature FROM companion_current_activity_choice WHERE origin=?').get(channel);
      if (!comparison.selectedId) {
        if (pointer) { db.prepare('DELETE FROM companion_current_activity_choice WHERE origin=?').run(channel); bump(stateChannel); }
        return;
      }
      // Save only references and fingerprints. Reopen every source before displaying an old comparison.
      const {selectedId,tied,ordered} = comparison;
      const basis = {selectedId,tied,entries:ordered.map(({level,why,...evidence}) =>
        ({id:evidence.id,hash:digest(evidence),level,why}))};
      const signature = digest(['activity-choice-v1',binding(channel),basis]);
      db.prepare('INSERT OR IGNORE INTO companion_activity_choices VALUES(?,?,?,?)')
        .run(signature,channel,comparison.selectedId,JSON.stringify(basis));
      if (pointer?.signature !== signature) {
        db.prepare('INSERT OR REPLACE INTO companion_current_activity_choice VALUES(?,?)').run(channel,signature);
        bump(stateChannel);
      }
    })();
    const {dates,...result}=comparison;
    return result;
  }

  async function book(input){
    const job=scoped(input),channel=input.channel??'local';
    if(job.originChannel!==channel||!diaryEnabled(channel))fail('activity_missing');
    await guard(job);
    const op=operation(input);
    if(op.result)return op.result;
    if(job.revision!==input.expectedRevision||job.status!=='suggested')fail('activity_stale');
    const today=calendarDay(clock()),day=input.day===null?null:appointmentDay(input.day,today);
    const rankedNow=await ranked(channel);
    if(day!==null){
      const item=rankedNow.ordered.find(e=>e.id===job.id);
      if(!item?.level)fail('activity_stale');
      if((day===today&&schedules.used(scheduleScope(channel),today))||
         [...rankedNow.dates].some(([id,value])=>id!==job.id&&value===day))fail('activity_date_taken');
    }
    let result;
    db.transaction(()=>{
      if((job.fixedDay??null)!==day){
        if(day===null)delete job.fixedDay;else job.fixedDay=day;
        job.revision++;
        put(job);log(job,'appointment',{day});bump(job.channel);
      }
      result=receipt(job);remember(op,result);
    })();
    await calendar(channel);
    return result;
  }

  function statusOf(id) {
    return db.prepare("SELECT json_extract(data,'$.status') AS status FROM companion_activities WHERE id=?").get(id)?.status??null;
  }
  async function calendar(channel,comparison) {
    const today=calendarDay(clock()),start=dayLabel(today);
    if(!diaryEnabled(channel))return {start,entries:[]};
    const scope=scheduleScope(channel);
    comparison??=await ranked(channel);
    const used=schedules.used(scope,today);
    const entries=assignDays(comparison.ordered.map(({level,why,...e})=>({id:e.id,level,why,hash:digest(e)})),today,used,comparison.dates);
    if(!diaryEnabled(channel)||scope!==scheduleScope(channel)||today!==calendarDay(clock()))fail('activity_stale');
    schedules.save(scope,clock(),entries,used,statusOf);
    return {start,entries:entries.map((e,i)=>({id:e.id,title:comparison.ordered[i].title,question:comparison.ordered[i].question,
      day:e.day===null?null:dayLabel(e.day),state:e.state,why:e.why})).sort((a,b)=>Number(a.day===null)-Number(b.day===null)||(a.day??'').localeCompare(b.day??''))};
  }

  async function scheduleHistory(channel,id) {
    const job=scoped({channel,id});
    if(job.originChannel!==channel||!diaryEnabled(channel)||!await available(job))return {items:[]};
    await calendar(channel);
    const scope=scheduleScope(channel), version=revision(job.channel), head=await sources.head();
    const proofs=new Map(), snapshots=new Map(), items=[];
    async function readable(seq) {
      if(!seq)return true;
      if(snapshots.has(seq))return snapshots.get(seq);
      for(const entry of schedules.entries(scope,seq)){
        if(!proofs.has(entry.id)){
          const row=db.prepare('SELECT data FROM companion_activities WHERE id=?').get(entry.id);
          const item=row&&JSON.parse(row.data);
          proofs.set(entry.id,item&&reviewScope(item)?await choiceEvidence(item,channel):null);
        }
        const proof=proofs.get(entry.id);
        if(!proof||digest(proof)!==entry.hash){snapshots.set(seq,false);return false;}
      }
      snapshots.set(seq,true);return true;
    }
    const label=e=>e?.day!=null?dayLabel(e.day):e?.state==='held'?'暂缓':e?.state==='waiting'?'候排':'未排期';
    for(const row of schedules.history(scope,id)){
      if(!await readable(row.seq)||!await readable(row.previous))continue;
      const move=JSON.parse(row.data);
      const cause=move.cause?proofs.get(move.cause):null;
      items.push({at:row.at,from:label(move.from),to:label(move.to),reason:move.reason,status:move.status,
        evidence:proofs.get(id),cause:cause?{...cause,why:(schedules.entries(scope,row.seq).find(e=>e.id===cause.id)?.why??null)}:null});
    }
    if(version!==revision(job.channel)||head!==await sources.head()||scope!==scheduleScope(channel)||!diaryEnabled(channel))return {items:[]};
    return {items};
  }

  const checkedSchedules=new Map();
  async function maintainSchedule(channel) {
    const stamp=digest([binding(channel),revision(binding(channel).stateChannel),calendarDay(clock()),await sources.head(),diaryEnabled(channel)]);
    if(checkedSchedules.get(channel)===stamp)return;
    await calendar(channel);
    checkedSchedules.set(channel,stamp);
  }

  async function lastChoice(channel, id) {
    const row = db.prepare('SELECT basis FROM companion_activity_choices WHERE origin=? AND selected=? ORDER BY signature=(SELECT signature FROM companion_current_activity_choice WHERE origin=companion_activity_choices.origin) DESC,rowid DESC LIMIT 1').get(channel,id);
    if (!row) return null;
    const stateChannel = binding(channel).stateChannel, version = revision(stateChannel), head = await sources.head();
    const {selectedId,tied,entries} = JSON.parse(row.basis);
    const ordered = [];
    for (const entry of entries) {
      const item = db.prepare('SELECT data FROM companion_activities WHERE id=?').get(entry.id);
      const evidence = item && await choiceEvidence(JSON.parse(item.data),channel);
      if (!evidence || digest(evidence) !== entry.hash) return null;
      ordered.push({...evidence,level:entry.level,why:entry.why});
    }
    if (version !== revision(stateChannel) || head !== await sources.head()) return null;
    return {selectedId,tied,ordered};
  }

  function reviewScope(job) {
    if (!diaryEnabled(job.originChannel)) return false;
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='companion_evaluations'").get()) return true;
    const foreign=db.prepare("SELECT 1 FROM companion_evaluations WHERE json_extract(data,'$.sourceId')=? AND json_extract(data,'$.channel')<>? LIMIT 1");
    return !job.sourceIds.some(id=>foreign.get(id,job.originChannel));
  }

  async function previousReviews(job,channel) {
    if (!job.previousId || job.originChannel!==channel || !reviews.forJob(job.previousId).length) return [];
    const row=db.prepare('SELECT data FROM companion_activities WHERE id=?').get(job.previousId);
    if (!row) return [];
    const parent=JSON.parse(row.data);
    if(parent.originChannel!==channel)return [];
    let checked;try {checked=await guard(parent);} catch {return [];}
    return readReviews(parent,checked,job.id);
  }

  async function readReviews(job,checked,forChild) {
    const saved=reviews.forJob(job.id);
    if (!saved.length || !reviewScope(job)) return [];
    const head=await sources.head(), version=revision(job.channel), visible=[];
    for (const row of saved) {
      const data=JSON.parse(row.data);
      if (forChild && data.childId!==forChild) continue;
      let childDiary;
      if (data.childId) {
        const childRow=db.prepare('SELECT data FROM companion_activities WHERE id=?').get(data.childId);
        if(!childRow)continue;
        const child=JSON.parse(childRow.data);
        if (child.originChannel!==job.originChannel || !reviewScope(child)) continue;
        try { childDiary=(await guard(child)).diary; } catch { continue; }
      }
      if (data.feedbackId && data.feedbackId!==job.feedback?.id) continue;
      const evidence=[{speaker:'上次的小问题',text:job.plan.question},{speaker:'当时的结果',text:data.outcome}];
      if (data.feedbackId) evidence.push({speaker:'你当时的反馈',text:job.feedback.note});
      evidence.push(...diaryEvidence(checked.originals));
      for(const quote of childDiary?.evidence??[])if(!evidence.some(e=>e.speaker===quote.speaker&&e.text===quote.text)) evidence.push(quote);
      visible.push({seq:row.seq,at:row.at,action:data.action,reason:data.reason,question:data.question,evidence});
    }
    return head===await sources.head() && version===revision(job.channel) && reviewScope(job) ? visible : [];
  }

  async function reviewDue() {
    if (closed || settings().paused) return;
    for (const ticket of reviews.due(clock())) {
      const row=db.prepare('SELECT data FROM companion_activities WHERE id=?').get(ticket.job);
      if (!row) { reviews.finish(ticket); continue; }
      const job=JSON.parse(row.data), head=await sources.head(), version=revision(job.channel);
      if (gate(job.channel,true)!=='eligible' || !reviewScope(job) || !await available(job)) {
        reviews.retry(ticket,clock()+60000); continue;
      }
      // A newer card may already have been proposed by a diary entry or by immediate owner feedback.
      const latest=JSON.parse(db.prepare('SELECT data FROM companion_activities WHERE channel=? AND topic=? ORDER BY rowid DESC LIMIT 1')
        .get(job.channel,job.interestKey).data);
      let existing=null;
      if (latest.id!==job.id) {
        const direct=db.prepare("SELECT data FROM companion_activities WHERE channel=? AND topic=? AND json_extract(data,'$.previousId')=? AND json_extract(data,'$.originChannel')=? ORDER BY rowid DESC LIMIT 1")
          .get(job.channel,job.interestKey,job.id,job.originChannel);
        if (!direct) { reviews.finish(ticket); continue; }
        existing=JSON.parse(direct.data);
      }
      if (existing && (!reviewScope(existing) || !await available(existing))) {
        reviews.retry(ticket,clock()+60000); continue;
      }
      const used=new Set(db.prepare("SELECT DISTINCT json_extract(data,'$.plan.question') AS question FROM companion_activities WHERE channel=? AND topic=? AND json_extract(data,'$.originChannel')=? AND json_extract(data,'$.plan.question') IN (SELECT value FROM json_each(?))")
        .all(job.channel,job.interestKey,job.originChannel,JSON.stringify(job.result?.nextQuestions??[])).map(r=>r.question));
      const decision=existing && !['suggested','running'].includes(existing.status)
        ? {action:'hold',reason:'这个方向已有后续活动和自己的记录，这次不再安排一张卡。',question:null}
        : decideActivityReview(job,used,existing?.plan.question);
      if (head!==await sources.head() || version!==revision(job.channel) || !reviewScope(job) || settings().paused) continue;
      const at=clock();
      const childId=decision.action==='hold' ? null : existing?.id ?? randomUUID();
      const outcome=job.status==='completed' ? job.result.completion : job.status==='cancelled'?'活动已取消。':job.status==='failed'?'本次整理失败。':'本次整理中断。';
      // The child, the diary decision and acknowledging the exact receipt share one commit.
      db.transaction(()=>{
        if (!reviews.finish(ticket).changes) return;
        if (childId && !existing) {
          const anchor=digest(['next-day-review',job.id,ticket.seq]);
          const child={id:childId,channel:job.channel,originChannel:job.originChannel,bindingHash:job.bindingHash,
            interestKey:job.interestKey,interestTitle:job.interestTitle,choiceRevision:job.choiceRevision,
            sourceIds:job.sourceIds,anchor,reviewOf:job.id,previousId:job.id,priorFeedback:job.feedback,diaryTurnId:job.diaryTurnId,...(job.journalPage?{journalPage:job.journalPage}:{}),
            plan:{...job.plan,question:decision.question,why:decision.reason,planningMethod:decision.action==='adjust'?'owner-feedback-v1':'review-next-v1'},
            status:'suggested',revision:0,createdAt:at,attempts:0,result:null,feedback:null,error:null,automaticSend:false};
          db.prepare('INSERT INTO companion_activities VALUES(?,?,?,?,?)').run(child.id,child.channel,child.interestKey,anchor,JSON.stringify(child));
          log(child,'proposed',{planningMethod:child.plan.planningMethod});
        }
        const reason=existing && childId ? decision.reason+' 已沿用之前的活动卡。' : decision.reason;
        reviews.save(ticket,at,{...decision,reason,childId,outcome,feedbackId:job.feedback?.id??null});
        bump(job.channel);
      })();
    }
  }

  async function tick() {
    await reviewDue();
    const busy = () => active ? {channel: active.channel, id: active.id} : null;
    if (closed || active || !settings().localActivities) return busy();
    const rows = db.prepare("SELECT rowid,channel,json_extract(data,'$.originChannel') AS origin FROM companion_activities WHERE rowid>? AND json_extract(data,'$.status')='suggested' ORDER BY rowid LIMIT 100").all(automaticCursor);
    const considered = new Set();
    for (const row of rows) {
      automaticCursor = row.rowid;
      if (gate(row.channel) !== 'eligible' || considered.has(row.origin)) continue;
      considered.add(row.origin);
      if(schedules.used(scheduleScope(row.origin),calendarDay(clock())))continue;
      const comparison=await ranked(row.origin);
      const plan=await calendar(row.origin,comparison);
      const due=plan.entries.find(e=>e.day===plan.start);
      if (!due) continue;
      await choose(row.origin,comparison);
      const job = get(due.id);
      await start({id:job.id,channel:row.origin,expectedRevision:job.revision,operationId:'auto-activity-'+job.id});
      automaticCursor=0; return busy();
    }
    if(rows.length<100)automaticCursor=0;
    return null;
  }
  return {journalCardReceipt, adoptJournalPage, previewDraft, acceptDraft, propose, choose, book, calendar, maintainSchedule, scheduleHistory, list, inspect, context, start, cancel, feedback, tick,
    async wait(id) { if (active?.id === id) await active.promise; return receipt(get(id)); },
    async close() { closed = true; if (active) { active.controller.abort(Error('activity_closed')); await active.promise; } },
  };
}
