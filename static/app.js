const state = {
  view: "dashboard",
  taskOffset: 0,
  taskLimit: 12,
  taskTotal: 0,
  quickOffset: 0,
  quickLimit: 20,
  quickTotal: 0,
  health: null,
  jobs: [],
  jobsLoading: false,
  jobPollTimer: null,
  apiKey: "",
  activeResult: null,
  confirmResolver: null,
  confirmFocusReturn: null,
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>'"]/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;"
  })[char]);
}

async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (state.apiKey && !headers.has("X-API-Key")) headers.set("X-API-Key", state.apiKey);
  const response = await fetch(path, { ...options, headers });
  let payload;
  try { payload = await response.json(); } catch { payload = { detail: `HTTP ${response.status}` }; }
  if (!response.ok) {
    const details = payload.errors?.join("；") || payload.detail || payload.message || `HTTP ${response.status}`;
    throw new Error(details);
  }
  if (options.method && options.method.toUpperCase() !== "GET" && new URLSearchParams(location.search).has("workspace")) {parent.postMessage({type:"food-data-changed"},location.origin);if(path.endsWith("/reviews"))parent.postMessage({type:"food-work-dirty",dirty:false},location.origin);}
  return payload.data;
}

function toast(title, message = "", type = "success") {
  const node = document.createElement("div");
  node.className = `toast ${type}`;
  node.innerHTML = `<i class="iconfont ${type === "error" ? "icon-cuowu-f" : "icon-wancheng-f"}"></i><div><strong>${escapeHtml(title)}</strong><small>${escapeHtml(message)}</small></div>`;
  $("#toast-stack").append(node);
  setTimeout(() => node.remove(), 4200);
}

const stateAssets = {
  empty: "./static/assets/pic_default_noresult.png",
  error: "./static/assets/pic_default_error.png",
  build: "./static/assets/pic_default_build.png",
  broken: "./static/assets/pic_default_broken.png",
};

function stateView(kind, title, description = "") {
  if (kind === "loading") {
    return `<div class="state-view state-loading" role="status"><span class="state-spinner" aria-hidden="true"></span><strong>${escapeHtml(title)}</strong>${description ? `<small>${escapeHtml(description)}</small>` : ""}</div>`;
  }
  const asset = stateAssets[kind] || stateAssets.empty;
  const role = kind === "error" || kind === "broken" ? "alert" : "status";
  return `<div class="state-view state-${escapeHtml(kind)}" role="${role}"><img src="${asset}" alt="" aria-hidden="true"><strong>${escapeHtml(title)}</strong>${description ? `<small>${escapeHtml(description)}</small>` : ""}</div>`;
}

function tableState(colspan, kind, title, description = "") {
  return `<tr><td colspan="${colspan}" class="empty-cell">${stateView(kind, title, description)}</td></tr>`;
}

function requestConfirmation({ title, message, scope, confirmText = "确认执行" }) {
  if (state.confirmResolver) state.confirmResolver(false);
  state.confirmFocusReturn = document.activeElement;
  $("#confirm-title").textContent = title;
  $("#confirm-message").textContent = message;
  $("#confirm-scope").innerHTML = scope;
  $("#confirm-submit span").textContent = confirmText;
  $("#confirm-backdrop").hidden = false;
  document.body.style.overflow = "hidden";
  return new Promise((resolve) => {
    state.confirmResolver = resolve;
    requestAnimationFrame(() => $("#confirm-submit").focus());
  });
}

function settleConfirmation(confirmed) {
  if (!state.confirmResolver) return;
  const resolve = state.confirmResolver;
  const focusReturn = state.confirmFocusReturn;
  state.confirmResolver = null;
  state.confirmFocusReturn = null;
  $("#confirm-backdrop").hidden = true;
  document.body.style.overflow = $("#modal-backdrop").hidden ? "" : "hidden";
  resolve(confirmed);
  if (focusReturn?.focus) focusReturn.focus();
}

function setButtonBusy(button, busy, label = "正在提交") {
  if (!button) return;
  if (busy) {
    button.dataset.originalHtml = button.innerHTML;
    button.innerHTML = `<i class="iconfont icon-zhongzhi"></i> ${escapeHtml(label)}`;
    button.classList.add("pending");
    button.disabled = true;
  } else if (button.dataset.originalHtml) {
    button.innerHTML = button.dataset.originalHtml;
    delete button.dataset.originalHtml;
    button.classList.remove("pending");
    button.disabled = false;
  }
}

function switchView(view) {
  if (window.workbench && !window.workbench.activating) return window.workbench.openView(view);
  state.view = view;
  $$(".view").forEach((item) => item.classList.toggle("active", item.id === `view-${view}`));
  $$(".nav-item").forEach((item) => item.classList.toggle("active", item.dataset.view === view));
  const names = { dashboard: "工作台", "quick-tests": "快检记录", tasks: "研判任务", videos: "视频证据", reports: "研判报告", integration: "数据接入", status: "系统状态" };
  $("#current-tab").textContent = names[view] || "工作台";
  if (view === "dashboard") loadDashboard();
  if (view === "quick-tests") loadQuickTests();
  if (view === "tasks") loadTasks();
  if (view === "videos") loadVideos();
  if (view === "reports") loadJobs();
  if (view === "status") {loadHealth();loadStatusTasks();}
  if (view === "integration") return switchView("tasks");
  closeNavigation();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function setNavigation(open) {
  document.body.classList.toggle("nav-open", open);
  $("#mobile-nav-toggle").setAttribute("aria-expanded", String(open));
  $("#mobile-nav-toggle").setAttribute("aria-label", open ? "关闭主导航" : "打开主导航");
}

function closeNavigation() { setNavigation(false); }

function statusPill(status) {
  const map = {
    queued: ["waiting", "排队中"], running: ["running", "运行中"],
    completed: ["online", "已完成"], failed: ["offline", "失败"]
  };
  const [kind, label] = map[status] || ["", status];
  return `<span class="status-pill"><i class="status-dot ${kind}"></i>${label}</span>`;
}

const beijingClock = new Intl.DateTimeFormat('sv-SE', {
  timeZone:'Asia/Shanghai', year:'numeric', month:'2-digit', day:'2-digit',
  hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23'
});
function fmtDate(value) {
  if (!value) return "--";
  const text=String(value);
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(text)) {
    const instant=new Date(text);
    if (Number.isFinite(instant.getTime())) return beijingClock.format(instant);
  }
  return text.replace("T", " ").slice(0, 19);
}

let healthBusy = false;
async function loadHealth(force = false) {
  if (healthBusy) return false;
  healthBusy = true;
  const checkButton=$("#check-services");checkButton.disabled=true;if(force)checkButton.textContent="检查中…";
  if(force || !state.health)for (const id of ["#status-model-tag", "#status-chain-tag"]) {
    $(id).className = "tag";
    $(id).textContent = "检查中";
  }
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), 45000);
  try {
    const data = await api(`/api/v1/health${force ? "?force=true" : ""}`, { signal: controller.signal });
    state.health = data;
    const ready = data.status === "ready";
    const banner = $("#system-banner");
    banner.hidden = ready;
    banner.className = `system-banner ${ready ? "ready" : "degraded"}`;
    banner.innerHTML = `<span class="banner-icon">!</span><strong>部分服务不可用</strong><button class="text-button" data-view-target="status">查看状态 →</button>`;
    for (const [id,available] of [["#status-model-tag",data.record_count>0],["#status-chain-tag",data.receipts_ready]]) {
      $(id).className = available ? "tag green-tag" : "tag red-tag";
      $(id).textContent = available ? "在线" : "不可用";
    }
    $("#status-job-desc").textContent = `排队 ${data.jobs.queued} · 运行 ${data.jobs.running} · 完成 ${data.jobs.completed} · 失败 ${data.jobs.failed}`;
    renderServiceDiagnostics(data);
    return true;
  } catch (error) {
    $('#service-diagnostic-body').textContent=error.message;
    state.health = null;
    for (const id of ["#status-model-tag", "#status-chain-tag"]) {
      $(id).className = "tag red-tag";
      $(id).textContent = "连接异常";
    }
    $("#status-job-desc").textContent = "暂无法获取";
    $("#system-banner").hidden = false;
    $("#system-banner").className = "system-banner degraded";
    $("#system-banner").innerHTML = `<span class="banner-icon">!</span><div><strong>系统状态获取失败</strong><p>${escapeHtml(error.message)}</p></div>`;
    return false;
  } finally {
    clearTimeout(deadline);
    healthBusy = false;
    checkButton.disabled=false;checkButton.textContent="检查服务";
  }
}

function workflowPill(status){
 const labels={pending:'待研判',waiting_materials:'数据待齐',queued:'排队中',running:'研判中',completed:'已完成',failed:'研判失败'};
 return `<span class="tag ${status==='completed'?'green-tag':status==='failed'?'red-tag':status==='pending'||status==='running'?'blue-tag':'gray-tag'}">${labels[status]||'数据待齐'}</span>`;
}
function taskAction(item){
 const latest=item.latest_job_id?`<button class="action-link" data-job="${escapeHtml(item.latest_job_id)}">${item.workflow_status==='completed'?'查看报告':item.workflow_status==='failed'?'查看原因':'查看进度'}</button>`:'';
 const canRun=item.materials_ready&&!['queued','running'].includes(item.workflow_status);
 return latest+(canRun?`<button class="action-link" data-run-task="${escapeHtml(item.task_id)}">发起研判</button>`:'');
}
function assessmentRisk(level, attention) {
  if (!['低','中','高','无法判定'].includes(level)) return '<span class="empty-value">—</span>';
  const color=level==='低'?'green-tag':level==='高'?'red-tag':'orange-tag';
  return `<span class="tag ${color}">${escapeHtml(attention || level)}</span>`;
}
async function loadTasks() {
  const from=$("#task-date-from").value, to=$("#task-date-to").value;
  if(from && to && from>to){$("#task-advanced").open=true;toast("日期范围有误","结束日期不能早于开始日期","error");return;}
  const keyword = encodeURIComponent($("#task-keyword")?.value || "");
  const risk = encodeURIComponent($("#task-risk")?.value || "");
  const body = $("#tasks-body");
  if (!body) return;
  const requestId=state.taskRequest=(state.taskRequest||0)+1;
  state.taskLoading=true;
  $("#task-size").disabled=$("#task-go").disabled=true;
  $("#task-prev").disabled=$("#task-next").disabled=true;
  body.innerHTML = tableState(7, "loading", "正在加载研判任务");
  try {
    const filters = new URLSearchParams();
    for(const [key,id] of [['subject','task-subject'],['test_item','task-item'],['date_from','task-date-from'],['date_to','task-date-to'],['workflow_status','task-status']]) filters.set(key,$('#'+id).value);
    const data = await api(`/api/v1/tasks?keyword=${keyword}&risk_level=${risk}&${filters}&offset=${state.taskOffset}&limit=${state.taskLimit}`);
    if(requestId!==state.taskRequest)return;
    state.taskTotal = data.total;
    $("#task-result-text").textContent = `共 ${data.total} 项`;
    body.innerHTML = data.items.map((item) => `<tr>
      <td><span class="task-id">${escapeHtml(item.task_id)}</span></td>
      <td><strong>${escapeHtml(item.target_name)}</strong><small>${escapeHtml(item.inspection_matter)}</small></td>
      <td class="task-date">${escapeHtml(item.inspection_date)}</td>
      <td>${item.quick_tests.map(quickMeasurement).join('<br>')}</td>
      <td>${workflowPill(item.workflow_status)}</td>
      <td>${assessmentRisk(item.risk_level,item.attention_level)}</td>
      <td><div class="action-buttons"><button class="action-link" data-detail-task="${escapeHtml(item.task_id)}"><i class="iconfont icon-xiangqing"></i> 详情</button>${taskAction(item)}</div></td>
    </tr>`).join("") || tableState(7, "empty", "未找到匹配任务", "请调整筛选条件后重试");
    const page = Math.floor(state.taskOffset / state.taskLimit) + 1;
    const pages = Math.max(1, Math.ceil(data.total / state.taskLimit));
    $("#task-page").textContent = `第 ${page} / ${pages} 页`;
    $("#task-prev").disabled = state.taskOffset === 0;
    $("#task-next").disabled = state.taskOffset + state.taskLimit >= data.total;
  } catch (error) { if(requestId===state.taskRequest)body.innerHTML = tableState(7, "error", "研判任务加载失败", error.message); }
  finally {if(requestId===state.taskRequest){state.taskLoading=false;$("#task-size").disabled=$("#task-go").disabled=false;$("#task-prev").disabled=state.taskOffset===0;$("#task-next").disabled=state.taskOffset+state.taskLimit>=state.taskTotal;}}
}

async function loadQuickTests() {
  const keyword = encodeURIComponent($("#quick-keyword")?.value || "");
  const taskId = encodeURIComponent($("#quick-task-id")?.value || "");
  const body = $("#quick-tests-body");
  if (!body) return;
  const requestId=state.quickRequest=(state.quickRequest||0)+1;
  state.quickLoading=true;
  $("#quick-size").disabled=$("#quick-go").disabled=true;
  $("#quick-prev").disabled=$("#quick-next").disabled=true;
  body.innerHTML = tableState(8, "loading", "正在加载快检记录");
  try {
    const data = await api(`/api/v1/quick-tests?keyword=${keyword}&task_id=${taskId}&offset=${state.quickOffset}&limit=${state.quickLimit}`);
    if(requestId!==state.quickRequest)return;
    state.quickTotal = data.total;
    $("#quick-result-text").textContent = `共 ${data.total} 条`;
    body.innerHTML = data.items.map((item) => `<tr>
      <td><span class="task-id">${escapeHtml(item.quick_test_result_id)}</span></td>
      <td><strong>${escapeHtml(item.target_name)}</strong><small>${escapeHtml(item.task_id)}</small></td>
      <td>${escapeHtml(item.sample_id)}<small>${fmtDate(item.test_time)}</small></td>
      <td>${escapeHtml(item.test_item)}</td>
      <td>${quickMeasurement(item)}</td>
      <td>${escapeHtml(item.reference_value)}</td>
      <td>${item.image_available ? `<button class="action-link" data-detail-quick="${escapeHtml(item.quick_test_result_id)}">查看图片</button>` : "—"}</td>
      <td><button class="action-link" data-detail-quick="${escapeHtml(item.quick_test_result_id)}"><i class="iconfont icon-xiangqing"></i> 详情</button></td>
    </tr>`).join("") || tableState(8, "empty", "未找到匹配案例", "请调整关键字或上级任务条件后重试");
    const page = Math.floor(state.quickOffset / state.quickLimit) + 1;
    const pages = Math.max(1, Math.ceil(data.total / state.quickLimit));
    $("#quick-page").textContent = `第 ${page} / ${pages} 页`;
    $("#quick-prev").disabled = state.quickOffset === 0;
    $("#quick-next").disabled = state.quickOffset + state.quickLimit >= data.total;
  } catch (error) {
    if(requestId===state.quickRequest)body.innerHTML = tableState(8, "error", "快检记录加载失败", error.message);
  } finally {if(requestId===state.quickRequest){state.quickLoading=false;$("#quick-size").disabled=$("#quick-go").disabled=false;$("#quick-prev").disabled=state.quickOffset===0;$("#quick-next").disabled=state.quickOffset+state.quickLimit>=state.quickTotal;}}
}

async function loadJobs() {
  if (state.jobsLoading) return;
  state.jobsLoading = true;
  $("#report-size").disabled=$("#report-go").disabled=true;
  clearTimeout(state.jobPollTimer);
  try {
    const filters=new URLSearchParams({latest_per_task:false,subject:$('#report-subject').value,date_from:$('#report-from').value,date_to:$('#report-to').value,risk_level:$('#report-risk').value,status:$('#report-status').value,offset:state.reportOffset||0,limit:state.reportLimit||12});
    const [jobs,data]=await Promise.all([api('/api/v1/jobs?limit=8'),api('/api/v1/report-search?'+filters)]);
    state.reportTotal=data.total;
    $('#report-total').textContent=`共 ${data.total} 条`;
    $('#report-page').textContent=`第 ${Math.floor((state.reportOffset||0)/(state.reportLimit||12))+1} / ${Math.max(1,Math.ceil(data.total/(state.reportLimit||12)))} 页`;
    $('#report-prev').disabled=!(state.reportOffset||0);
    $('#report-next').disabled=(state.reportOffset||0)+(state.reportLimit||12)>=data.total;
    state.jobs = jobs;
    const counts = data.counts;
    Object.entries(counts).forEach(([key, value]) => { const node = $(`#count-${key}`); if (node) node.textContent = value; });
    renderJobRows($("#jobs-body"), data.items);
    if (counts.queued || counts.running) state.jobPollTimer = setTimeout(loadJobs, 5000);
  } catch (error) {
    renderJobError($("#jobs-body"), error.message);
    toast("任务列表获取失败", error.message, "error");
  } finally { state.jobsLoading = false; $("#report-size").disabled=$("#report-go").disabled=false; }
}

function renderJobError(body, message) {
  if (body) body.innerHTML = tableState(6, "error", "研判记录加载失败", message);
}

function renderJobRows(body, jobs, compact = false) {
  if (!body) return;
  if (!jobs.length) { body.innerHTML = tableState(6, "empty", "暂无研判记录", "发起研判后，任务进度与研判报告将在这里展示"); return; }
  body.innerHTML = jobs.map((job) => compact ? `<tr>
    <td><span class="task-id job-id" title="${escapeHtml(job.job_id)}">${escapeHtml(job.job_id)}</span></td><td>${escapeHtml(job.task_id)}</td><td>${statusPill(job.status)}</td><td><span class="evidence-hash" title="${escapeHtml(job.evidence_hash || '')}">${job.evidence_hash ? escapeHtml(job.evidence_hash.slice(0, 12)) + '…' : '—'}</span></td><td>${fmtDate(job.submitted_at)}</td><td><button class="action-link" data-job="${escapeHtml(job.job_id)}">查看</button></td>
  </tr>` : `<tr>
    <td>${escapeHtml(job.subject||"未提供主体")}<small>${escapeHtml(job.task_id)}</small></td>
    <td>${escapeHtml(job.attention_level||job.risk_level||"—")}</td><td>${statusPill(job.status)}</td>
    <td><span class="evidence-hash" title="${escapeHtml(job.evidence_hash || '')}">${escapeHtml(job.evidence_hash || '—')}</span></td>
    <td>${fmtDate(job.submitted_at)}</td>
    <td><button class="action-link" data-job="${escapeHtml(job.job_id)}">${job.status === "completed" ? "查看报告" : job.status === "failed" ? "查看原因" : "查看进度"}</button></td>
  </tr>`).join("");
}

function renderVideoCaption(event) {
  const source = String(event.event_description || "");
  const range = source.match(/^约([\d.]+)秒至([\d.]+)秒的现有标注片段中，/);
  const time = value => {
    const seconds = Number(value);
    return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${(seconds % 60).toFixed(2).padStart(5, '0')}`;
  };
  const caption = source
    .replace(/^约[\d.]+秒至[\d.]+秒的现有标注片段中，/, '')
    .replace('该描述来源于现有人员轨迹标注、tracking时间戳和caption摘要，具体合规性由Qwen3.5多Agent根据Caption、结构化事件和规则交叉研判。', '')
    .replace(/^画面中的人员/, '人员')
    .replace(/^画面中有多名人员/, '多名人员')
    .replace('该60秒厨房视频的现有人员轨迹标注为空，未检测到可用人员实例，需要视频模型进一步分析画面', '暂无片段描述');
  return `<div class="video-caption">${range ? `<span class="caption-time">${time(range[1])}–${time(range[2])}</span>` : ''}<p>${escapeHtml(caption || event.event_type || '暂无片段描述')}</p></div>`;
}

async function showTask(taskId, focusVideo = false) {
  if (window.routeWorkPage?.('video-task', taskId)) return;
  openModal("任务详情", taskId, stateView("loading", "正在加载任务详情", ""));
  try {
    const item = await api(`/api/v1/tasks/${encodeURIComponent(taskId)}`);
    const events = item.video_events.map(renderVideoCaption).join("") || '<p class="data-note">暂无片段描述</p>';
    $("#modal-body").innerHTML = `<div class="detail-grid">
      <div><small>检查主体</small><strong>${escapeHtml(item.target_name)}</strong></div><div><small>检查事项</small><strong>${escapeHtml(item.inspection_matter)}</strong></div><div><small>关注程度</small><strong>${assessmentRisk(item.risk_level,item.attention_level)}</strong></div>
      <div><small>检查日期</small><strong>${escapeHtml(item.inspection_date)}</strong></div><div><small>检查地址</small><strong>${escapeHtml(item.inspection_address)}</strong></div><div><small>视频状态</small><strong id="task-video-health">${item.platform_status === "ready" ? "平台已接入" : "待接入平台"}</strong></div>
    </div><div class="modal-section"><h3>任务数据</h3><div class="detail-grid task-data-grid"><div><small>快检记录</small><strong>${item.quick_test_count} 条</strong></div><div><small>图片材料</small><strong>${item.archive_material_count} 份</strong></div><div><small>关联视频</small><strong>${item.linked_video_count || 0} 段</strong></div></div></div><div class="modal-section"><h3>厨房监控视频</h3>${item.source_video_available ? `<div class="tracked-video"><video id="task-video" controls playsinline preload="metadata" aria-label="厨房监控视频"></video><canvas id="tracking-overlay" aria-hidden="true"></canvas></div><div class="tracking-toolbar"><label><input id="show-tracking" type="checkbox" checked> 显示人物框</label><label>人物 <select id="tracking-person"><option value="all">全部人物</option></select></label></div><div id="live-captions" aria-label="当前片段标注"></div><p id="task-video-status" role="status">正在加载视频…</p>` : `<p class="data-note">该任务视频尚未完成平台接入。</p>`}</div>${item.source_video_available ? "" : `<div class="modal-section"><h3>片段描述</h3>${events}</div>`}<div class="download-row"><button class="secondary-button" data-workspace-task="${escapeHtml(taskId)}">任务资料</button><button class="secondary-button" data-quick-task="${escapeHtml(taskId)}"><i class="iconfont icon-fujian"></i> 查看快检记录</button>${item.materials_ready ? `<button class="primary-button" data-run-task="${escapeHtml(taskId)}"><i class="iconfont icon-shenhe"></i> 发起研判</button>` : ""}</div>`;
    if (item.source_video_available) {
      loadTaskVideoList(taskId).catch(() => { const status = $("#task-video-status"); if(status){status.hidden=false;status.textContent="关联视频列表加载失败，请重新打开任务。";} });
      if (focusVideo) $("#task-video").scrollIntoView({block: "center"});
    }
  } catch (error) { $("#modal-body").innerHTML = stateView("error", "任务详情加载失败", error.message); }
}

function clipCaptionBody(caption, times, duration) {
  let text=caption.text_zh || caption.text || '';
  const declared=[];
  const uncertainClock=/\d{1,2}:\d{2}(?::\d{2})?\s*(?:[–—-]|至)/;
  const inlineTime=/\d+(?:\.\d+)?\s*(?:秒|seconds?\b|s\b)/gi;
  text=text.replace(/[(（]([^()（）]*)[)）]/g,(part,body)=>{
    if (!/时间戳|timestamps?/i.test(body) && !Array.from(body.matchAll(inlineTime)).length) return part;
    if (!/^(?:(?:时间戳|timestamps?)[：:\s]*(?:约为\s*)?)?[\d\s.,，、;；:秒s–—-至和及]+$/i.test(body.replace(/seconds?/gi,'s'))) return part;
    if (!uncertainClock.test(body)) declared.push(...Array.from(body.matchAll(/\d+(?:\.\d+)?/g),m=>Number(m[0])));
    return '';
  });
  const remaining=Array.from(text.matchAll(inlineTime),m=>parseFloat(m[0]));
  if (uncertainClock.test(text) && /时间戳|timestamp/i.test(text)) return null;
  if (remaining.some(t=>t>=duration || (times?.length && !times.some(at=>Math.abs(at-t)<=.11)))) return null;
  if (declared.length && times?.length) {
    times=times.filter(t=>declared.some(at=>Math.abs(t-at)<=.11));
    if (!times.length) return null;
  }
  if (declared.length && !times?.length && declared.some(t=>t<caption.start || t>=caption.end)) return null;
  if (/^None of the observed video frames/i.test(caption.text || '')) {
    text=text.replace(/^未观察到的视频帧/,'所观察到的视频帧');
  }
  return {text, times};
}

function displayEnvironmentCaptions(annotation) {
  const duration=Number(annotation.duration);
  const inClip=time=>Number.isFinite(time) && time>=0 && (!Number.isFinite(duration) || time<duration);
  const captions=(annotation.environment_captions || []).flatMap(caption=>{
    const times=caption.observation_times?.filter(inClip);
    if (caption.observation_times?.length && !times.length) return [];
    const display=clipCaptionBody(caption,times,duration);
    return display ? [{...caption,text_zh:display.text,observation_times:display.times}] : [];
  });
  const captured = (annotation.environment_observations || []).flatMap(observation => {
    const times = [...new Set((observation.evidence_times || [observation.time])
      .map(Number).filter(inClip))].sort((a,b) => a-b);
    if (!times.length) return [];
    return [{
      observation_times: times,
      rule_category: observation.category,
      text: [observation.object, observation.observed_state].filter(Boolean).join('：'),
      evidence_id: observation.evidence_id,
    }];
  });
  return [...captions, ...captured];
}

function currentEnvironmentCaptions(captions, time) {
  return captions.filter(c => Array.isArray(c.observation_times) && c.observation_times.length
    ? c.observation_times.some(t => Math.abs(time - t) <= 1)
    : time >= c.start && time < c.end);
}

async function loadVideoAnnotations(taskId, endpoint) {
  const video = $("#task-video"), overlay = $("#tracking-overlay"), captions = $("#live-captions");
  const select = $("#tracking-person"), toggle = $("#show-tracking");
  captions.textContent = "";
  try {
    const data = await api(endpoint || `/api/v1/tasks/${encodeURIComponent(taskId)}/video-annotations`);
    if (!video.isConnected) return;
    data.persons = data.persons || [];
    const environment = displayEnvironmentCaptions(data);
    const toolbar = select.closest(".tracking-toolbar");
    if (toolbar) toolbar.hidden = !data.persons.length;
    select.disabled = toggle.disabled = !data.persons.length;
    if (!data.persons.length && !environment.length) return;
    select.innerHTML += data.persons.map(p => `<option value="${escapeHtml(p.id)}">人物 ${escapeHtml(p.id)}</option>`).join('');
    const colors = ['#36c9f2','#ffc247','#bb8cff','#6de08e','#ff8aab','#ffffff'];
    data.persons.forEach((p,i) => { p.color=colors[i%colors.length]; p.tracking.sort((a,b)=>a.time-b.time); p.trackingTolerance=FoodTracking.tolerance(p.tracking); });
    let lastCaption = '';
    const stamp = n => `${String(Math.floor(n/60)).padStart(2,'0')}:${(n%60).toFixed(2).padStart(5,'0')}`;
    const ctx=overlay.getContext('2d');
    function draw(frameTime) {
      const t = Number.isFinite(frameTime)?frameTime:video.currentTime, width = video.videoWidth, height = video.videoHeight;
      if (!width || !height) return;
      if (overlay.width!==width) overlay.width=width;
      if (overlay.height!==height) overlay.height=height;
      ctx.clearRect(0,0,width,height);
      let rows='', environmentRows='';
      for (const c of currentEnvironmentCaptions(environment,t)) {
        const labels={'Floor & Wall Cleanliness':'地面与墙面','Work Surfaces & Shelves':'操作台与置物架','Cleaning/Sanitizing Tools':'清洁用具','Waste Disposal':'垃圾处理',floor_walls:'地面与墙面',work_surfaces_shelves:'操作台与置物架',cleaning_tools:'清洁用具',waste_disposal:'垃圾处理'};
        const observed=(c.observation_times||[]).filter(at=>Math.abs(t-at)<=1).sort((a,b)=>Math.abs(t-a)-Math.abs(t-b))[0];
        const timeLabel=observed==null?`${stamp(c.start)}–${stamp(c.end)}`:stamp(observed);
        environmentRows+=`<div class="live-caption"><span class="person-label" style="border-left-color:#247bff">${escapeHtml(labels[c.rule_category]||'环境')}</span><span class="caption-time">${timeLabel}</span><p>${escapeHtml(c.text_zh || c.text)}</p></div>`;
      }
      for (const p of data.persons) {
        if (select.value !== 'all' && String(p.id) !== select.value) continue;
        const frame=FoodTracking.point(p,t);
        if(select.value==='all' && p.tracking.length && !frame)continue;
        if(toggle.checked && frame) {
          const [x1,y1,x2,y2]=frame.bbox;
          ctx.strokeStyle=p.color;ctx.lineWidth=2;
          ctx.strokeRect(x1,y1,x2-x1,y2-y1);
          ctx.fillStyle=p.color;ctx.fillRect(x1,Math.max(0,y1-17),48,17);
          ctx.fillStyle='#101820';ctx.font='12px sans-serif';
          ctx.fillText('人物 '+p.id,x1+3,Math.max(13,y1-4));
        }
        const current=p.captions.filter(c=>t>=c.start && t<c.end).flatMap(c=>{
          const display=clipCaptionBody(c,null,Number(data.duration));
          return display ? [{...c,text_zh:display.text}] : [];
        });
        const active=current; 
        for(const c of active) rows+=`<div class="live-caption"><span class="person-label" style="border-left-color:${p.color}">人物 ${escapeHtml(p.id)}</span><span class="caption-time">${stamp(c.start)}–${stamp(c.end)}</span><p>${escapeHtml(c.text_zh || c.text)}</p></div>`;
        if(!active.length && select.value!=='all') rows+='<p class="data-note">当前时段无人物描述。</p>';
      }
      rows+=environmentRows;
      const html=rows||'<p class="data-note"></p>';
      if(html!==lastCaption) { captions.innerHTML=html;lastCaption=html; }
    }
    for(const event of ['loadedmetadata','timeupdate','seeked','pause']) video.addEventListener(event,draw);
    select.addEventListener('change',draw);toggle.addEventListener('change',draw);
    let handle;
    function nextFrame(now,metadata) {
      if(!video.isConnected) return;
      draw(metadata.mediaTime);
      if(video.requestVideoFrameCallback) handle=video.requestVideoFrameCallback(nextFrame);
    }
    if(video.requestVideoFrameCallback) handle=video.requestVideoFrameCallback(nextFrame);
    video.cleanupTracking=()=>{if(handle!==undefined)video.cancelVideoFrameCallback(handle);};
    draw();
  } catch(error) { if(captions.isConnected) captions.textContent='标注加载失败，请重新打开视频。'; }
}

async function loadTaskVideo(taskId, endpoint) {
  const video = $("#task-video"), status = $("#task-video-status");
  if(!video || !status)return;
  const url = endpoint || `/api/v1/tasks/${encodeURIComponent(taskId)}/video`;
  video.videoAbort?.abort();
  const controller=new AbortController();video.videoAbort=controller;
  const deadline=setTimeout(()=>controller.abort(),90000);
  status.hidden=false;status.textContent="正在加载视频…";
  video.addEventListener("loadedmetadata",()=>{status.hidden=true;},{once:true});
  video.addEventListener("error",()=>{if(video.isConnected){status.hidden=false;status.textContent="视频解码失败，请重新打开视频。";}},{once:true});
  try {
    // Fetch once so seeks do not repeat authenticated platform material reads.
    // It also exposes JSON errors instead of handing them to the video decoder.
    const response=await fetch(url,{headers:state.apiKey?{'X-API-Key':state.apiKey}:{},signal:controller.signal});
    if(!response.ok){let detail="视频读取失败";try{const error=await response.json();detail=error.detail||error.message||detail;}catch(_){}throw new Error(detail);}
    const blob=await response.blob();
    if(!blob.size || /json|text\//i.test(blob.type))throw new Error("未读取到有效的视频文件");
    if(!video.isConnected || controller.signal.aborted)return;
    if(video.dataset.objectUrl)URL.revokeObjectURL(video.dataset.objectUrl);
    video.dataset.objectUrl=URL.createObjectURL(blob);video.src=video.dataset.objectUrl;video.load();
  } catch(error) {
    if(video.isConnected){status.hidden=false;status.textContent=error.name==='AbortError'?"视频加载超时，请重新打开视频。":error.message;}
  } finally{clearTimeout(deadline);}
}

function releaseTaskVideo() {
  const video = $("#task-video");
  if (video) {
    video.videoAbort?.abort();
    video.cleanupTracking?.();
    video.pause();
    video.removeAttribute("src");
    video.load();
    if (video.dataset.objectUrl) URL.revokeObjectURL(video.dataset.objectUrl);
  }
}

async function showQuickTest(resultId) {
  if (window.routeWorkPage?.('quick', resultId)) return;
  openModal("快检记录详情", resultId, stateView("loading", "正在加载快检记录", ""));
  try {
    const item = await api(`/api/v1/quick-tests/${encodeURIComponent(resultId)}`);
    const sizeMb = item.file_size_bytes ? `${(item.file_size_bytes / 1024 / 1024).toFixed(2)} MB` : "--";
    $("#modal-body").innerHTML = `<div class="quick-detail-layout"><div class="archive-preview"><img data-archive-url="${escapeHtml(item.image_url)}" alt="${escapeHtml(item.quick_test_result_id)}的检测图片" loading="lazy"></div><div><div class="detail-grid quick-detail-grid">
      <div><small>快检记录编号</small><strong>${escapeHtml(item.quick_test_result_id)}</strong></div>${item.parent_task_url ? `<div><small>关联研判任务</small><strong>${escapeHtml(item.task_id)}</strong></div>` : ""}<div><small>检查主体</small><strong>${escapeHtml(item.target_name)}</strong></div>
      <div><small>样品编号</small><strong>${escapeHtml(item.sample_id)}</strong></div><div><small>检测项目</small><strong>${escapeHtml(item.test_item)}</strong></div><div><small>检测时间</small><strong>${fmtDate(item.test_time)}</strong></div>
      <div><small>检测值</small><strong>${quickMeasurement(item)}</strong></div><div><small>参考值</small><strong>${escapeHtml(item.reference_value)}</strong></div>
    </div></div></div><div class="download-row">${item.linked_video ? `<button class="secondary-button" data-library-video="${escapeHtml(item.linked_video.id)}">查看对应视频</button>` : ""}${item.parent_task_url ? `<button class="secondary-button" data-detail-task="${escapeHtml(item.task_id)}"><i class="iconfont icon-shenhe"></i> 查看任务</button>` : ""}<a class="primary-button link-button" href="${escapeHtml(item.image_url)}" target="_blank"><i class="iconfont icon-fujian"></i> 查看大图</a></div>`;
    if (!item.image_available) {
      $('.archive-preview').innerHTML = '<p class="data-note">暂无快检图片</p>';
      $('#modal-body .download-row a').remove();
      return;
    }
    const image = $(".archive-preview img", $("#modal-body"));
    image.loading = "eager";
    image.addEventListener("error", () => {
      const preview = image.closest(".archive-preview");
      if (!preview) return;
      image.hidden = true;
      const retry = document.createElement("button");
      retry.className = "secondary-button";
      retry.textContent = "图片加载失败，点击重试";
      retry.addEventListener("click", () => {
        retry.remove();
        image.hidden = false;
        const url = new URL(item.image_url, location.href);
        url.searchParams.set("retry", Date.now());
        image.src = url.href;
      });
      preview.appendChild(retry);
    });
    image.src = item.image_url;
  } catch (error) {
    $("#modal-body").innerHTML = stateView("error", "快检记录加载失败", error.message);
  }
}

async function runTask(taskId, actionButton = null) {
  const storage = $("#task-storage")?.value || "hnau";
  if (storage === "hnau") {
    const approved = await requestConfirmation({
      title: "发起研判",
      message: "确认研判此任务？",
      scope: escapeHtml(taskId),
      confirmText: "确认",
    });
    if (!approved) return;
  }
  setButtonBusy(actionButton, true);
  try {
    const job = await api(`/api/v1/tasks/${encodeURIComponent(taskId)}/jobs?storage_mode=${storage}`, { method: "POST" });
    toast("已提交研判");
    if(new URLSearchParams(location.search).has("workspace"))parent.postMessage({type:"food-data-changed"},location.origin);
    else {loadDashboard();if(state.view==='tasks')loadTasks();if(state.view==='reports')loadJobs();}
    if(state.taskWorkspace && state.taskWorkspace.task_id===taskId){
      // Preserve the identity of the previous completed report until a new result exists.
      state.taskWorkspace.workflow={workflow_status:job.status,latest_job_id:job.job_id,materials_ready:true};
      renderWorkspace(-3);
    }else await showJob(job.job_id);

  } catch (error) { toast("提交失败", error.message, "error"); }
  finally { setButtonBusy(actionButton, false); }
}

async function showJob(jobId, refresh = false) {
  if (window.routeWorkPage?.('job', jobId)) return;
  if (!refresh) openModal("研判作业", jobId, stateView("loading", "正在加载研判作业"));
  state.activeJobId = jobId;
  const modalToken=state.modalToken;
  try {
    const job = await api(`/api/v1/jobs/${encodeURIComponent(jobId)}`);
    if (state.activeJobId !== jobId || $("#modal-backdrop").hidden) return;
    if (state.taskWorkspace?.task_id === job.task_id) {
      state.taskWorkspace.workflow = {...state.taskWorkspace.workflow, workflow_status:job.status, latest_job_id:job.job_id};
    }
    if (job.status === "completed") {
      state.activeJobId = null;
      const result = await api(`/api/v1/jobs/${encodeURIComponent(jobId)}/result`);
      if (state.modalToken !== modalToken || $("#modal-backdrop").hidden) return;
      if (state.taskWorkspace?.task_id === job.task_id) {
        const latestWorkspace = await api(`/api/v1/tasks/${encodeURIComponent(job.task_id)}/workspace`);
        if (state.modalToken !== modalToken || $("#modal-backdrop").hidden) return;
        state.taskWorkspace = latestWorkspace;
      }
      state.activeResult = { job, result };
      renderResultModal(job, result, "comprehensive");
      return;
    }
    if (job.status === "failed") state.activeJobId = null;
    $("#modal-body").innerHTML = `<div class="detail-grid"><div><small>业务任务</small><strong>${escapeHtml(job.task_id)}</strong></div><div><small>当前状态</small><strong>${statusPill(job.status)}</strong></div><div><small>存证摘要</small><strong class="hash-text">${escapeHtml(job.evidence_hash || "—")}</strong></div><div><small>当前阶段</small><strong>${escapeHtml(job.stage)}</strong></div><div><small>提交时间</small><strong>${fmtDate(job.submitted_at)}</strong></div><div><small>结束时间</small><strong>${fmtDate(job.completed_at)}</strong></div></div>${job.error_message ? `<div class="boundary-alert"><i class="iconfont icon-cuowu-f"></i><div><strong>任务失败</strong><p>${escapeHtml(job.error_message)}</p><button class="secondary-button" data-retry-job="${escapeHtml(job.job_id)}">重试</button></div></div>` : ``}`;
  } catch (error) { $("#modal-body").innerHTML = stateView("error", "研判作业加载失败", error.message); }
}

function observationTimeLabel(item) {
  const times = item.time_range;
  if (item.time_precision !== "observation_frames" || !Array.isArray(times) || times.length !== 2 || !times.every(Number.isFinite)) return "";
  const stamp = value => `${Number(value.toFixed(2))}秒`;
  return `<small>证据时刻：${escapeHtml(times[0] === times[1] ? stamp(times[0]) : `${stamp(times[0])}—${stamp(times[1])}`)}</small>`;
}

function reportFollowupDetails(report) {
  return [["recommended_check_method", "核查方式"], ["recommended_test_items", "复检项目"]]
    .filter(([key]) => report[key] && !["无", "无。"].includes(String(report[key]).trim()))
    .map(([key, name]) => `<div class="modal-section"><h3>${name}</h3><p>${escapeHtml(report[key])}</p></div>`).join("");
}

function predictionLabelsCard(prediction, jobId) {
  if (!prediction || prediction.label_role !== "prediction") return "";
  const quickNames = {normal: "未见快检异常", abnormal: "快检异常", unavailable: "信息不足"};
  const videoNames = ["未形成确认问题", "轻微问题", "重点核查线索", "较强风险证据"];
  const riskNames = {quick_test_abnormal:"快检异常",personal_hygiene:"个人卫生与着装",workplace_order:"作业区整理",waste_management:"废弃物管理",food_handling:"食品操作与交叉接触",environment_hygiene:"环境卫生",cleaning_storage:"清洁消毒与用品管理",equipment_condition:"设备与设施",other_specific_issue:"其他具体问题"};
  const actionNames = {routine_monitor:"日常关注",minor_improvement:"一般改进",targeted_rectification:"针对性整改",quick_retest:"样品复检",evidence_review:"补充核查"};
  const risks = [...new Set((prediction.risk_labels || []).map(item => item.risk_type))];
  return `<section class="prediction-labels"><h3>研判要点</h3><div class="decision-label-grid">
    <div><small>快检判断</small><strong>${escapeHtml(quickNames[prediction.quick_decision] || "—")}</strong></div>
    <div><small>视频问题程度</small><strong>${escapeHtml(videoNames[prediction.video_degree] || "—")}</strong></div>
    <div><small>证据状态</small><strong>${escapeHtml(prediction.evidence_status || "—")}</strong></div></div>
    ${risks.length ? `<div class="decision-tag-row"><span>问题与线索类别</span>${risks.map(code => `<span class="tag">${escapeHtml(riskNames[code] || code)}</span>`).join("")}</div>` : ""}
    <div class="decision-tag-row"><span>处置动作</span>${(prediction.action_codes || []).map(code => `<span class="tag blue-tag">${escapeHtml(actionNames[code] || code)}</span>`).join("")}</div>
    ${prediction.action_evidence?.some(item => item.quote && !["无","无。"].includes(item.quote)) ? `<details class="decision-limitations"><summary>处置动作说明</summary><ul>${prediction.action_evidence.filter(item => item.quote && !["无","无。"].includes(item.quote)).map(item => `<li><strong>${escapeHtml(actionNames[item.code] || item.code)}</strong>：${escapeHtml(item.quote)}</li>`).join("")}</ul></details>` : ""}
    ${prediction.evidence_limitations?.length ? `<details class="decision-limitations"><summary>尚不能确认的细节（${prediction.evidence_limitations.length}）</summary><ul>${prediction.evidence_limitations.map(item => `<li>${escapeHtml(item.text)}${observationTimeLabel(item)}</li>`).join("")}</ul></details>` : ""}
    </section>`;
}

function renderResultModal(job, result, activeType) {
  state.workspaceIndex = -3;
  document.querySelectorAll('#task-section-nav [data-workspace-tab]').forEach(button => {
    const selected = button.dataset.workspaceTab === '-3';
    button.classList.toggle('active', selected);
    button.setAttribute('aria-current', selected ? 'page' : 'false');
  });
  const labels = { quick_test: "快检风险报告", video: "厨房视频报告", comprehensive: "研判报告" };
  const report = result.reports.find((item) => item.report_type === activeType) || result.reports[0];
  if(!report){$("#modal-body").innerHTML=stateView("empty","暂无研判报告");return;}
  activeType=report.report_type;
  const scoreKey = activeType === "quick_test" ? "quick_test_risk_score" : activeType === "video" ? "video_risk_score" : "comprehensive_risk_score";
  $("#modal-eyebrow").textContent = "研判结果";
  $("#modal-title").textContent = `${job.task_id} · 研判报告`;
  $("#modal-body").innerHTML = `    <button class="secondary-button" data-job-materials="${escapeHtml(job.job_id)}">查看附件</button><div class="report-tabs" ${result.reports.length===1?'hidden':''}>${Object.entries(labels).filter(([key]) => result.reports.some(r => r.report_type === key)).map(([key, label]) => `<button class="${key === activeType ? "active" : ""}" data-report-tab="${key}">${label}</button>`).join("")}</div>
    <div class="report-view"><div class="report-summary">${report.decision_labels ? "" : `<span class="risk-score"><b>${report[scoreKey] == null ? "不评分" : escapeHtml(report[scoreKey])}</b>${report[scoreKey] == null ? "" : "/100"}</span>`}<span class="tag ${report.risk_level === "低" ? "green-tag" : ["中", "无法判定"].includes(report.risk_level) ? "orange-tag" : "red-tag"}">${escapeHtml(report.attention_level || report.risk_level)}${report.attention_level || report[scoreKey] == null ? "" : "风险"}</span><p>${escapeHtml(report.model_review_conclusion || report.risk_summary)}</p></div>${predictionLabelsCard(report.decision_labels,job.job_id)}${report.risk_factors?.length?`<div class="modal-section"><h3>主要发现</h3><ul class="factor-list">${report.risk_factors.map((factor) => `<li>${escapeHtml(factor)}</li>`).join("")}</ul></div>`:""}${report.recommended_action && report.recommended_action!=="无"?`<div class="modal-section"><h3>处置建议</h3><p>${escapeHtml(report.recommended_action)}</p></div>`:""}${reportFollowupDetails(report)}<div class="download-row"><a class="primary-button" href="/api/v1/jobs/${encodeURIComponent(job.job_id)}/reports/${activeType}.md"><i class="iconfont icon-xiazai"></i> 下载 Markdown</a><a class="secondary-button" href="/api/v1/jobs/${encodeURIComponent(job.job_id)}/reports/${activeType}.json"><i class="iconfont icon-daochu"></i> 下载 JSON</a></div></div><div class="report-evidence"><div class="download-row"><span class="tag ${result.blockchain_receipts.length && result.blockchain_receipts.every(item => item.verification_result === "一致") ? 'green-tag' : 'orange-tag'}">${job.storage_mode==='local' ? '本地演示归档' : !result.blockchain_receipts.length ? '待存证' : result.blockchain_receipts.every(item => item.verification_result === "一致") ? '存证已验证' : '存证异常'}</span>${result.input_coverage?.video_review?.expected_videos > 0 ? `<button class="text-button" data-video-review-job="${escapeHtml(job.job_id)}">查看视频证据</button>` : ''}</div>
    ${(result.upstream_results || []).map(source => `<details class="modal-section"><summary>已参与研判的链上输出：${escapeHtml(source.business_key)} · ${source.results.length}个数值</summary><p>${escapeHtml(source.association_semantics)}</p><p>版本：${escapeHtml(source.identity.version)} · 源交易：${escapeHtml(source.transaction_id)}</p><p>${source.results.map(x => `${escapeHtml(x.source_cell_id)}：${escapeHtml(x.measured_value)} ${escapeHtml(x.unit || '单位未提供')}`).join('；')}</p></details>`).join('')}
</div>`;
}

async function showJobMaterials(jobId) {
  if (window.routeWorkPage?.('materials', jobId)) return;
  openModal('材料留档与存证', jobId, stateView('loading', '读取材料清单'));
  try {
    const rows = await api(`/api/v1/jobs/${encodeURIComponent(jobId)}/materials`);
    $('#modal-body').innerHTML = `<p></p><div class="table-wrap"><table><thead><tr><th>来源／类型</th><th>文件／业务记录</th><th>摘要及存证</th><th>操作</th></tr></thead><tbody>${rows.map(x => `<tr><td>${escapeHtml(x.origin)}<small>${escapeHtml(x.material_type)}</small></td><td>${escapeHtml(x.filename)}<small>${escapeHtml(x.source_record_id)}</small></td><td><small class="hash-text">${escapeHtml(x.sha256)}</small><small class="hash-text">${escapeHtml(x.transaction_id || '')}</small><small>${escapeHtml(x.verification_result || '')}</small></td><td><button class="table-button" data-material-url="${x.source_id ? '/api/v1/miniprogram/records/'+encodeURIComponent(x.source_id)+'/images/'+encodeURIComponent(x.material_id) : '/api/v1/jobs/'+encodeURIComponent(jobId)+'/materials/'+encodeURIComponent(x.material_id)+'/content'}" data-material-mime="${escapeHtml(x.mime_type)}">查看</button></td></tr>`).join('')}</tbody></table></div><div id="material-preview"></div>`;
  } catch (error) { $('#modal-body').innerHTML = stateView('error', '材料读取失败', error.message); }
}

function openModal(eyebrow, title, body) {
  state.modalToken=(state.modalToken || 0)+1;
  state.activeJobId = null;
  releaseTaskVideo();
  const taskBack=$(".task-detail-back");if(taskBack)taskBack.hidden=false;
  $("#modal-eyebrow").textContent = eyebrow;
  $("#modal-title").textContent = title;
  $("#modal-body").innerHTML = body;
  $("#modal-backdrop").hidden = false;
  if (new URLSearchParams(location.search).has("workspace")) {
    $("#modal-backdrop .modal").setAttribute("role", "region");
    $("#modal-backdrop .modal").removeAttribute("aria-modal");
    document.body.style.overflow = "auto";
  } else document.body.style.overflow = "hidden";
}
function closeModal() {
  if (new URLSearchParams(location.search).has("workspace")) return;
  state.modalToken=(state.modalToken || 0)+1;
  state.activeJobId = null;
  releaseTaskVideo();
  const preview = $('#material-preview');
  if (preview?.dataset.objectUrl) URL.revokeObjectURL(preview.dataset.objectUrl);
  $("#modal-backdrop").hidden = true; document.body.style.overflow = "";
}

async function loadMiniRecords() {
  try {
    const [data, tasks] = await Promise.all([api('/api/v1/miniprogram/records'), api('/api/v1/tasks?limit=100')]);
    for(let offset=tasks.items.length;offset<tasks.total;offset+=100){const page=await api(`/api/v1/tasks?limit=100&offset=${offset}`);tasks.items.push(...page.items);}
    const selected = $('#mini-task-select').value;
    $('#mini-task-select').innerHTML = '<option value="">请选择关联业务任务</option>' + tasks.items.map(t => `<option value="${escapeHtml(t.task_id)}">${escapeHtml(t.task_id)} · ${escapeHtml(t.target_name)}</option>`).join('');
    $('#mini-task-select').value = selected;
    $('#mini-status').textContent = `共 ${data.total} 条${data.synced_at ? " · 更新于 " + fmtDate(data.synced_at) : ""}${data.errors.length ? " · 部分数据同步失败" : ""}`;
    $('#mini-records').innerHTML = data.items.length ? data.items.map(row => `<tr><td>${escapeHtml(row.business_key)}</td><td>${fmtDate(row.occurred_at)}${row.occurred_at?.endsWith("Z") ? " UTC" : ""}</td><td>${row.result_count} 项</td><td>${row.attachments.length ? `${row.attachments.length} 份` : '—'}</td><td><button class="table-button" data-mini-detail="${escapeHtml(row.source_id)}">详情</button><button class="table-button" data-mini-run="${escapeHtml(row.source_id)}">关联并研判</button></td></tr>`).join('') : `<tr><td colspan="5" class="empty-cell">${stateView("empty", "暂无检测数据")}</td></tr>`;
  } catch (error) { $('#mini-status').textContent = error.message; }
}

async function showMiniRecord(id) {
  openModal('检测数据详情', id, stateView('loading', '正在读取结果'));
  try {
    const row = await api(`/api/v1/miniprogram/records/${encodeURIComponent(id)}`);
    $('#modal-body').innerHTML = `<p>源业务：${escapeHtml(row.business_key)} · 版本${row.identity.version}</p><p></p><p>${escapeHtml(row.association_semantics)}</p><div class="table-wrap"><table><thead><tr><th>单元ID</th><th>检测项目</th><th>分析数值</th><th>单位</th><th>上游结论</th></tr></thead><tbody>${row.results.map(x => `<tr><td>${escapeHtml(x.source_cell_id)}</td><td>${escapeHtml(x.test_item || '未提供')}</td><td>${escapeHtml(x.measured_value)}</td><td>${escapeHtml(x.unit || '未提供')}</td><td>${escapeHtml(x.result_conclusion || '未提供')}</td></tr>`).join('')}</tbody></table></div><div id="mini-images" data-source="${escapeHtml(id)}">${row.attachments.length ? '' : '暂无图片'}</div>${row.attachments.filter(x => x.mediaType === 'IMAGE').map(x => `<button class="secondary-button" data-mini-image="${escapeHtml(x.mediaId)}" data-mini-source="${escapeHtml(id)}">查看原图</button>`).join('')}<p>源交易：${escapeHtml(row.transaction_id)}</p>`;
  } catch (error) { $('#modal-body').innerHTML = stateView('error', '加载失败', error.message); }
}


async function downloadFoodArtifact(path) {
  if (!path.startsWith('/api/v1/')) throw new Error('无效的下载地址');
  // Downloads must originate in the top document in embedded browsers.
  if (window.parent !== window && typeof window.parent.downloadFoodArtifact === 'function') {
    return window.parent.downloadFoodArtifact(path);
  }
  try {
    const response = await fetch(path, {headers: state.apiKey ? {'X-API-Key':state.apiKey} : {}});
    if (!response.ok) throw new Error('文件读取失败，请检查接入密钥或作业状态');
    const url = URL.createObjectURL(await response.blob());
    const anchor = document.createElement('a'); anchor.href = url;
    anchor.download = path.split('/').pop();
    document.body.append(anchor); anchor.click(); anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch(error) { toast('下载失败', error.message, 'error'); }
}

document.addEventListener("click", async (event) => {
  const download = event.target.closest('a[href^="/api/v1/"]');
  if (download) {
    event.preventDefault();
    await downloadFoodArtifact(download.getAttribute('href'));
    return;
  }

  const retry = event.target.closest('[data-retry-job]');
  if (retry) {
    const approved = await requestConfirmation({title:'重试失败作业', message:'将重新研判此任务，并保留已有研判记录。', scope:escapeHtml(retry.dataset.retryJob), confirmText:'确认重试'});
    if (!approved) return;
    retry.disabled = true;
    try {
      const job = await api('/api/v1/jobs/' + encodeURIComponent(retry.dataset.retryJob) + '/retry', {method:'POST'});
      if(new URLSearchParams(location.search).has('workspace'))parent.postMessage({type:'food-data-changed'},location.origin);
      else {loadDashboard();if(state.view==='tasks')loadTasks();if(state.view==='reports')loadJobs();}
      await showJob(job.job_id);
    } catch(error) { toast('重试失败', error.message, 'error'); }
    finally { retry.disabled = false; }
    return;
  }
  const materials = event.target.closest('[data-job-materials]');
  if (materials) showJobMaterials(materials.dataset.jobMaterials);
  const material = event.target.closest('[data-material-url]');
  if (material) {
    material.disabled = true;
    const target = $('#material-preview');
    if (target) target.textContent = '正在加载材料…';
    try {
      const response = await fetch(material.dataset.materialUrl, {headers: state.apiKey ? {'X-API-Key':state.apiKey} : {}});
      if (!response.ok) throw new Error((await response.json()).detail);
      const blob = await response.blob(), url = URL.createObjectURL(blob);
      const node = document.createElement(material.dataset.materialMime.startsWith('video/') ? 'video' : 'img');
      node.style.maxWidth = '100%'; node.style.maxHeight = '500px'; node.controls = true;
      node.src = url;
      const link = document.createElement('a');
      link.href = url; link.target = '_blank'; link.rel = 'noopener';
      link.className = 'secondary-button'; link.textContent = '在新窗口查看原文件';
      if (target?.isConnected) {
        if (target.dataset.objectUrl) URL.revokeObjectURL(target.dataset.objectUrl);
        target.dataset.objectUrl = url; target.replaceChildren(link, document.createElement('br'), node);
        target.scrollIntoView({behavior: 'smooth', block: 'start'});
      } else URL.revokeObjectURL(url);
    } catch (error) { if (target?.isConnected) target.textContent = error.message; }
    finally { material.disabled = false; }
  }
  const miniDetail = event.target.closest('[data-mini-detail]');
  if (miniDetail) showMiniRecord(miniDetail.dataset.miniDetail);
  const miniRun = event.target.closest('[data-mini-run]');
  if (miniRun) {
    const taskId = $('#mini-task-select').value;
    if (!taskId) { toast('请选择关联业务任务', '上游记录没有监管任务编号，系统不会擅自拼接。', 'error'); return; }
    if (!await requestConfirmation({title:'确认关联并研判',
      message:`将检测结果关联到 ${taskId}，生成报告并归档。`,
      scope:'<p>本次关联使用仿真任务，不代表同一真实样品。</p>',
      confirmText:'开始分析'})) return;
    miniRun.disabled = true;
    try {
      const job = await api(`/api/v1/miniprogram/records/${encodeURIComponent(miniRun.dataset.miniRun)}/jobs?task_id=${encodeURIComponent(taskId)}`, {method:'POST'});
      toast('任务已提交', '可在研判报告中查看进度。');
      switchView('reports'); showJob(job.job_id);
    } catch (error) { toast('提交失败', error.message, 'error'); }
    finally { miniRun.disabled = false; }
  }
  const miniImage = event.target.closest('[data-mini-image]');
  if (miniImage) {
    miniImage.disabled = true;
    try {
      const headers = state.apiKey ? {'X-API-Key':state.apiKey} : {};
      const response = await fetch(`/api/v1/miniprogram/records/${encodeURIComponent(miniImage.dataset.miniSource)}/images/${encodeURIComponent(miniImage.dataset.miniImage)}`, {headers});
      if (!response.ok) throw new Error((await response.json()).detail);
      const url = URL.createObjectURL(await response.blob());
      const img = document.createElement('img'); img.alt = '已通过摘要核验的外部原图'; img.style.maxWidth = '100%';
      img.onload = img.onerror = () => URL.revokeObjectURL(url); img.src = url;
      const target = $('#mini-images'); if (target?.dataset.source === miniImage.dataset.miniSource) target.replaceChildren(img);
    } catch (error) { toast('原图获取失败', error.message, 'error'); }
    finally { miniImage.disabled = false; }
  }
  const viewTarget = event.target.closest("[data-view-target]");
  if (viewTarget) switchView(viewTarget.dataset.viewTarget);
  const nav = event.target.closest("[data-view]");
  if (nav) switchView(nav.dataset.view);
  const taskVideo = event.target.closest("[data-task-video]");
  if (taskVideo) showTask(taskVideo.dataset.taskVideo, true);
  const detail = event.target.closest("[data-detail-task]");
  if (detail) openWorkspace(detail.dataset.detailTask);
  const quickDetail = event.target.closest("[data-detail-quick]");
  if (quickDetail) showQuickTest(quickDetail.dataset.detailQuick);
  const quickTask = event.target.closest("[data-quick-task]");
  if (quickTask) {
    closeModal();
    $("#quick-task-id").value = quickTask.dataset.quickTask;
    state.quickOffset = 0;
    switchView("quick-tests");
  }
  const run = event.target.closest("[data-run-task]");
  if (run) runTask(run.dataset.runTask, run);
  const job = event.target.closest("[data-job]");
  if (job) showJob(job.dataset.job);
  const reportTab = event.target.closest("[data-report-tab]");
  if (reportTab && state.activeResult) renderResultModal(state.activeResult.job, state.activeResult.result, reportTab.dataset.reportTab);
  const copy = event.target.closest("[data-copy]");
  if (copy) navigator.clipboard.writeText(copy.dataset.copy).then(() => toast("已复制", copy.dataset.copy));
  const copyTarget = event.target.closest("[data-copy-target]");
  if (copyTarget) navigator.clipboard.writeText($(`#${copyTarget.dataset.copyTarget}`).textContent).then(() => toast("代码已复制"));
});

$("#modal-close").addEventListener("click", closeModal);
$("#confirm-cancel").addEventListener("click", () => settleConfirmation(false));
$("#confirm-submit").addEventListener("click", () => settleConfirmation(true));
$("#mobile-nav-toggle").addEventListener("click", () => setNavigation(!document.body.classList.contains("nav-open")));
$("#nav-scrim").addEventListener("click", closeNavigation);
$("#modal-backdrop").addEventListener("click", (event) => { if (event.target.id === "modal-backdrop") closeModal(); });
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (state.confirmResolver) settleConfirmation(false);
  else { closeModal(); closeNavigation(); }
});
window.addEventListener("resize", () => { if (window.innerWidth > 1024) closeNavigation(); });
$("#search-tasks").addEventListener("click", () => { state.taskOffset = 0; loadTasks(); });
$("#reset-tasks").addEventListener("click", () => { $("#task-keyword").value = ""; $("#task-risk").value = ""; for(const id of ["task-subject","task-item","task-date-from","task-date-to","task-status"]) $("#"+id).value=""; state.taskOffset = 0; loadTasks(); });
$("#task-prev").addEventListener("click", () => { if(state.taskLoading)return; state.taskOffset = Math.max(0, state.taskOffset - state.taskLimit); loadTasks(); });
$("#task-next").addEventListener("click", () => { if(state.taskLoading)return; state.taskOffset += state.taskLimit; loadTasks(); });
$("#search-quick-tests").addEventListener("click", () => { state.quickOffset = 0; loadQuickTests(); });
$("#reset-quick-tests").addEventListener("click", () => { $("#quick-keyword").value = ""; $("#quick-task-id").value = ""; state.quickOffset = 0; loadQuickTests(); });
$("#quick-prev").addEventListener("click", () => { if(state.quickLoading)return; state.quickOffset = Math.max(0, state.quickOffset - state.quickLimit); loadQuickTests(); });
$("#quick-next").addEventListener("click", () => { if(state.quickLoading)return; state.quickOffset += state.quickLimit; loadQuickTests(); });
$("#refresh-jobs").addEventListener("click", loadJobs);


if (!new URLSearchParams(location.search).has("workspace")) {
loadHealth();
loadDashboard();
}

let videoOffset = 0, videoLimit = 20, videoTotal = 0;
let videoRequestSequence = 0;
async function loadVideos() {
 const request=++videoRequestSequence;
 $('#video-size').disabled=$('#video-go').disabled=true;
 $('#videos-body').innerHTML=tableState(3,'loading','正在加载视频');
 try {
  const data = await api(`/api/v1/videos?offset=${videoOffset}&limit=${videoLimit}&keyword=${encodeURIComponent($('#video-keyword').value)}`);
  if(request!==videoRequestSequence)return;
  videoTotal=data.total;
  $('#video-count').textContent = `视频记录（${data.total} 段）`;
  $('#videos-body').innerHTML = data.items.map(v=>`<tr><td>${escapeHtml("视频 " + (v.quick_test_result_id?.split("-").pop() || v.id.slice(0,8)))}</td><td>${escapeHtml(v.task_id || "未配对")}${v.quick_test_result_id ? `<small>${escapeHtml(v.quick_test_result_id)}</small>` : ""}</td><td>${v.media_status === "pending" ? '<span class="tag orange-tag">待接入</span>' : v.media_status === "unavailable" ? '<span class="tag red-tag">文件损坏</span>' : `<button class="action-link" data-library-video="${v.id}" data-video-label="${escapeHtml("视频 " + (v.quick_test_result_id?.split("-").pop() || v.id.slice(0,8)))}">播放</button>`}</td></tr>`).join('');
  $('#video-page').textContent = `${Math.floor(videoOffset/videoLimit)+1} / ${Math.max(1,Math.ceil(data.total/videoLimit))}`;
  $('#video-prev').disabled=videoOffset===0; $('#video-next').disabled=videoOffset+videoLimit>=data.total;
 } catch(e) { if(request!==videoRequestSequence)return; $('#videos-body').innerHTML=tableState(3,'error','视频库加载失败',e.message); }finally{if(request===videoRequestSequence)$('#video-size').disabled=$('#video-go').disabled=false;}
}
async function loadTaskVideoList(taskId) {
 const video=$('#task-video');
 const data=await api(`/api/v1/videos?task_id=${encodeURIComponent(taskId)}&limit=100`);
 for(let offset=100;offset<data.total;offset+=100){ const page=await api(`/api/v1/videos?task_id=${encodeURIComponent(taskId)}&limit=100&offset=${offset}`);data.items.push(...page.items); }
 if(!video.isConnected || !data.items.length)return;
 const unavailable=data.items.filter(v=>v.media_status==='unavailable').length;
 if($('#task-video-health')) $('#task-video-health').textContent=unavailable ? `${unavailable} 段文件损坏` : '文件可用';
 const holder=document.createElement('div');holder.className='tracking-toolbar';
 holder.innerHTML=`<label>任务视频（${data.total} 段） <select id="task-video-choice">${data.items.map(v=>`<option value="${v.id}" ${["unavailable","pending"].includes(v.media_status) ? "disabled" : ""}>${escapeHtml("视频 " + (v.quick_test_result_id?.split("-").pop() || v.id.slice(0,8)))}${v.media_status === "unavailable" ? "（文件损坏）" : ""}</option>`).join('')}</select></label>`;
 video.closest('.tracked-video').before(holder);
 holder.querySelector('select').addEventListener('change',e=>{
  const id=e.target.value;
  releaseTaskVideo();
  const previous=$('#task-video');
  const fresh=previous.cloneNode(false);previous.replaceWith(fresh);
  const layer=$('#tracking-overlay');layer.getContext('2d').clearRect(0,0,layer.width,layer.height);
  const oldSelect=$('#tracking-person'), newSelect=oldSelect.cloneNode(false);
  newSelect.innerHTML='<option value="all">全部人物</option>';newSelect.disabled=false;oldSelect.replaceWith(newSelect);
  const oldToggle=$('#show-tracking'), newToggle=oldToggle.cloneNode(false);newToggle.disabled=false;newToggle.checked=true;oldToggle.replaceWith(newToggle);
  $('#task-video-status').hidden=false;$('#task-video-status').textContent='正在加载视频…';
  loadTaskVideo(taskId,id ? `/api/v1/videos/${encodeURIComponent(id)}/content` : undefined);
  loadVideoAnnotations(taskId,id ? `/api/v1/videos/${encodeURIComponent(id)}/annotations` : undefined);
 });
 const choice=holder.querySelector('select');
 const first=data.items.find(v=>!["unavailable","pending"].includes(v.media_status));
 if(first){choice.value=first.id;choice.dispatchEvent(new Event('change'));}
}
function showLibraryVideo(id, label) {
  if (window.routeWorkPage?.('video', id, -1, label)) return;
 openModal('视频证据','视频详情',`<div class="tracked-video"><video id="task-video" controls playsinline preload="metadata"></video><canvas id="tracking-overlay" aria-hidden="true"></canvas></div><div class="tracking-toolbar"><label><input id="show-tracking" type="checkbox" checked> 显示人物框</label><label>人物 <select id="tracking-person"><option value="all">全部人物</option></select></label></div><div id="live-captions"></div><p id="task-video-status">正在加载视频…</p>`);
 loadTaskVideo(id,`/api/v1/videos/${encodeURIComponent(id)}/content`);
 loadVideoAnnotations(id,`/api/v1/videos/${encodeURIComponent(id)}/annotations`);
}
document.addEventListener('click',e=>{const b=e.target.closest('[data-library-video]');if(b)showLibraryVideo(b.dataset.libraryVideo, b.dataset.videoLabel);});
$('#video-search').addEventListener('click',()=>{videoOffset=0;loadVideos();});
$('#video-prev').addEventListener('click',()=>{videoOffset=Math.max(0,videoOffset-videoLimit);loadVideos();});
$('#video-next').addEventListener('click',()=>{videoOffset+=videoLimit;loadVideos();});

async function showVideoReview(jobId){
 if(window.routeWorkPage?.('video-review',jobId))return;
 openModal('研判输入','逐段视频核验',stateView('loading','正在读取核验明细'));
 try {
  const data=await api(`/api/v1/jobs/${encodeURIComponent(jobId)}/video-review`);
  $('#modal-body').innerHTML=`<p>已核验 ${data.coverage.reviewed_videos}/${data.coverage.expected_videos} 段，共 ${data.coverage.sampled_frames} 帧画面。</p>`+data.videos.map(v=>`<details class="modal-section"><summary>${escapeHtml("视频 " + (v.quick_test_result_id?.split("-").pop() || v.id.slice(0,8)))}</summary><p>${v.reviewed_frames != null ? `已核验 ${v.reviewed_frames}/${v.expected_frames ?? v.decoded_frames} 帧` : `时间点：${v.frame_times.join('、')} 秒`}；caption ${v.caption_segments} 段；轨迹 ${v.tracking_points} 点。</p>${v.reviews.map(r=>`<p>${escapeHtml(r.summary || r.review?.summary || "")}</p>`).join('')}<p class="hash-text">视频 SHA-256：${escapeHtml(v.video_sha256)}</p></details>`).join('');
 }catch(error){$('#modal-body').innerHTML=stateView('error','核验明细读取失败',error.message);}
}
document.addEventListener('click',e=>{const b=e.target.closest('[data-video-review-job]');if(b)showVideoReview(b.dataset.videoReviewJob);});

// Refresh a running job in place; never reopen a dialog the user has closed.
let jobRefreshBusy=false;
setInterval(async()=>{
 if(document.hidden || jobRefreshBusy)return;
 const jobId=state.activeJobId;
 if(jobId && !$('#modal-backdrop').hidden){
  jobRefreshBusy=true;
  try{await showJob(jobId,true);}finally{jobRefreshBusy=false;}
 }
},5000);

setInterval(() => { if (!document.hidden && !new URLSearchParams(location.search).has("workspace")) loadHealth(); }, 30000);
document.addEventListener("visibilitychange", () => { if (!document.hidden && !new URLSearchParams(location.search).has("workspace")) loadHealth(); });

const workspaceTitles=['任务信息','留档材料','视频事件','判定规则','研判报告','存储回执','存证验真','接口记录','复核处置'];
function fieldValue(value){
 if(value===null || value===undefined || value==='')return '<span class="muted">未提供</span>';
 if(typeof value==='boolean')return value?'是':'否';
 const names={quick_test_image:'快检图片',kitchen_video:'厨房视频',risk_report:'研判报告'};
 return escapeHtml(typeof value==='object'?JSON.stringify(value,null,2):(names[value]||String(value)));
}
async function openWorkspace(taskId,index=-1){
  if (window.routeWorkPage?.('task', taskId, index)) return;
 openModal('任务资料',taskId,stateView('loading','正在读取任务资料'));
 try{state.taskWorkspace=await api(`/api/v1/tasks/${encodeURIComponent(taskId)}/workspace`);renderWorkspace(index);}catch(e){$('#modal-body').innerHTML=stateView('error','资料读取失败',e.message);}
}
function workspaceRecordName(index,row,i,data){
 if(index===5||index===6){
  const material=index===5?row:data.groups[5].records.find(x=>x.material_id===row.material_id);
  if(material?.material_type==='quick_test_image')return '快检图片';
  if(material?.material_type==='kitchen_video')return '厨房视频';
  if(material?.material_type==='研判报告及关联记录')return index===5?'演示归档 · 研判报告及关联记录':'演示凭证 · 文件摘要校验';
  if(material?.material_type==='risk_report'){
   return '研判报告';
  }
 }
 return workspaceTitles[index]+(data.groups[index].records.length>1?' '+(i+1):'');
}
function quickMeasurement(item) {
 const value=escapeHtml(item.measured_value ?? '—');
 const unit=String(item.display_unit || item.unit || '').trim();
 if(!unit || ['未明确单位','未知','未提供','定性'].includes(unit)) return value;
 return `${value} ${escapeHtml(unit)}`;
}
function conclusionHeading(data) {
 const previous=data.report_job_id && data.workflow?.latest_job_id && data.report_job_id!==data.workflow.latest_job_id;
 return previous ? '上次研判结论' : '研判结论';
}
function workspaceOverview(data, videoOnly=false){
 const common=data.groups[0].records[0]||{}, report=data.report_content;
 const material=data.groups[1].records.find(m=>String(m.mime_type||'').startsWith('image/'));
 const quick=data.quick_tests.map(q=>`<tr><td>${escapeHtml(q.test_item)}</td><td>${quickMeasurement(q)}</td><td>${escapeHtml(q.reference_value||'')}</td></tr>`).join('');
 return `<section class="task-overview-heading"><h3>${escapeHtml(common.inspection_target_name||data.task_id)}</h3><p>${escapeHtml(common.inspection_matter||'')} · ${escapeHtml(common.inspection_date||'')}</p></section>
 ${!videoOnly && report?`<section class="task-conclusion"><h3>${conclusionHeading(data)}</h3><p>${report?escapeHtml(report.model_review_conclusion||report.risk_summary):'尚无研判结果'}</p>${report?.recommended_action && report.recommended_action!=='无'?`<h3>处置建议</h3><p>${escapeHtml(report.recommended_action)}</p>`:''}</section>`:''}
 <div class="evidence-layout ${videoOnly?'video-only':''}"><section class="evidence-panel"><h3>视频证据</h3>${data.groups[2].records.length && data.workflow.materials_ready?`<div class="tracked-video"><video id="task-video" controls playsinline preload="metadata" aria-label="厨房监控视频"></video><canvas id="tracking-overlay" aria-hidden="true"></canvas></div><div class="tracking-toolbar"><label><input id="show-tracking" type="checkbox" checked> 人物框</label><label>人物 <select id="tracking-person"><option value="all">全部人物</option></select></label></div><div id="live-captions"></div><p id="task-video-status" role="status">正在加载视频…</p>`:(data.groups[2].records.length?'<p>视频材料尚未就绪</p>':'<p>此任务无关联视频</p>')}</section>
 <section class="evidence-panel" ${videoOnly?'hidden':''}><h3>快检结果</h3><div class="table-wrap"><table class="quick-overview"><thead><tr><th>项目</th><th>检测值</th><th>参考值</th></tr></thead><tbody>${quick}</tbody></table></div>${material?`<button class="text-button" data-material-url="/api/v1/quick-tests/${encodeURIComponent(material.quick_test_result_id || data.quick_tests.find(q => q.sample_id === material.sample_id)?.quick_test_result_id || data.quick_tests[0]?.quick_test_result_id || "")}/image" data-material-mime="${escapeHtml(material.mime_type)}">查看大图</button><div id="task-image-preview" class="task-image-preview" aria-live="polite">正在加载检测图片…</div>`:''}</section></div>`;
}
let workspaceRefreshBusy=false;
async function refreshWorkspaceRecords(taskId, token=state.modalToken){
 if(workspaceRefreshBusy)return;
 workspaceRefreshBusy=true;
 try{
  const data=await api(`/api/v1/tasks/${encodeURIComponent(taskId)}/workspace`);
  if(state.modalToken!==token||state.taskWorkspace?.task_id!==taskId||state.activeJobId||$('#modal-backdrop').hidden)return;
  const index=state.workspaceIndex, previous=state.taskWorkspace;
  state.taskWorkspace=data;
  if(index===-4||(index===-3&&(data.report_job_id!==previous.report_job_id||data.workflow.workflow_status!==previous.workflow?.workflow_status))){renderWorkspace(index);return;}
  const actions=$('#modal-body .workspace-actions');
  if(actions)actions.innerHTML=workflowPill(data.workflow.workflow_status)+taskAction({...data.workflow,task_id:data.task_id});
  // Refresh completion text without replacing the video player or an unsaved review form.
  if(index===-1&&data.report_content){
   let conclusion=$('#modal-body .task-conclusion');
   const evidence=$('#modal-body .evidence-layout');
   if(!conclusion&&evidence){conclusion=document.createElement('section');conclusion.className='task-conclusion';evidence.before(conclusion);}
   if(conclusion){const report=data.report_content;conclusion.innerHTML=`<h3>${conclusionHeading(data)}</h3><p>${escapeHtml(report.model_review_conclusion||report.risk_summary)}</p>${report.recommended_action&&report.recommended_action!=='无'?`<h3>处置建议</h3><p>${escapeHtml(report.recommended_action)}</p>`:''}`;}
  }
 }catch(error){console.warn('任务状态刷新失败，将自动重试');}
 finally{workspaceRefreshBusy=false;}
}
setInterval(()=>{
 const data=state.taskWorkspace;
 if(document.hidden||state.activeJobId||!data||$('#modal-backdrop').hidden)return;
 if(['queued','running'].includes(data.workflow?.workflow_status))refreshWorkspaceRecords(data.task_id);
},5000);
document.addEventListener('visibilitychange',()=>{
 if(!document.hidden&&!state.activeJobId&&state.taskWorkspace&&!$('#modal-backdrop').hidden)refreshWorkspaceRecords(state.taskWorkspace.task_id);
});
function renderWorkspace(index){
 clearTimeout(state.workspaceRecordTimer);
 state.workspaceIndex=index;
 state.activeJobId=null;state.modalToken=(state.modalToken||0)+1;
 const priorReview=$('#review-form');if(priorReview)state.reviewDraft=Object.fromEntries(new FormData(priorReview));
 releaseTaskVideo();
 state.overviewImageRequest=(state.overviewImageRequest||0)+1;
 if(state.overviewImageUrl){URL.revokeObjectURL(state.overviewImageUrl);state.overviewImageUrl=null;}
 const data=state.taskWorkspace;
 $("#modal-title").textContent=data.task_id;
 const status={pending:'待接入',syncing:'接入中',ready:'已接入',failed:'接入失败'}[data.platform.status]||'待接入';
 const mainTabs=[[-1,'任务概览'],[-2,'视频证据'],[-3,'研判报告'],[-4,'研判记录'],[0,'详细资料'],[5,'存证信息'],[8,'复核处置']];
 const section=index<0?index:index===8?8:[5,6].includes(index)?5:0;
 const subTabs=section===0?[0,1,2,3,4,7]:section===5?[5,6]:[];
 let taskNav=$('#task-section-nav');
 if(!taskNav){taskNav=document.createElement('nav');taskNav.id='task-section-nav';taskNav.className='report-tabs business-tabs';taskNav.setAttribute('aria-label','任务内容');$('#modal-body').before(taskNav);}
 taskNav.innerHTML=mainTabs.map(([i,t])=>`<button data-workspace-tab="${i}" class="${i===section?'active':''}" aria-current="${i===section?'page':'false'}">${t}</button>`).join('');
 const back=$('.task-detail-back');if(back)back.hidden=true;
 let content='';
 if(index===-4){
  const records=data.job_records||[];
  content=`<div class="table-wrap"><table class="data-table"><thead><tr><th>研判编号</th><th>提交时间</th><th>状态</th><th>操作</th></tr></thead><tbody>${records.map(job=>`<tr><td>${escapeHtml(job.job_id)}</td><td>${fmtDate(job.submitted_at)}</td><td>${statusPill(job.status)}</td><td><button class="action-link" data-job="${escapeHtml(job.job_id)}">${job.status==='completed'?'查看报告':job.status==='failed'?'查看原因':'查看进度'}</button></td></tr>`).join('')||'<tr><td colspan="4" class="empty-cell">暂无研判记录</td></tr>'}</tbody></table></div>`;
 }else if(index===-3){
  const latest = data.workflow?.latest_job_id;
  const needsAttention = ['queued','running','failed'].includes(data.workflow?.workflow_status);
  const reportJob = needsAttention && latest ? latest : data.report_job_id;
  if(reportJob){showJob(reportJob);return;}
  content='<p class="empty-cell">尚无研判报告</p>';
 }else if(index===-2){content=workspaceOverview(data,true);}
 else if(index===-1){content=workspaceOverview(data);}
 else if(index<8){
  const group=data.groups[index];
  content=group.records.length?group.records.map((r,i)=>`<details class="modal-section field-record" ${i===0?'open':''}><summary>${escapeHtml(workspaceRecordName(index,r,i,data))}</summary><table class="field-table"><tbody>${group.fields.map(f=>`<tr><th>${escapeHtml(f.label)}</th><td>${fieldValue(r[f.key])}</td></tr>`).join('')}</tbody></table>${index===1&&data.platform.status==='ready'?`<button class="secondary-button" data-material-url="/api/v1/tasks/${encodeURIComponent(data.task_id)}/platform-materials/${encodeURIComponent(r.source_material_id)}" data-material-mime="${escapeHtml(r.mime_type)}">查看平台材料</button>`:''}</details>`).join(''):'<p class="empty-cell">暂无记录</p>';
 }else{
  content=`${data.reports.length?`<form id="review-form" class="review-form"><label>报告<select name="report_id">${data.reports.map(r=>`<option value="${escapeHtml(r.report_id)}">${escapeHtml(({quick_test:'快检报告',video:'视频报告',comprehensive:'综合报告'})[r.report_type]||r.report_type)}</option>`).join('')}</select></label><label>复核结果<select name="manual_review_status"><option>确认</option><option>修正</option><option>驳回</option></select></label><label>复核人员<input name="reviewer_name" required maxlength="20"></label><label>复核结论<textarea name="manual_review_conclusion" required maxlength="500"></textarea></label><label>处置动作<textarea name="recommended_review_action" required maxlength="500"></textarea></label><button class="primary-button" type="submit">保存复核</button></form>`:'<p class="empty-cell">暂无可复核报告</p>'}${data.reviews.map(r=>`<section class="modal-section"><h3>${escapeHtml(r.manual_review_status)} · ${escapeHtml(r.reviewer_name)}</h3><p>${escapeHtml(r.manual_review_conclusion)}</p><p>${escapeHtml(r.recommended_review_action)}</p><p>${fmtDate(r.review_time)} · ${r.platform_status==='synced'?'已回传平台':'待回传平台'}</p></section>`).join('')}`;
 }
 $('#modal-body').innerHTML=`<div class="workspace-actions">${workflowPill(data.workflow.workflow_status)}${taskAction({...data.workflow,task_id:data.task_id})}</div>${subTabs.length?`<div class="field-navigation">${subTabs.map(i=>`<button class="text-button ${i===index?'active':''}" aria-current="${i===index?'page':'false'}" data-workspace-tab="${i}">${workspaceTitles[i]}</button>`).join('')}</div>`:''}${content}<div id="material-preview"></div>`;
 if(index===-4 && (data.job_records||[]).some(job=>['queued','running'].includes(job.status)))state.workspaceRecordTimer=setTimeout(()=>{if(!document.hidden)refreshWorkspaceRecords(data.task_id);},5000);
 if([-1,-2].includes(index)&&data.groups[2].records.length&&data.workflow.materials_ready){loadTaskVideo(data.task_id);loadVideoAnnotations(data.task_id);}if(index===-1)loadOverviewImage(data);
 const form=$('#review-form');if(form && state.reviewDraft){for(const [key,value] of Object.entries(state.reviewDraft)){const field=form.elements.namedItem(key);if(field)field.value=value;}}
 if(form)form.addEventListener('submit',async e=>{
  e.preventDefault();const button=form.querySelector('button');button.disabled=true;
  try{const result=await api(`/api/v1/tasks/${encodeURIComponent(data.task_id)}/reviews`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(Object.fromEntries(new FormData(form)))});state.reviewDraft=null;if(new URLSearchParams(location.search).has("workspace"))parent.postMessage({type:"food-work-dirty",dirty:false},location.origin);toast(result.platform_status==='synced'?'复核已保存并回传':'复核已保存，平台回传失败',result.platform_error||'');await openWorkspace(data.task_id,8);}catch(err){toast('保存失败',err.message,'error');button.disabled=false;}
 });
}
document.addEventListener('click',e=>{const t=e.target.closest('[data-workspace-task]');if(t)openWorkspace(t.dataset.workspaceTask);const tab=e.target.closest('[data-workspace-tab]');if(tab){const index=Number(tab.dataset.workspaceTab);renderWorkspace(index);if(!state.activeJobId)refreshWorkspaceRecords(state.taskWorkspace.task_id);}});
async function loadPlatformSummary(){
 try{const x=await api('/api/v1/platform/summary');$('#platform-summary').innerHTML=`<div><span>已接入平台</span><strong>${x.ready}</strong></div><div><span>接入中</span><strong>${x.syncing}</strong></div><div><span>待接入</span><strong>${x.pending}</strong></div><div><span>接入失败</span><strong>${x.failed}</strong></div>`;}catch(e){$('#platform-summary').textContent='平台接入状态读取失败';}
}


// Keep keyboard search consistent with the query button.
document.querySelectorAll("#view-tasks .filter-panel input").forEach(input=>input.addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();state.taskOffset=0;loadTasks();}}));

function updateAdvancedFilterCount(){
 const count=Array.from(document.querySelectorAll('#task-advanced input,#task-advanced select')).filter(el=>el.value).length;
 document.querySelector('#task-advanced summary').textContent=count?`更多筛选（${count}）`:'更多筛选';
}
document.querySelector('#task-advanced').addEventListener('input',updateAdvancedFilterCount);
document.querySelector('#task-advanced').addEventListener('change',updateAdvancedFilterCount);
document.querySelector('#reset-tasks').addEventListener('click',updateAdvancedFilterCount);

document.querySelectorAll("#view-quick-tests .filter-panel input").forEach(input=>input.addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();state.quickOffset=0;loadQuickTests();}}));

function searchReports(){if(state.jobsLoading)return;state.reportOffset=0;loadJobs();}
$('#report-search').addEventListener('click',searchReports);
$('#report-reset').addEventListener('click',()=>{if(state.jobsLoading)return;for(const id of ['report-subject','report-from','report-to','report-risk','report-status'])$('#'+id).value='';searchReports();});
$('#report-prev').addEventListener('click',()=>{if(state.jobsLoading)return;state.reportOffset=Math.max(0,(state.reportOffset||0)-(state.reportLimit||12));loadJobs();});
$('#report-next').addEventListener('click',()=>{if(state.jobsLoading)return;state.reportOffset=(state.reportOffset||0)+(state.reportLimit||12);loadJobs();});
document.querySelectorAll('#view-reports .filter-panel input').forEach(el=>el.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();searchReports();}}));

async function loadDashboard(){
 if(state.dashboardLoading){state.dashboardRefreshPending=true;return;}
 state.dashboardLoading=true;
 const request=state.dashboardRequest=(state.dashboardRequest||0)+1;
 const specs=[['active',3],['completed',3]];
 if(!state.dashboardLoaded)specs.forEach(([name,cols])=>$('#dashboard-'+name).innerHTML=tableState(cols,'loading','正在加载'));
 const queries={
  active:async()=>{const results=await Promise.all([api('/api/v1/tasks?workflow_status=running&limit=5&offset=0'),api('/api/v1/tasks?workflow_status=queued&limit=5&offset=0')]);return {items:results.flatMap(r=>r.items).slice(0,5)};},
  completed:async()=>{const data=await api('/api/v1/report-search?status=completed&limit=50&offset=0');const seen=new Set();return {items:data.items.sort((a,b)=>new Date(b.completed_at||b.submitted_at)-new Date(a.completed_at||a.submitted_at)).filter(item=>{if(seen.has(item.task_id))return false;seen.add(item.task_id);return true;}).slice(0,5)};}
 };
 await Promise.all(specs.map(async([name,cols])=>{
  try{
   const data=await queries[name]();if(request!==state.dashboardRequest)return;
   const body=$('#dashboard-'+name);
   if(!data.items.length){body.innerHTML=`<tr><td colspan="${cols}" class="dashboard-empty">${{active:'暂无正在研判的任务',completed:'暂无已完成的研判'}[name]}</td></tr>`;return;}
   body.innerHTML=data.items.map(item=>{
    const subject=escapeHtml(item.target_name||item.subject||item.task_id);
    const task=escapeHtml(item.task_id);
    const details=`<button class="action-link" data-detail-task="${task}">查看任务</button>`;
    if(name==='active')return `<tr><td><strong>${subject}</strong></td><td>${workflowPill(item.workflow_status)}</td><td><button class="action-link" data-job="${escapeHtml(item.latest_job_id)}">查看进度</button></td></tr>`;
    return `<tr><td><strong>${subject}</strong></td><td>${fmtDate(item.completed_at||item.submitted_at)}</td><td><button class="action-link" data-job="${escapeHtml(item.job_id)}">查看报告</button></td></tr>`;
   }).join('');
  }catch(error){if(request===state.dashboardRequest)$('#dashboard-'+name).innerHTML=tableState(cols,'error','加载失败',error.message);}
 }));
 if(request===state.dashboardRequest)state.dashboardLoaded=true;
 state.dashboardLoading=false;
 if(state.dashboardRefreshPending){state.dashboardRefreshPending=false;queueMicrotask(loadDashboard);}
}
document.addEventListener('click',event=>{
 const status=event.target.closest('[data-dashboard-status]');
 if(status){$('#task-status').value=status.dataset.dashboardStatus;state.taskOffset=0;switchView('tasks');}
 if(event.target.closest('[data-dashboard-reports]')){$('#report-status').value='completed';state.reportOffset=0;switchView('reports');}
});
setInterval(()=>{if(!document.hidden && state.view==='dashboard' && !new URLSearchParams(location.search).has('workspace'))loadDashboard();},5000);

async function loadOverviewImage(data){
 const target=$('#task-image-preview');if(!target)return;
 const request=state.overviewImageRequest;
 const material=data.groups[1].records.find(m=>String(m.mime_type||'').startsWith('image/'));
 if(!material)return;
 try{
  const response=await fetch(`/api/v1/quick-tests/${encodeURIComponent(material.quick_test_result_id || data.quick_tests.find(q => q.sample_id === material.sample_id)?.quick_test_result_id || data.quick_tests[0]?.quick_test_result_id || "")}/image`,{headers:state.apiKey?{'X-API-Key':state.apiKey}:{}});
  if(!response.ok)throw new Error('图片读取失败');
  const blob=await response.blob();
  if(request!==state.overviewImageRequest||!target.isConnected)return;
  if(!blob.type.startsWith('image/'))throw new Error('材料不是图片');
  const image=document.createElement('img');image.alt='检测图片';image.src=URL.createObjectURL(blob);state.overviewImageUrl=image.src;
  target.replaceChildren(image);
 }catch(error){if(target.isConnected)target.textContent=error.message;}
}
function selectDashboardTab(name){
 document.querySelectorAll('[data-dashboard-tab]').forEach(button=>{const selected=button.dataset.dashboardTab===name;button.setAttribute('aria-selected',String(selected));button.tabIndex=selected?0:-1;});
 document.querySelectorAll('[data-dashboard-panel]').forEach(panel=>panel.hidden=panel.dataset.dashboardPanel!==name);
 const all=$('#dashboard-view-all');all.removeAttribute('data-dashboard-status');all.removeAttribute('data-dashboard-reports');
 if(name==='completed')all.setAttribute('data-dashboard-reports','');else all.setAttribute('data-dashboard-status','');
 all.textContent=name==='active'?'查看任务列表 →':'查看全部 →';
 state.dashboardTab=name;
 loadDashboard();
}
document.addEventListener('click',event=>{const tab=event.target.closest('[data-dashboard-tab]');if(tab)selectDashboardTab(tab.dataset.dashboardTab);});
document.querySelectorAll('[data-dashboard-tab]').forEach((button,index,buttons)=>button.addEventListener('keydown',event=>{
 if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
 event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:(index+(event.key==='ArrowRight'?1:-1)+buttons.length)%buttons.length;
 selectDashboardTab(buttons[next].dataset.dashboardTab);buttons[next].focus();
}));
const paginationConfig={task:{offset:'taskOffset',limit:'taskLimit',total:'taskTotal',busy:'taskLoading',load:loadTasks},quick:{offset:'quickOffset',limit:'quickLimit',total:'quickTotal',busy:'quickLoading',load:loadQuickTests},report:{offset:'reportOffset',limit:'reportLimit',total:'reportTotal',busy:'jobsLoading',load:loadJobs}};
for(const prefix of ['task','quick','report','video']){
 const config=paginationConfig[prefix];
 $('#'+prefix+'-size').addEventListener('change',event=>{
  if(prefix==='video'){videoLimit=Number(event.target.value);videoOffset=0;loadVideos();return;}
  state[config.limit]=Number(event.target.value);state[config.offset]=0;config.load();
 });
 const jump=()=>{
  if(config && state[config.busy])return;
  const input=$('#'+prefix+'-jump');const page=Number(input.value);
  const size=prefix==='video'?videoLimit:state[config.limit]||12,total=prefix==='video'?videoTotal:state[config.total];
  const pages=Math.max(1,Math.ceil((total||0)/size));
  if(!Number.isInteger(page)||page<1||page>pages){toast('页码超出范围',`请输入 1 至 ${pages} 之间的页码`,'error');input.focus();return;}
  if(prefix==='video'){videoOffset=(page-1)*size;loadVideos();}else{state[config.offset]=(page-1)*size;config.load();}
 };
 $('#'+prefix+'-go').addEventListener('click',jump);$('#'+prefix+'-jump').addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();jump();}});
}

function renderServiceDiagnostics(data){
 const rows=[['检查时间',fmtDate(data.timestamp)],['研判服务',data.record_count?'在线':'不可用'],['响应时间','—'],['存证服务',data.receipts_ready?'在线':'不可用']];
 $('#service-diagnostic-body').innerHTML=`<table class="field-table"><tbody>${rows.map(([label,value])=>`<tr><th>${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`).join('')}</tbody></table>`;
}
async function loadStatusTasks(silent=false){
 if(!$('#status-tasks-body'))return;
 const request=state.statusTaskRequest=(state.statusTaskRequest||0)+1;
 state.statusTaskLoading=true;
 $('#status-task-prev').disabled=$('#status-task-next').disabled=true;
 const status=state.statusTaskFilter||'running',offset=state.statusTaskOffset||0;
 if(!silent)$('#status-tasks-body').innerHTML=tableState(4,'loading','正在加载任务');
 try{
  const data=await api('/api/v1/report-search?'+new URLSearchParams({status,offset,limit:10}));
  if(request!==state.statusTaskRequest)return;
  state.statusTaskTotal=data.total;
  $('#status-tasks-body').innerHTML=data.items.map(job=>`<tr><td>${escapeHtml(job.subject||job.task_id)}<small>${escapeHtml(job.task_id)}</small></td><td>${escapeHtml(job.stage||'—')}</td><td>${fmtDate(job.submitted_at)}</td><td><div class="action-buttons"><button class="action-link" data-job="${escapeHtml(job.job_id)}">${status==='failed'?'查看原因':'查看进度'}</button>${status==='failed'?`<button class="action-link" data-retry-job="${escapeHtml(job.job_id)}">重试</button>`:''}</div></td></tr>`).join('')||`<tr><td colspan="4" class="dashboard-empty">${{running:'暂无运行中的任务',queued:'暂无排队任务',failed:'暂无失败任务'}[status]}</td></tr>`;
  $('#status-task-page').textContent=`第 ${Math.floor(offset/10)+1} / ${Math.max(1,Math.ceil(data.total/10))} 页`;
 }catch(error){if(request===state.statusTaskRequest)$('#status-tasks-body').innerHTML=tableState(4,'error','任务读取失败',error.message);}
 finally{if(request===state.statusTaskRequest){state.statusTaskLoading=false;$('#status-task-prev').disabled=offset===0;$('#status-task-next').disabled=offset+10>=(state.statusTaskTotal||0);}}
}
$('#check-services').addEventListener('click',async()=>{await loadHealth(true);await loadStatusTasks();});
$('#refresh-status-tasks').addEventListener('click',()=>{loadHealth();loadStatusTasks();});
document.querySelectorAll('[data-status-task-filter]').forEach(button=>button.addEventListener('click',()=>{
 state.statusTaskFilter=button.dataset.statusTaskFilter;state.statusTaskOffset=0;
 document.querySelectorAll('[data-status-task-filter]').forEach(other=>other.setAttribute('aria-selected',String(other===button)));
 loadStatusTasks();
}));
$('#status-task-prev').addEventListener('click',()=>{if(state.statusTaskLoading)return;state.statusTaskOffset=Math.max(0,(state.statusTaskOffset||0)-10);loadStatusTasks();});
$('#status-task-next').addEventListener('click',()=>{if(state.statusTaskLoading)return;state.statusTaskOffset=(state.statusTaskOffset||0)+10;loadStatusTasks();});
setInterval(()=>{if(!document.hidden && state.view==='status' && !new URLSearchParams(location.search).has('workspace') && !state.statusTaskLoading)loadStatusTasks(true);},15000);
