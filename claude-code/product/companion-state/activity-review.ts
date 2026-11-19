import type Database from 'better-sqlite3';

const day = 86400000;
const shanghaiOffset = 8 * 3600000;
export const nextDiaryDay = (at:number) =>
  (Math.floor((at + shanghaiOffset) / day) + 1) * day - shanghaiOffset;

type Job = {id:string; status:string; completedAt?:number; attempts:number; plan:{question:string};
  result?:{nextQuestions:string[]; completion:string}|null; feedback?:{id:string;kind:string;note:string}|null};
type Decision = {action:'continue'|'adjust'|'hold'; reason:string; question:string|null};

export function decideActivityReview(job:Job, used:Set<string>, existingQuestion?:string):Decision {
  const hold = (reason:string):Decision => ({action:'hold',reason,question:null});
  if(job.status !== 'completed' || !job.result)
    return hold('上次没有留下完成回执，先停在原卡，保留已有的尝试记录。');
  if(job.feedback?.kind === 'not_useful')
    return hold('你说上次的办法没帮上忙，先把这个方向放一放。');
  if(job.feedback?.kind === 'adjust')
    return {action:'adjust',reason:'上次的卡已经完成，你指出了具体改法，接下来按这条反馈试。',question:job.feedback.note};
  if(!job.feedback)
    return hold('上次的卡已经完成。还没有反馈，先等一等。');
  const question = existingQuestion || job.result.nextQuestions.find(q=>/[?？]$/.test(q.trim()) && !used.has(q) && q!==job.feedback?.note && q!==job.plan.question);
  return question ? {action:'continue',reason:'你觉得上次有帮助，接着整理一个还可以追问的问题。',question}
    : hold('上次的办法有帮助，留下的问题都已安排过，等有新线索再继续。');
}

const results = ['completed','failed','interrupted','restart_interrupted','cancelled'];
type Ticket = {job:string; seq:number; due:number};
export function openActivityReviews(db:Database.Database) {
  const init = db.transaction(()=>{
    const existing=db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='companion_review_queue'").get();
    db.exec(`CREATE TABLE IF NOT EXISTS companion_review_queue(job TEXT PRIMARY KEY,seq INTEGER NOT NULL,due INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS companion_review_due ON companion_review_queue(due,seq);
      CREATE TABLE IF NOT EXISTS companion_activity_reviews(seq INTEGER PRIMARY KEY,job TEXT NOT NULL,at INTEGER NOT NULL,data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS companion_review_job ON companion_activity_reviews(job,at,seq);
      CREATE INDEX IF NOT EXISTS companion_activity_topic ON companion_activities(channel,topic);`);
    if (existing) return;
    // Only bring forward the latest finished attempt in each active lineage; leave old logs untouched.
    const historical=db.prepare(`SELECT a.data,
      (SELECT MAX(l.seq) FROM companion_activity_log l WHERE l.job_id=a.id AND json_extract(l.data,'$.kind') IN
        ('completed','failed','interrupted','restart_interrupted','cancelled','feedback')) AS seq
      FROM companion_activities a WHERE json_extract(a.data,'$.attempts')>0
      AND json_extract(a.data,'$.status') IN ('completed','failed','interrupted','cancelled')
      AND NOT EXISTS(SELECT 1 FROM companion_activities b WHERE b.channel=a.channel AND b.topic=a.topic AND b.rowid>a.rowid
        AND NOT (json_extract(b.data,'$.previousId') IS a.id AND json_extract(b.data,'$.status')='suggested'))`).all() as {data:string;seq:number|null}[];
    for(const row of historical){
      if(row.seq===null)continue;
      const log=db.prepare('SELECT data FROM companion_activity_log WHERE seq=?').get(row.seq) as {data:string};
      const event=JSON.parse(log.data);
      schedule(JSON.parse(row.data),event.kind,event.at,row.seq);
    }
  });

  function schedule(job:Job,kind:string,at:number,seq:number) {
    if(kind==='started'){
      db.prepare('DELETE FROM companion_review_queue WHERE job=?').run(job.id);
      return;
    }
    if(!job.attempts || !(results.includes(kind)||kind==='feedback'))return;
    db.prepare('INSERT OR REPLACE INTO companion_review_queue VALUES(?,?,?)')
      .run(job.id,seq,nextDiaryDay(job.completedAt??at));
  }
  init();
  return {
    schedule,
    due:(now:number)=>db.prepare('SELECT * FROM companion_review_queue WHERE due<=? ORDER BY due,seq LIMIT 16').all(now) as Ticket[],
    retry:(ticket:Ticket,at:number)=>db.prepare('UPDATE companion_review_queue SET due=? WHERE job=? AND seq=?').run(at,ticket.job,ticket.seq),
    finish:(ticket:Ticket)=>db.prepare('DELETE FROM companion_review_queue WHERE job=? AND seq=?').run(ticket.job,ticket.seq),
    save:(ticket:Ticket,at:number,details:object)=>db.prepare('INSERT INTO companion_activity_reviews VALUES(?,?,?,?)')
      .run(ticket.seq,ticket.job,at,JSON.stringify(details)),
    forJob:(id:string)=>db.prepare('SELECT seq,at,data FROM companion_activity_reviews WHERE job=? ORDER BY at,seq').all(id) as {seq:number;at:number;data:string}[],
  };
}
