/* Independent task documents keep forms, playback and asynchronous results isolated. */
(() => {
  const params = new URLSearchParams(location.search);
  const kind = params.get('workspace');
  const id = params.get('id');
  const names = {dashboard:'工作台','quick-tests':'快检记录',tasks:'研判任务',videos:'视频证据',reports:'研判报告',status:'系统状态'};
  const labels = {task:'任务', 'video-task':'视频', quick:'快检', job:'报告', materials:'附件', video:'视频','video-review':'视频证据'};
  const origin = location.origin;
  if (kind) {
    document.documentElement.classList.add('workspace-document');
    window.routeWorkPage = (type, key, index, label) => {
      if (type === 'task' && String(key) !== id) {
        parent.postMessage({type:'food-work-open', kind:type, id:String(key), index, label}, origin);
        return true;
      }
      if (['materials','video-review','video-task'].includes(type) && typeof state !== 'undefined' && state.taskWorkspace) {
        renderWorkspace(type==='materials'?5:-2);
        return true;
      }
      // Report, image and video details remain inside the current task.
      return false;
    };
    document.addEventListener('DOMContentLoaded', () => {
      if (kind !== 'task') return;
      const back = document.createElement('button');
      back.className='text-button task-detail-back';back.textContent='返回任务';
      back.addEventListener('click',()=>openWorkspace(id));
      document.querySelector('#modal-backdrop .modal>header').append(back);
    });
    document.addEventListener('click', event => {
      const quick = event.target.closest('[data-quick-task]');
      const target = event.target.closest('[data-view-target],[data-view]');
      if (!quick && !target) return;
      event.preventDefault(); event.stopImmediatePropagation();
      parent.postMessage({type:'food-view-open', view:quick?'quick-tests':target.dataset.viewTarget||target.dataset.view, taskId:quick?.dataset.quickTask}, origin);
    }, true);
    document.addEventListener('input', () => {
      const form=document.querySelector('#review-form');
      if(form)parent.postMessage({type:'food-work-dirty',dirty:[...form.querySelectorAll('input,textarea,select')].some(el=>el.value!==(el.tagName==='SELECT'?[...el.options].find(o=>o.defaultSelected)?.value||el.options[0]?.value:el.defaultValue))},origin);
    });
    window.addEventListener('message', event => {
      if (event.origin !== origin || event.source !== parent) return;
      if(event.data?.type==='food-task-section' && typeof state !== 'undefined' && state.taskWorkspace){if(event.data.jobId){document.querySelectorAll('#task-section-nav button').forEach(button=>button.classList.toggle('active',button.dataset.workspaceTab==='-3'));showJob(event.data.jobId);}else renderWorkspace(event.data.index ?? -1);}
      if (event.data?.type === 'food-work-inactive') document.querySelectorAll('video').forEach(v=>v.pause());
    });
    document.addEventListener('DOMContentLoaded', async () => {
      const actions = {task:async()=>{await openWorkspace(id,params.has('job')?-1:Number(params.get('index') ?? -1));if(params.has('job')){document.querySelectorAll('#task-section-nav button').forEach(button=>button.classList.toggle('active',button.dataset.workspaceTab==='-3'));await showJob(params.get('job'));}}, 'video-task':()=>showTask(id,true), quick:()=>showQuickTest(id), job:()=>showJob(id), materials:()=>showJobMaterials(id), video:()=>showLibraryVideo(id),'video-review':()=>showVideoReview(id)};
      if (actions[kind] && id) await actions[kind]();
      else {document.querySelector('#modal-body').textContent='无法打开此页面';document.querySelector('#modal-backdrop').hidden=false;}
    });
    return;
  }
  const pages = new Map();
  let active = null, currentView = 'dashboard', sequence = 0, listStale = false;
  function renderTabs() {
    const bar = document.querySelector('#work-tabs');
    bar.replaceChildren();bar.hidden=currentView!=='tasks'||pages.size===0;document.querySelector('#task-tab-strip').hidden=currentView!=='tasks'||pages.size===0;
    const listTab=document.querySelector('#task-list-tab');
    listTab.classList.toggle('active',active===null);
    listTab.setAttribute('aria-pressed',String(active===null));
    if(currentView!=='tasks')return;
    pages.forEach((page,key)=>{
      const wrap=document.createElement('div');wrap.className='work-tab'+(key===active?' active':'');
      const button=document.createElement('button');button.className='work-tab-label';button.role='tab';button.id=page.tabId;
      button.setAttribute('aria-selected',String(key===active));button.setAttribute('aria-controls',page.node.id);
      button.textContent=page.label;button.title=page.label;button.addEventListener('click',()=>activate(key));
      button.addEventListener('keydown',event=>{
        if(event.key==='Delete'){event.preventDefault();close(key);}
      });
      const remove=document.createElement('button');remove.className='work-tab-close';remove.textContent='×';remove.setAttribute('aria-label','关闭'+page.label);
      remove.addEventListener('click',()=>close(key));wrap.append(button,remove);bar.append(wrap);
    });
    requestAnimationFrame(updateTabArrows);
    if(active)document.getElementById(pages.get(active).tabId)?.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  function updateTabArrows(){
    const bar=document.querySelector('#work-tabs'),overflow=bar.scrollWidth>bar.clientWidth+2;
    for(const id of ['task-tabs-left','task-tabs-right'])document.getElementById(id).hidden=!overflow;
    document.getElementById('task-tabs-left').disabled=bar.scrollLeft<=1;
    document.getElementById('task-tabs-right').disabled=bar.scrollLeft+bar.clientWidth>=bar.scrollWidth-1;
  }
  document.addEventListener('DOMContentLoaded',()=>{
    document.getElementById('task-list-tab').addEventListener('click',()=>addView('tasks'));
    const bar=document.getElementById('work-tabs');bar.addEventListener('scroll',updateTabArrows);
    new ResizeObserver(updateTabArrows).observe(bar);
    document.getElementById('task-tabs-left').addEventListener('click',()=>bar.scrollBy({left:-280,behavior:'smooth'}));
    document.getElementById('task-tabs-right').addEventListener('click',()=>bar.scrollBy({left:280,behavior:'smooth'}));
  });
  function pauseCurrent() {
    const page=pages.get(active);
    if(page){page.scroll=window.scrollY;page.frame.contentWindow?.postMessage({type:'food-work-inactive'},origin);}
  }
  function showView(view,refresh=true) {
    if(!refresh){state.view=view;document.querySelectorAll('.view').forEach(node=>node.classList.toggle('active',node.id==='view-'+view));document.querySelectorAll('.nav-item').forEach(node=>node.classList.toggle('active',node.dataset.view===view));}
    window.workbench.activating=true;
    try{if(refresh)switchView(view);}finally{window.workbench.activating=false;}
    pages.forEach(page=>page.node.hidden=true);
  }
  function activate(key) {
    if(!pages.has(key))return;
    pauseCurrent();active=key;currentView='tasks';
    showView('tasks',false);document.querySelector('#view-tasks').classList.remove('active');
    const page=pages.get(key);page.node.hidden=false;
    renderTabs();window.scrollTo(0,page.scroll||0);
  }
  function addView(view) {
    if(!names[view])return;
    const refresh=active!==null||view!=='tasks'||currentView!=='tasks'||listStale||state.taskTotal===undefined;
    pauseCurrent();currentView=view;active=null;showView(view,refresh);listStale=false;renderTabs();
  }
  function open(type,id,index=-1,label,focusJob) {
    if(!id)return;
    if(type==='job'||type==='materials'||type==='video-review'){
      api('/api/v1/jobs/'+encodeURIComponent(id)).then(job=>{
        if(!job.task_id){toast('无法打开任务','研判记录缺少任务编号','error');return;}
        open('task',job.task_id,type==='materials'?5:type==='video-review'?-2:-3,undefined,type==='job'?id:undefined);
      }).catch(error=>toast('任务读取失败',error.message,'error'));
      return;
    }
    if(type==='video-task'){type='task';index=-2;}
    // Standalone library/quick-test previews use the existing modal.
    if(type!=='task')return;
    const key='task:'+id;
    if(!pages.has(key)){
      const node=document.createElement('section');node.className='work-page';node.id='work-page-'+(++sequence);node.role='tabpanel';
      const frame=document.createElement('iframe');frame.title='任务 '+id;
      const url=new URL(location.pathname,origin);url.search=new URLSearchParams({workspace:'task',id,index:String(index)});
      if(focusJob)url.searchParams.set('job',focusJob);
      frame.className='work-frame';frame.setAttribute('allow','autoplay; fullscreen');node.append(frame);
      const tabId='work-tab-task-'+sequence;node.setAttribute('aria-labelledby',tabId);
      document.querySelector('#work-pages').append(node);
      pages.set(key,{node,frame,url:url.href,label:id,tabId});
    }else{
      pages.get(key).frame.contentWindow?.postMessage({type:'food-task-section',index,jobId:focusJob},origin);
    }
    activate(key);
    const page=pages.get(key);if(!page.frame.hasAttribute('src'))page.frame.src=page.url;
  }
  async function close(key) {
    const page=pages.get(key);if(!page)return;
    if(page.dirty && !await requestConfirmation({title:'关闭任务页面',message:'复核内容尚未保存，关闭后将丢失。',scope:'',confirmText:'关闭页面'}))return;
    const keys=[...pages.keys()],index=keys.indexOf(key);
    page.frame.contentWindow?.postMessage({type:'food-work-inactive'},origin);page.node.remove();pages.delete(key);
    if(active===key){const next=keys[index-1]||keys[index+1];if(next)activate(next);else addView('tasks');}else renderTabs();
  }
  window.addEventListener('food-review-completed',()=>{
    listStale=true;
    if(active)return;
    if(currentView==='tasks')loadTasks();
    if(currentView==='reports')loadJobs();
    if(currentView==='dashboard')loadDashboard();
    if(currentView==='status')loadStatusTasks(true);
  });
  window.workbench={open,openView:addView,activating:false};
  window.routeWorkPage=(type,id,index,label)=>{
    if(!['task','video-task','job','materials','video-review'].includes(type))return false;
    open(type,id,index,label);return true;
  };
  window.addEventListener('message',event=>{
    const page=[...pages.values()].find(p=>p.frame.contentWindow===event.source);
    if(event.origin!==origin||!page)return;
    const data=event.data;
    if(data?.type==='food-data-changed'){listStale=true;if(!active){if(currentView==='dashboard')loadDashboard();else if(currentView==='tasks')loadTasks();else if(currentView==='reports')loadJobs();}return;}
    if(data?.type==='food-work-dirty'){page.dirty=data.dirty;return;}
    if(data?.type==='food-work-open')open(data.kind,data.id,data.index,data.label);
    if(data?.type==='food-view-open'){
      addView(data.view);
      if(data.view==='quick-tests' && data.taskId){document.querySelector('#quick-task-id').value=data.taskId;state.quickOffset=0;loadQuickTests();}
    }
  });
  document.addEventListener('DOMContentLoaded',()=>addView('dashboard'));
})();
