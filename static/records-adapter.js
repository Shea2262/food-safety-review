/* Route the existing UI to its approved, archived records on GitHub Pages. */
(() => {
  const nativeFetch = window.fetch.bind(window);
  const root = new URL('../', document.currentScript.src);
  const data = nativeFetch(new URL('records.json', root)).then(async response => {
    if (!response.ok) throw new Error('研判资料不可用');
    const exported = await response.json();
    return exported.cases;
  });
  const key = 'food-record-playback-v2';
  const details = new Map();
  function detail(entry) {
    if (!entry.detail) return Promise.resolve(entry);
    if (!details.has(entry.detail)) {
      const request = nativeFetch(new URL('cases/' + encodeURIComponent(entry.detail), root)).then(response => {
        if (!response.ok) throw new Error('研判资料不可用');
        return response.json();
      }).catch(error => { details.delete(entry.detail); throw error; });
      details.set(entry.detail, request);
    }
    return details.get(entry.detail);
  }
  const phaseLabels = {
    input:'核对任务材料与关联关系', video:'逐视频视觉核验', analysis:'多Agent研判',
    reports:'综合报告生成', acceptance:'报告审核'
  };

  const json = (data, status=200, message='ok') => new Response(
    JSON.stringify({success:status<400,message,data}),
    {status,headers:{'Content-Type':'application/json; charset=utf-8'}}
  );
  const missing = () => json(null,404,'记录不存在');
  const queryMatches = (value, filter) => !filter || String(value ?? '').toLowerCase().includes(filter.toLowerCase());
  function page(rows, q) {
    const offset = Math.max(0, Number(q.get('offset')) || 0);
    const limit = Math.min(100, Math.max(1, Number(q.get('limit')) || 20));
    return {items:rows.slice(offset,offset+limit),total:rows.length,offset,limit};
  }
  function playbacks() {
    try { return JSON.parse(sessionStorage.getItem(key) || '{}'); } catch { return {}; }
  }
  function displayJob(entry, states) {
    const {job, stage_events} = entry;
    const start = states[job.job_id];
    if (!start) return null;
    const phases = [...new Set(stage_events.map(event => event.stage))]
      .filter(stage => Object.hasOwn(phaseLabels,stage));
    const index = Math.floor((Date.now()-start)/4500);
    if (index >= phases.length) return job;
    return {...job,status:'running',stage:phaseLabels[phases[Math.max(0,index)]],completed_at:null,
      risk_level:null,attention_level:null,evidence_hash:null};
  }
  function displayTask(entry, job) {
    const complete = job?.status === 'completed';
    return {...entry.task,workflow_status:job?.status ?? 'pending',latest_job_id:job?.job_id ?? null,
      risk_level:complete ? entry.task.risk_level : null,attention_level:complete ? entry.task.attention_level : null};
  }
  function jobCounts(jobs) {
    return Object.fromEntries(['queued','running','completed','failed'].map(k=>[k,jobs.filter(j=>j.status===k).length]));
  }
  function searchTask(t,q) {
    return queryMatches([t.task_id,t.target_name,t.inspection_matter,t.test_items].join(' '),q.get('keyword'))
      && queryMatches(t.target_name,q.get('subject'))
      && queryMatches(t.test_items.join(' '),q.get('test_item'))
      && (!q.get('risk_level') || [t.risk_level,t.attention_level].includes(q.get('risk_level')))
      && (!q.get('workflow_status') || t.workflow_status===q.get('workflow_status'))
      && (!q.get('conclusion') || (t.workflow_status==='completed' && q.get('conclusion')===(t.abnormal_quick_count?'不合格':'合格')))
      && (!q.get('date_from') || t.inspection_date>=q.get('date_from'))
      && (!q.get('date_to') || t.inspection_date<=q.get('date_to'));
  }
  function reportFile(report, type) {
    const headers={'Content-Type':type==='json'?'application/json; charset=utf-8':'text/markdown; charset=utf-8'};
    const md = ['# 研判报告',report.attention_level,report.risk_summary,
      ...(report.risk_factors||[]).map(v=>'- '+v),report.recommended_action].filter(Boolean).join('\n\n');
    return new Response(type==='json' ? JSON.stringify(report,null,2) : md,{headers});
  }

  window.fetch = async function(input, options) {
    const url = new URL(typeof input==='string'||input instanceof URL ? input : input.url, location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith('/api/v1/')) return nativeFetch(input, options);
    const method=options?.method || input?.method || 'GET';
    const records=await data;
    const route=url.pathname.slice('/api/v1/'.length).split('/').map(decodeURIComponent);
    const q=url.searchParams;
    const [group,id,operation,file]=route;
    const active=playbacks();
    const taskViews=records.map(record=>({record,job:displayJob(record,active)}));
    const jobs=taskViews.map(view=>view.job).filter(Boolean);
    const tasks=taskViews.map(({record,job})=>displayTask(record,job));
    const entry=records.find(r=>[r.task.task_id,r.job.job_id,r.video.id].includes(id));
    const job=entry&&displayJob(entry,active);

    if (method==='POST') {
      if (group==='tasks' && operation==='jobs' && entry?.task.task_id===id) {
        if (job?.status==='running') return json(job,202);
        active[entry.job.job_id]=Date.now();
        sessionStorage.setItem(key,JSON.stringify(active));
        return json(displayJob(entry,active),202);
      }
      return json(null,405,'此入口提供研判记录查看');
    }
    if (method!=='GET') return json(null,405,'无效请求');

    if (group==='tasks') {
      if (!id) return json(page(tasks.filter(t=>searchTask(t,q)),q));
      if (!entry) return missing();
      const task=displayTask(entry,job);
      if (!operation) return json(task);
      if (operation==='workspace') {
        const {workspace}=await detail(entry);
        const workflow={...workspace.workflow,workflow_status:task.workflow_status,latest_job_id:task.latest_job_id};
        const job_records=job ? [job] : [];
        if (job?.status==='completed') return json({...workspace,job_records,workflow});
        return json({...workspace,job_records,workflow,report_job_id:null,report_content:null,reports:[],reviews:[],
          groups:workspace.groups.map((group,index)=>index<4 ? group : {...group,records:[]})});
      }
      if (operation==='video-annotations') return json((await detail(entry)).annotations);
      if (operation==='video') return nativeFetch(new URL('media/'+entry.video.id+'.mp4',root),options);
    }
    if (group==='videos') {
      if (!id) return json(page(records.map(r=>r.video).filter(v=>(!q.get('task_id')||v.task_id===q.get('task_id'))
        &&queryMatches([v.id,v.title,v.task_id].join(' '),q.get('keyword'))),q));
      if (!entry) return missing();
      if (operation==='annotations') return json((await detail(entry)).annotations);
      if (operation==='content') return nativeFetch(new URL('media/'+entry.video.id+'.mp4',root),options);
    }
    if (group==='quick-tests') {
      const rows=records.flatMap(r=>r.quick_tests || r.workspace.quick_tests);
      if (!id) return json(page(rows.filter(r=>(!q.get('task_id')||r.task_id===q.get('task_id'))&&
        (!q.get('result_conclusion')||r.result_conclusion===q.get('result_conclusion'))&&
        queryMatches([r.task_id,r.sample_id,r.test_item,r.target_name].join(' '),q.get('keyword'))),q));
      const v=rows.find(r=>r.quick_test_result_id===id);
      if (v&&!operation) return json(v);
    }
    if (group==='jobs') {
      if (!id) return json(page(jobs,q).items);
      if (!job || entry.job.job_id!==id) return missing();
      if (!operation) return json(job);
      if (operation==='result' && job.status==='completed') return json((await detail(entry)).result);
      if (operation==='video-review' && job.status==='completed') {
        const {video_review}=await detail(entry);
        return video_review ? json(video_review) : missing();
      }
      if (operation==='materials') return json([]);
      if (operation==='reports' && file && job.status==='completed') {
        const format=file.split('.').at(-1);
        if (['json','md'].includes(format)) {
          const type=file.slice(0,-format.length-1);
          const report=(await detail(entry)).result.reports.find(item=>item.report_type===type);
          if (report) return reportFile(report,format);
        }
      }
    }
    if (group==='report-search') {
      const visible=jobs.filter(j=>queryMatches(j.subject,q.get('subject')) &&
        (!q.get('status')||j.status===q.get('status')) &&
        (!q.get('risk_level')||[j.risk_level,j.attention_level].includes(q.get('risk_level'))) &&
        (!q.get('date_from')||j.submitted_at.slice(0,10)>=q.get('date_from')) &&
        (!q.get('date_to')||j.submitted_at.slice(0,10)<=q.get('date_to')));
      return json({...page(visible,q),counts:jobCounts(jobs)});
    }
    if (group==='health') {
      return json({status:'ready',model:{status:'offline',message:'此入口提供已保存的研判记录'},
        blockchain:{status:'offline',blockers:[]},jobs:jobCounts(jobs),timestamp:jobs.at(-1)?.completed_at});
    }
    if (group==='platform' && id==='summary') return json({ready:0,syncing:0,pending:tasks.length,failed:0});
    if (group==='miniprogram' && id==='records' && !operation) return json({items:[],total:0});
    return missing();
  };
})();
