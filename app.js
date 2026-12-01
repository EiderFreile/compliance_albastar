// MI REFUGIO v4

const COLORS=[{id:'lav',hex:'#EDE9F8',dot:'#9B8EC4'},{id:'yellow',hex:'#FEF9C3',dot:'#CA8A04'},{id:'green',hex:'#DCFCE7',dot:'#16A34A'},{id:'pink',hex:'#FCE7F3',dot:'#DB2777'},{id:'blue',hex:'#DBEAFE',dot:'#2563EB'},{id:'peach',hex:'#FFEDD5',dot:'#EA580C'},{id:'gray',hex:'#F3F4F6',dot:'#6B7280'}];
const TIPO_ICONS={reunion:'👥',llamada:'📞',entrega:'⏰',recordatorio:'📌',otro:'🏢'};
const TABS=[{id:'wetlease',ico:'✈️',lbl:'Wet Lease',col:'blue'},{id:'formaciones',ico:'🎓',lbl:'MSM',col:'peach'},{id:'nc',ico:'🚨',lbl:'NC',col:'pink'},{id:'recordatorios',ico:'📌',lbl:'Notas',col:'lav'}];

let state={
  tab:'inicio',
  darkMode:localStorage.getItem('darkMode')==='true',
  checklists:{}, progress:{}, weekProgress:{}, noneProgress:{},
  notes:{}, gastos:{}, gastosWeek:{}, categorias:{},
  budget:parseFloat(localStorage.getItem('budget')||'0'),
  tareas:{}, eventos:{}, tareaCats:{}, porhacer:{}, wlIn:{}, wlOut:{}, wlInTemplate:{departamentos:{}, docs:{}}, formaciones:{},
  trabajoNotas:{}, nc:{},
};

let clColor=COLORS[0].id, noteColor=COLORS[1].id, clItems=[], editingPasos=[];
let calView='mes', calDate=new Date(), calSelected=todayKey();
let tareaFilter='todas';
let wlTab='in';
let editingWLDeps=[], editingWLDocs=[];

// ── Init ──
document.addEventListener('DOMContentLoaded',()=>{
  if(state.darkMode) document.body.classList.add('dark');
  initListeners();
  renderSettings();
  if('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(()=>{});
  if(typeof Notification!=='undefined'&&Notification.permission==='granted') startNotifCheck();
  document.addEventListener('visibilitychange',()=>{ if(document.visibilityState==='visible')checkAndSendNotif();});
  state.tab='nc'; renderNav(); navigateTo('nc');
});


// ── Calcula el estado efectivo de una tarea basado en sus pasos ──
function getEstadoEfectivo(t) {
  // status es la única fuente de verdad — normalizamos valores antiguos ('pendiente')
  // para que SIEMPRE coincida con el filtro que usa el propio tablero al pintar
  const s = t.status || 'en_espera';
  return s === 'pendiente' ? 'en_espera' : s;
}

// (drag-and-drop de tareas eliminado — el reordenar se hace con los botones ▲▼)

// Devuelve las tareas de una columna del kanban, en el mismo orden en que se pintan
// (filtradas por estado, ordenadas por prioridad primero) — usado tanto al pintar como al mover
function getTareaColItems(estado) {
  if (estado === 'terminada') {
    return Object.values(state.tareas).filter(t=>t.status==='terminada').sort((a,b)=>(b.completedAt||'').localeCompare(a.completedAt||'')).slice(0,20);
  }
  return Object.values(state.tareas)
    .filter(t => estado==='en_espera' ? (t.status==='en_espera'||t.status==='pendiente'||!t.status) : t.status===estado);
}

// Ordena por el campo `order` (lo que tú decides con las flechas).
// Si una tarea aún no tiene order asignado, cae por fecha de creación — nunca por prioridad.
function getSortedTareas(list) {
  return [...list].sort((a,b) => {
    const ao = a.order!==undefined ? a.order : (a.createdAt||0);
    const bo = b.order!==undefined ? b.order : (b.createdAt||0);
    return ao - bo;
  });
}

// Devuelve un valor de `order` que coloca un elemento nuevo ARRIBA del todo de su columna
function minOrderInStatus(estado){
  const items = getSortedTareas(getTareaColItems(estado));
  if(!items.length) return 0;
  const primero = items[0];
  const primerOrder = primero.order!==undefined ? primero.order : (primero.createdAt||0);
  return primerOrder - 10;
}

// Move tarea up or down in its column
function moveTarea(id, dir) {
  const t = state.tareas[id];
  if (!t) return;
  const estado = getEstadoEfectivo(t);
  const col = getSortedTareas(getTareaColItems(estado));
  // Normaliza SIEMPRE a valores únicos y crecientes — cura duplicados heredados (ej. varias tareas a la vez en order:0)
  col.forEach((item,i) => {
    const clean = i*10;
    if (item.order !== clean) {
      item.order = clean;
      DB.update(`refugio2/tareas/${item.id}`, {order: clean}).catch(e=>console.error('normalizando orden', e));
    }
  });
  const idx = col.findIndex(x=>x.id===id);
  if (idx === -1) return;
  const swapIdx = dir==='up' ? idx-1 : idx+1;
  if (swapIdx<0 || swapIdx>=col.length) return;
  const other = col[swapIdx];
  const aOrder = col[idx].order;
  const bOrder = other.order;
  // Optimista: se mueve YA en tu pantalla, sin esperar a Firebase
  col[idx].order = bOrder;
  other.order = aOrder;
  try {
    renderTareas();
    renderHoy();
  } catch(e) {
    showToast('❌ Error al repintar: '+e.message);
    console.error('moveTarea render error', e);
  }
  DB.update(`refugio2/tareas/${id}`, {order: bOrder}).catch(e=>{showToast('No se pudo guardar el orden'); console.error(e);});
  DB.update(`refugio2/tareas/${other.id}`, {order: aOrder}).catch(e=>{showToast('No se pudo guardar el orden'); console.error(e);});
}

// Move paso up or down
// (onDragStart, onDragOver, onDragEnd, onDrop eliminados — reordenar es solo con los botones ▲▼)


// ══════════════════════════════════════════
//  ÚNICA FUENTE DE VERDAD: cambiar estado
// ══════════════════════════════════════════
function setTareaStatus(id, newStatus) {
  const t = state.tareas[id]; if(!t) return;
  const updates = { status: newStatus };
  
  // Derivados del status - solo estos dos campos adicionales
  if(newStatus === 'en_curso') updates.hoy = true;
  if(newStatus === 'en_espera') updates.hoy = false;
  if(newStatus === 'terminada') { updates.hoy = false; updates.completedAt = todayKey(); }
  
  DB.update(`refugio2/tareas/${id}`, updates);
  // Firebase listener se encarga del resto - no hay que llamar a nada más
}



// Checkbox inteligente: completa tarea simple o siguiente paso
function completarTareaOPaso(id) {
  const t = state.tareas[id]; if(!t) return;
  if(!t.pasos || Object.keys(t.pasos).length === 0) {
    // Tarea simple: toggle terminada/en_espera
    setTareaStatus(id, t.status === 'terminada' ? 'en_espera' : 'terminada');
  } else {
    // Tarea con pasos: marcar siguiente paso pendiente
    const pasos = Object.values(t.pasos).sort((a,b)=>(a.order||0)-(b.order||0));
    const nextPaso = pasos.find(p=>!p.done && p.estado!=='terminada');
    if(nextPaso) togglePasoCheck(id, nextPaso.id, false);
    else setTareaStatus(id, 'terminada');
  }
}

// ── Firebase ──
function initListeners(){
  const t=todayKey(),w=weekKey();
  DB.listen('refugio2/checklists',d=>{state.checklists=d||{};renderChecklistsHome();renderChecklistsList();});
  DB.listen(`refugio2/progress/${t}`,d=>{state.progress=d||{};renderChecklistsHome();});
  DB.listen(`refugio2/progress/week_${w}`,d=>{state.weekProgress=d||{};renderChecklistsHome();});
  DB.listen('refugio2/progress/none',d=>{state.noneProgress=d||{};renderChecklistsHome();});
  DB.listen('refugio2/notes',d=>{state.notes=d||{};renderNotes();renderNotesHome();});
  DB.listen('refugio2/categorias',d=>{state.categorias=d||{};});
  DB.listen(`refugio2/gastos/${t}`,d=>{state.gastos=d||{};renderGastos();renderGastosHome();});
  DB.listen('refugio2/gastos',d=>{state.gastosWeek=d||{};renderGastos();});
  DB.listen('refugio2/tareas',d=>{state.tareas=d||{};renderTareas();renderHoy();limpiarTareasTerminadasViejas();});
  DB.listen('refugio2/porhacer',d=>{state.porhacer=d||{};renderPorHacer();renderPorHacerHome();});
  DB.listen('refugio2/tareaCats',d=>{state.tareaCats=d||{};renderTareaCatList();populateTareaCatSelect();});
  DB.listen('refugio2/eventos',d=>{state.eventos=d||{};renderCalendar();renderHoy();renderMiniCal();});
  DB.listen('refugio2/wlIn',d=>{state.wlIn=d||{};if(state.tab==='wetlease')renderWL();});
  DB.listen('refugio2/wlOut',d=>{state.wlOut=d||{};if(state.tab==='wetlease')renderWL();});
  DB.listen('refugio2/wlInTemplate',d=>{state.wlInTemplate=d||{departamentos:{}, docs:{}};});
  DB.listen('refugio2/formaciones',d=>{state.formaciones=d||{};renderFormaciones();renderMiniCal();});
  DB.listen('refugio2/trabajoNotas',d=>{state.trabajoNotas=d||{};if(state.tab==='recordatorios')renderTrabajoNotas();});
  DB.listen('refugio2/nc',d=>{state.nc=d||{};if(state.tab==='nc')renderNC();});
}

// ── Nav ──
function renderNav(){
  document.getElementById('bottom-nav').innerHTML=TABS.map(t=>{
    const isActive=state.tab===t.id;
    const c=t.col||'lav';
    return `
    <button class="nav-btn ${isActive?'active':''}" style="${isActive?`background:var(--${c}-light)!important;`:''}" onclick="navigateTo('${t.id}')">
      <div class="nav-icon" style="${isActive?`background:var(--${c}-light)!important;color:var(--${c})!important;`:''}">${t.ico}</div>
      <div class="nav-label" style="${isActive?`color:var(--${c})!important;`:''}">${t.lbl}</div>
    </button>`;
  }).join('');
}

function navigateTo(tab){
  state.tab=tab;
  document.querySelectorAll('.screen').forEach(s=>s.classList.remove('active'));
  document.getElementById('screen-'+tab)?.classList.add('active');
  renderNav();
  if(tab==='wetlease') renderWL();
  if(tab==='formaciones') renderFormaciones();
  if(tab==='nc') renderNC();
  if(tab==='recordatorios') renderTrabajoNotas();
}

// ── Color picker ──
function renderColorPicker(id,selected){
  const el=document.getElementById(id); if(!el) return;
  el.innerHTML=COLORS.map(c=>`<div class="color-dot ${c.id===selected?'selected':''}" style="background:${c.dot};" onclick="selectColor('${id}','${c.id}')"></div>`).join('');
}
function selectColor(pid,cid){
  if(pid==='cl-color-picker') clColor=cid;
  if(pid==='note-color-picker') noteColor=cid;
  renderColorPicker(pid,cid);
}

// ── Progress ring ──
function ring(done,total){
  const pct=total?done/total:0,r=12,circ=2*Math.PI*r,offset=circ*(1-pct);
  return `<svg class="progress-ring" viewBox="0 0 32 32"><circle class="ring-bg" cx="16" cy="16" r="${r}"/><circle class="ring-fill" cx="16" cy="16" r="${r}" stroke="${pct===1?'#16A34A':'#9B8EC4'}" stroke-dasharray="${circ}" stroke-dashoffset="${offset}" transform="rotate(-90 16 16)"/><text x="16" y="20" text-anchor="middle" font-size="9" font-weight="700" fill="var(--text-soft)" font-family="Plus Jakarta Sans,sans-serif">${done}/${total}</text></svg>`;
}

// ── CHECKLISTS ──
function shouldShow(cl){
  const f=cl.frecuencia||'daily';
  if(f==='daily'||f==='weekly'||f==='none') return true;
  const days=parseInt(f);
  if(!isNaN(days)){const diff=Math.floor((Date.now()-new Date(cl.createdAt||Date.now()).getTime())/86400000);return diff%days===0;}
  return true;
}
function getOpenIds(){const s=new Set();document.querySelectorAll('.cl-items.open').forEach(el=>s.add(el.id.replace('cli-','')));return s;}

function renderChecklistsHome(){
  const container=document.getElementById('checklists-home'); if(!container) return;
  const openIds=getOpenIds();
  const today=Object.values(state.checklists).filter(cl=>shouldShow(cl));
  if(!today.length){container.innerHTML=`<div class="empty-state"><div class="empty-icon">✅</div><p>Sin listas para hoy.<br>Ve a <strong>Listas</strong> para crear una.</p></div>`;return;}
  container.innerHTML=today.map(cl=>{
    const items=cl.items?Object.values(cl.items):[];
    const isW=cl.frecuencia==='weekly';
    const isNone=cl.frecuencia==='none';
    const prog=isNone?(state.noneProgress?.[cl.id]||{}):isW?(state.weekProgress?.[cl.id]||{}):(state.progress?.[cl.id]||{});
    const done=items.filter(it=>prog[it.id]).length;
    const dot=COLORS.find(c=>c.id===cl.color)?.dot||'#9B8EC4';
    const tag=isW?`<span style="font-size:10px;background:var(--lav-light);color:var(--lav);padding:2px 7px;border-radius:99px;font-weight:700;margin-left:6px;">Semanal</span>`:isNone?`<span style="font-size:10px;background:var(--border);color:var(--text-muted);padding:2px 7px;border-radius:99px;font-weight:700;margin-left:6px;">Sin recurrencia</span>`:'';
    return `<div class="checklist-card"><div class="cl-header" onclick="toggleCL('${cl.id}')"><div class="cl-dot" style="background:${dot};"></div><div class="cl-info"><div class="cl-name">${cl.name}${tag}</div><div class="cl-meta">${done}/${items.length} completados</div></div><div>${ring(done,items.length)}</div></div><div class="cl-items ${openIds.has(cl.id)?'open':''}" id="cli-${cl.id}">${items.map(it=>{const checked=!!prog[it.id];return`<div class="check-item" onclick="event.stopPropagation();toggleItem('${cl.id}','${it.id}','${cl.frecuencia}')"><div class="check-box ${checked?'checked':''}"><svg width="11" height="11" viewBox="0 0 11 11" fill="none"><path d="M1.5 5.5L4 8L9.5 2.5" stroke="white" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></div><span class="check-label ${checked?'done':''}">${it.text}</span></div>`;}).join('')}</div></div>`;
  }).join('');
}

function toggleCL(id){document.getElementById('cli-'+id)?.classList.toggle('open');}
function toggleItem(clId,itemId,frecuencia){
  const isW=frecuencia==='weekly';
  const isNone=frecuencia==='none';
  const key=isNone?'none':isW?`week_${weekKey()}`:todayKey();
  const prog=isNone?(state.noneProgress?.[clId]||{}):isW?(state.weekProgress?.[clId]||{}):(state.progress?.[clId]||{});
  DB.update(`refugio2/progress/${key}/${clId}`,{[itemId]:!prog[itemId]});
}

function renderChecklistsList(){
  const container=document.getElementById('checklists-list'); if(!container) return;
  const all=Object.values(state.checklists);
  if(!all.length){container.innerHTML=`<div class="empty-state"><div class="empty-icon">📋</div><p>Sin listas.<br>Pulsa + para crear una.</p></div>`;return;}
  const fl=f=>f==='daily'?'Diaria':f==='weekly'?'Semanal':f==='none'?'Sin recurrencia':`Cada ${f} días`;
  container.innerHTML=all.map(cl=>{const items=cl.items?Object.values(cl.items):[];const dot=COLORS.find(c=>c.id===cl.color)?.dot||'#9B8EC4';return`<div class="card" onclick="openCLSheet(${JSON.stringify(cl).replace(/"/g,'&quot;')})" style="padding:14px 16px;display:flex;align-items:center;gap:12px;cursor:pointer;"><div class="cl-dot" style="background:${dot};"></div><div style="flex:1;"><div style="font-size:15px;font-weight:600;">${cl.name}</div><div style="font-size:12px;color:var(--text-muted);margin-top:2px;">${fl(cl.frecuencia)} · ${items.length} items</div></div><span style="color:var(--text-muted);font-size:16px;">›</span></div>`;}).join('');
}

function openCLSheet(cl){
  const isNew=!cl;
  document.getElementById('cl-id').value=cl?.id||'';
  document.getElementById('cl-name').value=cl?.name||'';
  document.getElementById('cl-freq').value=cl?.frecuencia||'daily';
  document.getElementById('cl-sheet-title').textContent=isNew?'Nueva lista':'Editar lista';
  document.getElementById('cl-delete-btn').style.display=isNew?'none':'block';
  clColor=cl?.color||COLORS[0].id;
  renderColorPicker('cl-color-picker',clColor);
  clItems=cl?.items?Object.values(cl.items).map(i=>({...i})):[];
  renderCLItems();
  document.getElementById('cl-sheet').classList.add('open');
}
function closeCLSheet(){document.getElementById('cl-sheet').classList.remove('open');}
function renderCLItems(){document.getElementById('cl-items-container').innerHTML=clItems.map((item,i)=>`<div class="item-row"><input class="input-field" value="${item.text||''}" placeholder="Nombre del item" oninput="clItems[${i}].text=this.value"><button class="remove-btn" onclick="clItems.splice(${i},1);renderCLItems()">×</button></div>`).join('');}
function addCLItem(){clItems.push({id:Date.now().toString(),text:''});renderCLItems();const inputs=document.querySelectorAll('#cl-items-container .input-field');inputs[inputs.length-1]?.focus();}
function saveCL(){
  const name=document.getElementById('cl-name').value.trim();
  if(!name){showToast('Ponle un nombre');return;}
  const items=clItems.filter(i=>i.text.trim());
  if(!items.length){showToast('Añade al menos un item');return;}
  const id=document.getElementById('cl-id').value||Date.now().toString();
  DB.set(`refugio2/checklists/${id}`,{id,name,color:clColor,frecuencia:document.getElementById('cl-freq').value,createdAt:Date.now(),items:Object.fromEntries(items.map(i=>[i.id,{id:i.id,text:i.text.trim()}]))}).then(()=>{closeCLSheet();showToast('Lista guardada ✓');});
}
function deleteCL(){const id=document.getElementById('cl-id').value;if(!id||!confirm('¿Eliminar?'))return;DB.remove(`refugio2/checklists/${id}`).then(()=>{closeCLSheet();showToast('Eliminada');});}

// ── NOTAS ──
function renderNotesHome(){
  const c=document.getElementById('notes-home'); if(!c) return;
  const notes=Object.values(state.notes).sort((a,b)=>b.createdAt-a.createdAt).slice(0,3);
  if(!notes.length){c.innerHTML='';return;}
  c.innerHTML=`<div style="display:flex;align-items:center;justify-content:space-between;margin:18px 0 8px;"><div class="section-label" style="margin:0;">Notas recientes</div><button onclick="navigateTo('notas')" style="font-size:12px;color:var(--lav);background:none;border:none;cursor:pointer;font-weight:700;">Ver todas →</button></div>${notes.map(n=>{const bg=COLORS.find(c=>c.id===n.color)?.hex||COLORS[1].hex;const p=n.text.length>80?n.text.slice(0,80)+'...':n.text;return`<div onclick="openNoteSheet(${JSON.stringify(n).replace(/"/g,'&quot;')})" style="background:${bg};border-radius:12px;padding:12px 14px;margin-bottom:8px;cursor:pointer;font-size:13px;color:rgba(26,26,26,0.85);line-height:1.5;">${p}</div>`;}).join('')}`;
}
function renderNotes(){
  const area=document.querySelector('#screen-notas .scroll-area'); if(!area) return;
  const notes=Object.values(state.notes).sort((a,b)=>b.createdAt-a.createdAt);
  if(!notes.length){area.innerHTML=`<div class="empty-state"><div class="empty-icon">📝</div><p>Sin notas.<br>Pulsa + para añadir.</p></div>`;return;}
  area.innerHTML=`<div class="notes-grid">${notes.map(n=>{const bg=COLORS.find(c=>c.id===n.color)?.hex||COLORS[1].hex;const date=new Date(n.createdAt).toLocaleDateString('es-ES',{day:'numeric',month:'short'});const p=n.text.length>100?n.text.slice(0,100)+'...':n.text;return`<div class="postit" style="background:${bg};" onclick="openNoteSheet(${JSON.stringify(n).replace(/"/g,'&quot;')})"><div class="postit-text">${p}</div><div class="postit-date">${date}</div></div>`;}).join('')}</div>`;
}
function openNoteSheet(note){
  const isNew=!note;
  document.getElementById('note-id').value=note?.id||'';
  document.getElementById('note-text').value=note?.text||'';
  document.getElementById('note-sheet-title').textContent=isNew?'Nueva nota':'Editar nota';
  document.getElementById('note-delete-btn').style.display=isNew?'none':'block';
  noteColor=note?.color||COLORS[1].id;
  renderColorPicker('note-color-picker',noteColor);
  document.getElementById('note-sheet').classList.add('open');
}
function closeNoteSheet(){document.getElementById('note-sheet').classList.remove('open');}
function saveNote(){
  const text=document.getElementById('note-text').value.trim();
  if(!text){showToast('Escribe algo');return;}
  const id=document.getElementById('note-id').value||Date.now().toString();
  DB.set(`refugio2/notes/${id}`,{id,text,color:noteColor,createdAt:state.notes[id]?.createdAt||Date.now()}).then(()=>{closeNoteSheet();showToast('Nota guardada ✓');});
}
function deleteNote(){const id=document.getElementById('note-id').value;if(!id||!confirm('¿Eliminar?'))return;DB.remove(`refugio2/notes/${id}`).then(()=>{closeNoteSheet();showToast('Eliminada');});}

// ── GASTOS ──
function getCats(){return Object.values(state.categorias).length?Object.values(state.categorias):[{id:'otros',emoji:'💰',name:'Otros'}];}
function renderGastosHome(){
  const c=document.getElementById('gastos-home'); if(!c) return;
  const gastos=Object.values(state.gastos);
  if(!gastos.length&&!state.budget){c.innerHTML='';return;}
  const total=gastos.reduce((s,g)=>s+g.amount,0);
  const restante=state.budget?state.budget-total:null;
  c.innerHTML=`<div style="display:flex;align-items:center;justify-content:space-between;margin:18px 0 8px;"><div class="section-label" style="margin:0;">Gastos de hoy</div><button onclick="navigateTo('gastos')" style="font-size:12px;color:var(--lav);background:none;border:none;cursor:pointer;font-weight:700;">Ver todo →</button></div><div class="gastos-stats"><div class="gasto-stat"><div class="gasto-num">${total.toFixed(2)}€</div><div class="gasto-label">Gastado</div></div><div class="gasto-stat"><div class="gasto-num" style="color:${restante<0?'var(--red)':'var(--green)'}">${restante!==null?restante.toFixed(2)+'€':'—'}</div><div class="gasto-label">Restante</div></div><div class="gasto-stat"><div class="gasto-num">${state.budget?Math.round((total/state.budget)*100)+'%':'—'}</div><div class="gasto-label">Usado</div></div></div>`;
}
function renderGastos(){
  const area=document.querySelector('#screen-gastos .scroll-area'); if(!area) return;
  const gastos=Object.values(state.gastos).sort((a,b)=>b.ts-a.ts);
  const total=gastos.reduce((s,g)=>s+g.amount,0);
  const restante=state.budget?state.budget-total:null;
  const today=new Date(),wd=(today.getDay()+6)%7;
  const mon=new Date(today);mon.setDate(today.getDate()-wd);
  const weekTotals=Array(7).fill(0);
  for(let i=0;i<7;i++){const d=new Date(mon);d.setDate(mon.getDate()+i);const k=d.toISOString().slice(0,10);weekTotals[i]=Object.values(state.gastosWeek?.[k]||{}).reduce((s,g)=>s+g.amount,0);}
  const maxW=Math.max(...weekTotals,1);
  const days=['L','M','X','J','V','S','D'];
  area.innerHTML=`<div class="gastos-stats"><div class="gasto-stat"><div class="gasto-num">${total.toFixed(2)}€</div><div class="gasto-label">Hoy</div></div><div class="gasto-stat"><div class="gasto-num" style="color:${restante<0?'var(--red)':'var(--green)'}">${restante!==null?restante.toFixed(2)+'€':'—'}</div><div class="gasto-label">Restante</div></div><div class="gasto-stat" onclick="openBudgetSheet()" style="cursor:pointer;"><div class="gasto-num">${state.budget?state.budget+'€':'Fijar'}</div><div class="gasto-label">Presupuesto</div></div></div><div class="section-label">Esta semana</div><div class="card" style="padding:14px 16px;"><div class="week-bars">${days.map((d,i)=>`<div class="week-bar-wrap"><div class="week-amt-lbl">${weekTotals[i]>0?weekTotals[i].toFixed(0)+'€':''}</div><div class="week-bar ${i>wd?'future':''}" style="height:${Math.round((weekTotals[i]/maxW)*50)}px;"></div><div class="week-day-lbl" style="color:${i===wd?'var(--lav)':'var(--text-muted)'}">${d}</div></div>`).join('')}</div></div><div class="section-label">Gastos de hoy</div>${gastos.length?`<div class="card">${gastos.map(g=>{const cat=getCats().find(c=>c.id===g.catId)||{emoji:'💰',name:'Otros'};return`<div class="gasto-row" onclick="openGastoSheet(${JSON.stringify(g).replace(/"/g,'&quot;')})"><span style="font-size:20px;width:28px;text-align:center;">${cat.emoji}</span><div style="flex:1;"><div style="font-size:14px;font-weight:600;">${cat.name}</div>${g.desc?`<div style="font-size:12px;color:var(--text-muted);">${g.desc}</div>`:''}</div><div style="font-size:15px;font-weight:700;">${g.amount.toFixed(2)}€</div></div>`;}).join('')}</div>`:`<div class="empty-state" style="padding:24px;"><p>Sin gastos hoy.</p></div>`}`;
}
function openGastoSheet(g){
  const isNew=!g;
  document.getElementById('gasto-id').value=g?.id||'';
  document.getElementById('gasto-amount').value=g?.amount||'';
  document.getElementById('gasto-desc').value=g?.desc||'';
  document.getElementById('gasto-sheet-title').textContent=isNew?'Nuevo gasto':'Editar gasto';
  document.getElementById('gasto-delete-btn').style.display=isNew?'none':'block';
  document.getElementById('gasto-cat').innerHTML=getCats().map(c=>`<option value="${c.id}" ${g?.catId===c.id?'selected':''}>${c.emoji} ${c.name}</option>`).join('');
  document.getElementById('gasto-sheet').classList.add('open');
}
function closeGastoSheet(){document.getElementById('gasto-sheet').classList.remove('open');}
function saveGasto(){
  const amount=parseFloat(document.getElementById('gasto-amount').value);
  if(!amount||isNaN(amount)){showToast('Introduce un importe');return;}
  const id=document.getElementById('gasto-id').value||Date.now().toString();
  DB.set(`refugio2/gastos/${todayKey()}/${id}`,{id,catId:document.getElementById('gasto-cat').value,amount,desc:document.getElementById('gasto-desc').value.trim(),ts:Date.now()}).then(()=>{closeGastoSheet();showToast('Gasto guardado ✓');});
}
function deleteGasto(){const id=document.getElementById('gasto-id').value;if(!id||!confirm('¿Eliminar?'))return;DB.remove(`refugio2/gastos/${todayKey()}/${id}`).then(()=>{closeGastoSheet();showToast('Eliminado');});}
function openCatSheet(){renderCatList();document.getElementById('cat-sheet').classList.add('open');}
function closeCatSheet(){document.getElementById('cat-sheet').classList.remove('open');}
function renderCatList(){document.getElementById('cat-list').innerHTML=getCats().map(c=>`<div style="display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--border);"><span style="font-size:20px;">${c.emoji}</span><span style="flex:1;font-size:14px;font-weight:500;">${c.name}</span>${c.id!=='otros'?`<button onclick="deleteCat('${c.id}')" style="background:none;border:none;color:var(--text-muted);font-size:18px;cursor:pointer;">×</button>`:''}</div>`).join('');}
function addCat(){const name=document.getElementById('cat-new-name').value.trim(),emoji=document.getElementById('cat-new-emoji').value.trim()||'💰';if(!name){showToast('Escribe un nombre');return;}const id=Date.now().toString();DB.set(`refugio2/categorias/${id}`,{id,name,emoji}).then(()=>{document.getElementById('cat-new-name').value='';document.getElementById('cat-new-emoji').value='';renderCatList();});}
function deleteCat(id){if(!confirm('¿Eliminar?'))return;DB.remove(`refugio2/categorias/${id}`).then(()=>renderCatList());}
function openBudgetSheet(){document.getElementById('budget-amount').value=state.budget||'';document.getElementById('budget-sheet').classList.add('open');}
function closeBudgetSheet(){document.getElementById('budget-sheet').classList.remove('open');}
function saveBudget(){const v=parseFloat(document.getElementById('budget-amount').value);if(!v||isNaN(v)){showToast('Introduce un importe');return;}state.budget=v;localStorage.setItem('budget',v);closeBudgetSheet();showToast('Presupuesto guardado ✓');renderGastos();renderGastosHome();}

// ── HOY DASHBOARD ──
// ── POR HACER ──
function renderPorHacerHome(){
  const c=document.getElementById('porhacer-home'); if(!c) return;
  const items=Object.values(state.porhacer).sort((a,b)=>a.ts-b.ts);
  if(!items.length){c.innerHTML='';return;}
  c.innerHTML=`
    <div style="display:flex;align-items:center;justify-content:space-between;margin:18px 0 8px;">
      <div class="section-label" style="margin:0;">Por hacer</div>
      <button onclick="openPorHacerSheet()" style="font-size:12px;color:var(--lav);background:none;border:none;cursor:pointer;font-weight:700;">+ Añadir</button>
    </div>
    <div class="card">${items.map(item=>`
      <div class="check-item" onclick="completarPorHacerHome('${item.id}')">
        <div class="check-box" id="phbox-${item.id}">
          <svg width="11" height="11" viewBox="0 0 11 11" fill="none">
            <path d="M1.5 5.5L4 8L9.5 2.5" stroke="white" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        </div>
        <span class="check-label" id="phlabel-${item.id}">${item.text}</span>
      </div>`).join('')}
    </div>`;
}

function completarPorHacerHome(id){
  const box=document.getElementById('phbox-'+id);
  const label=document.getElementById('phlabel-'+id);
  if(box) box.classList.add('checked');
  if(label) label.classList.add('done');
  setTimeout(()=>DB.remove(`refugio2/porhacer/${id}`), 400);
}

function renderPorHacer(){
  const area=document.getElementById('porhacer-area'); if(!area) return;
  const items=Object.values(state.porhacer).sort((a,b)=>a.ts-b.ts);
  if(!items.length){
    area.innerHTML=`<div class="empty-state"><div class="empty-icon">✍️</div><p>Sin pendientes.<br>Pulsa + para añadir.</p></div>`;
    return;
  }
  area.innerHTML=`<div class="card">${items.map(item=>`
    <div class="check-item" onclick="completarPorHacer('${item.id}')">
      <div class="check-box">
        <svg width="11" height="11" viewBox="0 0 11 11" fill="none">
          <path d="M1.5 5.5L4 8L9.5 2.5" stroke="white" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </div>
      <span class="check-label">${item.text}</span>
    </div>`).join('')}</div>`;
}

function completarPorHacer(id){
  const item=document.querySelector(`[onclick="completarPorHacer('${id}')"]`);
  if(item){
    const box=item.querySelector('.check-box');
    const label=item.querySelector('.check-label');
    box.classList.add('checked');
    label.classList.add('done');
    setTimeout(()=>{
      DB.remove(`refugio2/porhacer/${id}`);
    }, 400);
  }
}

function openPorHacerSheet(){
  document.getElementById('porhacer-text').value='';
  document.getElementById('porhacer-sheet').classList.add('open');
  setTimeout(()=>document.getElementById('porhacer-text').focus(), 300);
}
function closePorHacerSheet(){document.getElementById('porhacer-sheet').classList.remove('open');}
function savePorHacer(){
  const text=document.getElementById('porhacer-text').value.trim();
  if(!text){showToast('Escribe algo');return;}
  const id=Date.now().toString();
  DB.set(`refugio2/porhacer/${id}`,{id,text,ts:Date.now()}).then(()=>{
    closePorHacerSheet();
  });
}

function togglePasoCheck(tareaId, pasoId, currentDone){
  const t = state.tareas[tareaId]; if(!t) return;
  const newDone = !currentDone;
  const newEstado = newDone ? 'terminada' : 'en_espera';

  DB.update(`refugio2/tareas/${tareaId}/pasos/${pasoId}`, {done: newDone, estado: newEstado});

  const pasosActuales = t.pasos ? Object.values(t.pasos) : [];
  const pasosActualizados = pasosActuales.map(p =>
    p.id === pasoId ? {...p, done: newDone, estado: newEstado} : p
  );
  const restantes = pasosActualizados.filter(p => !p.done && p.estado !== 'terminada');

  if(restantes.length === 0 && newDone){
    setTareaStatus(tareaId, 'terminada');
    showToast('¡Todos los pasos completados! 🎉', 3000);
  } else {
    const nextPending = restantes[0];
    const nextEstado = nextPending ? (nextPending.estado || 'en_espera') : 'en_espera';
    setTareaStatus(tareaId, nextEstado);
    if(newDone) showToast(`✓ · Siguiente: ${nextPending?.text||''}`);
    else showToast('Paso desmarcado → En espera');
  }
}

// (toggleTareaHoy y openSelectorHoy eliminados — funcionalidad muerta, ningún botón los llamaba)

let miniCalSelected = todayKey();

function renderMiniCal(){
  const container = document.getElementById('hoy-mini-cal'); if(!container) return;
  const now = new Date();
  const y = now.getFullYear(), m = now.getMonth();
  const today = todayKey();
  const monthName = now.toLocaleDateString('es-ES',{month:'long',year:'numeric'});
  const firstDay = (new Date(y,m,1).getDay()+6)%7;
  const days = new Date(y,m+1,0).getDate();
  const tareasByDate = getTareasByDate();

  let grid = ['L','M','X','J','V','S','D'].map(d=>`<div class="mini-cal-day-label">${d}</div>`).join('');
  for(let i=0;i<firstDay;i++) grid+=`<div class="mini-cal-day empty"></div>`;
  for(let d=1;d<=days;d++){
    const key=`${y}-${String(m+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
    const isToday=key===today;
    const isSel=key===miniCalSelected;
    const hasTareas=(tareasByDate[key]||[]).length>0;
    grid+=`<div class="mini-cal-day ${isToday?'today':''} ${isSel&&!isToday?'selected':''} ${hasTareas?'has-events':''}"
      onclick="selectMiniCalDay('${key}')">${d}</div>`;
  }

  const selTareas = tareasByDate[miniCalSelected]||[];
  const selDate = new Date(miniCalSelected+'T12:00:00').toLocaleDateString('es-ES',{weekday:'long',day:'numeric',month:'long'});
  const priColor={alta:'var(--red)',media:'var(--lav)',baja:'var(--green)'};
  const formacionesProximas = getFormacionesProximas();

  container.innerHTML=`
    <div class="mini-cal">
      <div class="mini-cal-header">
        <div class="mini-cal-title">${monthName.charAt(0).toUpperCase()+monthName.slice(1)}</div>
      </div>
      <div class="mini-cal-grid">${grid}</div>
      <div style="margin-top:12px;border-top:1px solid var(--border);padding-top:10px;">
        <div style="font-size:11px;font-weight:700;color:var(--text-muted);margin-bottom:8px;">${selDate.toUpperCase()}</div>
        ${selTareas.length ? selTareas.map(t=>`
          <div style="display:flex;gap:8px;align-items:flex-start;margin-bottom:8px;cursor:pointer;" onclick="openTareaSheet(state.tareas['${t.id}'])">
            <span style="font-size:12px;flex-shrink:0;">${t.priority==='alta'?'🔴':t.priority==='media'?'🟡':'🟢'}</span>
            <span style="font-size:12px;font-weight:500;color:var(--text);line-height:1.4;">${t.name}</span>
          </div>`).join('')
        : `<div style="font-size:12px;color:var(--text-muted);">Sin tareas este día</div>`}
      </div>
      ${formacionesProximas.length?`<div style="margin-top:12px;border-top:1px solid var(--border);padding-top:10px;">
        <div style="font-size:11px;font-weight:700;color:var(--text-muted);margin-bottom:8px;">🎓 MSM CADUCA PRONTO</div>
        ${formacionesProximas.map(p=>`
          <div style="display:flex;gap:8px;align-items:flex-start;margin-bottom:8px;cursor:pointer;" onclick="openFormacionSheet('${p.id}')">
            <span style="font-size:12px;flex-shrink:0;">🎓</span>
            <span style="font-size:12px;font-weight:500;color:var(--text);line-height:1.4;">${p.name} <span style="color:var(--text-muted);">— ${p.caducidad}</span></span>
          </div>`).join('')}
      </div>`:''}
    </div>`;
}

function selectMiniCalDay(key){
  miniCalSelected = key;
  renderMiniCal();
}

function renderHoy(){
  const area=document.getElementById('hoy-area'); if(!area) return;
  const today=todayKey();
  const allTareas=Object.values(state.tareas);
  const priIcon={alta:'🔴',media:'🟡',baja:'🟢'};
  const checkSvg=`<svg width="11" height="11" viewBox="0 0 11 11" fill="none"><path d="M1.5 5.5L4 8L9.5 2.5" stroke="white" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

  // Tareas HOY — solo las que su estado efectivo es en_curso
  const hoyTareas = allTareas.filter(t => {
    const estado = getEstadoEfectivo(t);
    if(estado === 'terminada') return t.completedAt === today;
    if(estado === 'en_espera') return false;
    return estado === 'en_curso';
  });
  const hoyTerminadas = hoyTareas.filter(t=>getEstadoEfectivo(t)==='terminada');
  const hoyPendientes = getSortedTareas(getTareaColItems('en_curso')); // MISMO orden que el tablero de Tareas
  const pct = hoyTareas.length ? Math.round((hoyTerminadas.length/hoyTareas.length)*100) : 0;

  // Vencidas
  const overdue = allTareas.filter(t=>getEstadoEfectivo(t)!=='terminada'&&t.date&&t.date<today&&getEstadoEfectivo(t)!=='en_espera');

  // En espera: tareas cuyo estado efectivo es en_espera — MISMO orden que el tablero de Tareas (campo order)
  const enEsperaItems = getSortedTareas(getTareaColItems('en_espera')).map(t=>({tipo:'tarea', tarea:t}));

  area.innerHTML=`
    ${hoyPendientes.length?`
    <div class="hoy-section">
      <div class="hoy-section-title">🔄 En curso</div>
      ${hoyPendientes.map((t,i,arr)=>{
        const pasos = t.pasos ? Object.values(t.pasos) : [];
        const nextPaso = pasos.find(p=>!p.done && p.estado!=='terminada');
        const hasPasos = pasos.length > 0;
        const ordBtns = `<div onclick="event.stopPropagation()" style="display:flex;gap:6px;flex-shrink:0;padding-left:8px;margin-left:auto;border-left:1px solid var(--border);">
          <button class="order-circle-btn" onclick="event.stopPropagation();moveTarea('${t.id}','up')" ${i>0?'':'disabled'}>▲</button>
          <button class="order-circle-btn" onclick="event.stopPropagation();moveTarea('${t.id}','down')" ${i<arr.length-1?'':'disabled'}>▼</button>
        </div>`;
        return `<div class="hoy-task" style="flex-direction:column;align-items:stretch;">
          <div style="display:flex;align-items:center;gap:10px;">
            ${!hasPasos?`<div class="check-box" onclick="event.stopPropagation();setTareaStatus('${t.id}','terminada')">${checkSvg}</div>`:'<span style="font-size:16px;flex-shrink:0;">🔄</span>'}
            <span style="flex:1;min-width:0;font-size:14px;font-weight:600;cursor:pointer;" onclick="openTareaSheet(state.tareas['${t.id}'])">${priIcon[t.priority]||''} ${t.name}</span>
            <div style="display:flex;gap:3px;flex-shrink:0;" onclick="event.stopPropagation()">
              <button onclick="setTareaStatus('${t.id}','en_espera')" style="padding:2px 5px;border-radius:5px;border:1px solid var(--border);background:transparent;font-size:11px;cursor:pointer;">⏳</button>
              <button onclick="setTareaStatus('${t.id}','terminada')" style="padding:2px 5px;border-radius:5px;border:1px solid var(--green);background:var(--green-light);font-size:11px;cursor:pointer;">✅</button>
            </div>
            ${ordBtns}
          </div>
          ${hasPasos && nextPaso?`
          <div style="margin-top:8px;padding-left:26px;">
            <div style="font-size:12px;color:var(--lav);font-weight:600;margin-bottom:4px;">🔄 En curso:</div>
            <div style="display:flex;align-items:center;gap:8px;cursor:pointer;padding:4px 0;" onclick="togglePasoCheck('${t.id}','${nextPaso.id}',${!!nextPaso.done})">
              <div class="check-box" style="width:16px;height:16px;border-radius:4px;flex-shrink:0;">${checkSvg}</div>
              <span style="font-size:13px;color:var(--text);">${nextPaso.text}</span>
              ${nextPaso.date?`<span style="font-size:11px;color:var(--text-muted);margin-left:auto;">📅 ${nextPaso.date}</span>`:''}
            </div>
          </div>`:''}
        </div>`;
      }).join('')}
    </div>`:''}

    ${overdue.length?`
    <div class="hoy-section">
      <div class="hoy-section-title">⏰ Vencidas</div>
      ${overdue.map(t=>`
        <div class="hoy-task overdue" onclick="openTareaSheet(state.tareas['${t.id}'])">
          <div class="check-box" onclick="event.stopPropagation();completarTarea('${t.id}')">${checkSvg}</div>
          <span style="flex:1;font-size:14px;font-weight:500;">${priIcon[t.priority]||''} ${t.name}</span>
          <span style="font-size:11px;color:var(--red);">📅 ${t.date}</span>
          <div style="display:flex;gap:3px;flex-shrink:0;" onclick="event.stopPropagation()">
            <button onclick="setTareaStatus('${t.id}','en_espera')" style="padding:2px 5px;border-radius:5px;border:1px solid var(--border);background:transparent;font-size:11px;cursor:pointer;">⏳</button>
            <button onclick="setTareaStatus('${t.id}','en_curso')" style="padding:2px 5px;border-radius:5px;border:1px solid var(--lav);background:var(--lav-light);font-size:11px;cursor:pointer;">🔄</button>
            <button onclick="setTareaStatus('${t.id}','terminada')" style="padding:2px 5px;border-radius:5px;border:1px solid var(--green);background:var(--green-light);font-size:11px;cursor:pointer;">✅</button>
          </div>
        </div>`).join('')}
    </div>`:''}

    ${enEsperaItems.length?`
    <div class="hoy-section">
      <div class="hoy-section-title">⏳ En espera</div>
      ${enEsperaItems.map((item,i)=>renderTareaCard(item.tarea,{idx:i,colLen:enEsperaItems.length,section:'espera'})).join('')}
    </div>`:''}

    ${!hoyPendientes.length&&!overdue.length&&!enEsperaItems.length?`
    <div class="empty-state"><div class="empty-icon">✨</div><p>Todo al día.<br>Sin tareas pendientes.</p></div>`:''}

    <div class="hoy-section" style="margin-top:16px;">
      <div class="hoy-progress">
        <div style="font-size:14px;font-weight:600;">✓ ${hoyTerminadas.length} de ${hoyTareas.length} en curso completadas</div>
        <div class="hoy-prog-bar"><div class="hoy-prog-fill" style="width:${pct}%;"></div></div>
        <div style="font-size:13px;font-weight:700;color:var(--lav);">${pct}%</div>
      </div>
      ${hoyTerminadas.length?`<div style="margin-top:10px;">${hoyTerminadas.map(t=>`
        <div style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--border);opacity:0.6;">
          <div class="check-box checked">${checkSvg}</div>
          <span style="flex:1;font-size:13px;text-decoration:line-through;color:var(--text-muted);">${t.name}</span>
        </div>`).join('')}</div>`:''}
    </div>
  `;

  renderMiniCal();
}

// Función unificada para marcar/desmarcar un paso

function completarTarea(id){
  DB.update(`refugio2/tareas/${id}`,{status:'terminada', completedAt: todayKey()});
  showToast('¡Tarea completada! 🎉');
}

// ── TAREAS ──

// ── Componente compartido: tarjeta de tarea ──────────────
function renderTareaCard(t, opts={}) {
  const today = todayKey();
  const isOverdue = t.date && t.date < today && t.status !== 'terminada';
  let pasos = [];
  try { pasos = t.pasos ? Object.values(t.pasos).sort((a,b)=>(a.order||0)-(b.order||0)) : []; }
  catch(e) { console.error('pasos corruptos en tarea', t.id, e); pasos = []; }
  const pasosDone = pasos.filter(p=>p.done).length;
  const nextPaso = pasos.find(p=>!p.done && p.estado !== 'terminada');
  const priIcon = {alta:'🔴', media:'🟡', baja:'🟢'};
  const checkSvg = `<svg width="11" height="11" viewBox="0 0 11 11" fill="none"><path d="M1.5 5.5L4 8L9.5 2.5" stroke="white" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

  const statusBtns = `<div style="display:flex;gap:3px;flex-shrink:0;" onclick="event.stopPropagation()">
    <button onclick="setTareaStatus('${t.id}','en_espera')" title="En espera"
      style="padding:2px 5px;border-radius:5px;border:1px solid ${t.status==='en_espera'?'var(--lav)':'var(--border)'};background:${t.status==='en_espera'?'var(--lav-light)':'transparent'};font-size:11px;cursor:pointer;">⏳</button>
    <button onclick="setTareaStatus('${t.id}','en_curso')" title="En curso"
      style="padding:2px 5px;border-radius:5px;border:1px solid ${t.status==='en_curso'?'var(--lav)':'var(--border)'};background:${t.status==='en_curso'?'var(--lav-light)':'transparent'};font-size:11px;cursor:pointer;">🔄</button>
    <button onclick="setTareaStatus('${t.id}','terminada')" title="Terminada"
      style="padding:2px 5px;border-radius:5px;border:1px solid ${t.status==='terminada'?'var(--green)':'var(--border)'};background:${t.status==='terminada'?'var(--green-light)':'transparent'};font-size:11px;cursor:pointer;">✅</button>
  </div>`;

  const orderBtns = opts.idx !== undefined ? `<div
    onclick="event.stopPropagation()"
    style="display:flex;gap:6px;flex-shrink:0;padding-left:8px;margin-left:auto;border-left:1px solid var(--border);">
    ${t.status==='terminada' ? `<button class="order-circle-btn" title="Eliminar" style="color:var(--red);border-color:var(--red);" onclick="event.stopPropagation();deleteTareaDirect('${t.id}')">🗑</button>` : ''}
    <button class="order-circle-btn" onclick="event.stopPropagation();moveTarea('${t.id}','up')" ${opts.idx>0?'':'disabled'}>▲</button>
    <button class="order-circle-btn" onclick="event.stopPropagation();moveTarea('${t.id}','down')" ${opts.idx<(opts.colLen||0)-1?'':'disabled'}>▼</button>
  </div>` : '';

  return `<div id="kcard-${t.id}" class="hoy-task${isOverdue?' overdue':''}"
    style="flex-direction:column;align-items:stretch;margin-bottom:8px;${t.status==='terminada'?'opacity:0.6;':''}cursor:pointer;">

    <div style="display:flex;align-items:center;gap:10px;" onclick="openTareaSheet(state.tareas['${t.id}'])">
      <div class="check-box ${t.status==='terminada'?'checked':''}" style="flex-shrink:0;"
        onclick="event.stopPropagation();completarTareaOPaso('${t.id}')">
        ${checkSvg}
      </div>
      <span style="flex:1;min-width:0;font-size:14px;font-weight:600;${t.status==='terminada'?'text-decoration:line-through;color:var(--text-muted)':''}">${priIcon[t.priority]||''} ${t.name}</span>
      ${statusBtns}
      ${orderBtns}
    </div>

    ${(t.date || t.cat) ? `<div style="display:flex;gap:8px;margin-top:4px;padding-left:30px;flex-wrap:wrap;" onclick="openTareaSheet(state.tareas['${t.id}'])">
      ${t.date ? `<span style="font-size:11px;color:${isOverdue?'var(--red)':'var(--text-muted)'};">${isOverdue?'⚠️':'📅'} ${t.date}</span>` : ''}
      ${t.cat && getCatName(t.cat) ? `<span style="font-size:11px;color:var(--text-muted);">${getCatName(t.cat)}</span>` : ''}
      ${pasos.length ? `<span style="font-size:11px;color:var(--text-muted);">📋 ${pasosDone}/${pasos.length}</span>` : ''}
    </div>` : ''}

    ${t.notes && !pasos.length ? `<div style="font-size:12px;color:var(--text-muted);margin-top:4px;padding-left:30px;" onclick="openTareaSheet(state.tareas['${t.id}'])">${t.notes.slice(0,80)}${t.notes.length>80?'...':''}</div>` : ''}

    ${pasos.length ? `<div style="margin-top:8px;padding-left:30px;border-top:1px solid var(--border);padding-top:8px;">
      ${pasos.map(p=>`<div style="display:flex;align-items:center;gap:8px;padding:3px 0;cursor:pointer;"
        onclick="event.stopPropagation();togglePasoCheck('${t.id}','${p.id}',${!!p.done})">
        <div class="check-box ${p.done?'checked':''}" style="width:14px;height:14px;border-radius:3px;flex-shrink:0;">
          <svg width="8" height="8" viewBox="0 0 11 11" fill="none"><path d="M1.5 5.5L4 8L9.5 2.5" stroke="white" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </div>
        <span style="font-size:12px;${p.done?'text-decoration:line-through;color:var(--text-muted)':''};">${p.text}</span>
        ${p.date?`<span style="font-size:10px;color:var(--text-muted);margin-left:auto;">📅 ${p.date}</span>`:''}
      </div>`).join('')}
    </div>` : ''}

    ${nextPaso && t.status==='en_espera' ? `<div style="margin-top:6px;padding-left:30px;">
      <div style="font-size:12px;color:var(--lav);font-weight:600;">→ ${nextPaso.text}</div>
    </div>` : ''}
  </div>`;
}

function renderTareas(){
  const board=document.getElementById('kanban-board'); if(!board) return;

  const cols = [
    { key:'espera', label:'⏳ En espera', items: getTareaColItems('en_espera') },
    { key:'curso', label:'🔄 En curso',  items: getTareaColItems('en_curso') },
    { key:'done', label:'✅ Terminadas', items: getTareaColItems('terminada') },
  ];

  board.innerHTML = `<div class="kanban-board">${cols.map(col=>`
    <div class="kanban-col">
      <div class="kanban-col-title kanban-col-title-${col.key}">
        <span>${col.label}</span>
        <span class="kanban-col-count">${col.items.length}</span>
      </div>
      ${col.items.length
        ? getSortedTareas(col.items).map((t,i,arr)=>{
            try { return renderTareaCard(t,{idx:i,colLen:arr.length}); }
            catch(e) { console.error('Error pintando tarea', t.id, e); return `<div style="font-size:12px;color:var(--red);padding:8px;">⚠️ Error al mostrar "${(t.name||'tarea').slice(0,30)}"</div>`; }
          }).join('')
        : `<div style="font-size:13px;color:var(--text-muted);text-align:center;padding:20px 0;">Sin tareas</div>`}
    </div>`).join('')}
  </div>`;
}

// ── PASOS (editor dentro de la ficha de tarea) ──
function togglePasos(){
  const tipo=document.getElementById('tarea-tipo').value;
  const cont=document.getElementById('pasos-container');
  if(cont) cont.style.display = tipo==='pasos' ? 'block' : 'none';
}

function renderPasosList(){
  const c=document.getElementById('pasos-list'); if(!c) return;
  c.innerHTML=editingPasos.map((p,i)=>`
    <div class="item-row">
      <div style="display:flex;gap:4px;flex-shrink:0;">
        <button type="button" class="order-circle-btn" style="width:22px;height:22px;font-size:9px;" onclick="movePasoEdit(${i},'up')" ${i>0?'':'disabled'}>▲</button>
        <button type="button" class="order-circle-btn" style="width:22px;height:22px;font-size:9px;" onclick="movePasoEdit(${i},'down')" ${i<editingPasos.length-1?'':'disabled'}>▼</button>
      </div>
      <input class="input-field" value="${p.text||''}" placeholder="Ej: Llamar al proveedor" oninput="editingPasos[${i}].text=this.value">
      <input class="input-field" type="date" value="${p.date||''}" style="max-width:130px;flex:none;" oninput="editingPasos[${i}].date=this.value">
      <button class="remove-btn" onclick="editingPasos.splice(${i},1);renderPasosList()">×</button>
    </div>`).join('');
}

function movePasoEdit(idx,dir){
  const swapIdx = dir==='up' ? idx-1 : idx+1;
  if(swapIdx<0||swapIdx>=editingPasos.length) return;
  [editingPasos[idx],editingPasos[swapIdx]] = [editingPasos[swapIdx],editingPasos[idx]];
  renderPasosList();
}

function addPaso(){
  editingPasos.push({id:Date.now().toString()+Math.random().toString(36).slice(2,6),text:'',date:'',estado:'en_espera',done:false});
  renderPasosList();
  const rows=document.querySelectorAll('#pasos-list .item-row');
  rows[rows.length-1]?.querySelector('.input-field')?.focus();
}

function openTareaSheet(t,presetDate){
  const isNew=!t;
  document.getElementById('tarea-id').value=t?.id||'';
  document.getElementById('tarea-name').value=t?.name||'';
  document.getElementById('tarea-priority').value=t?.priority||'media';
  const hasPasosEdit = !!(t?.pasos && Object.keys(t.pasos).length > 0);
  const statusEl = document.getElementById('tarea-status');
  if(statusEl) {
    const estadoEfec = hasPasosEdit ? getEstadoEfectivo(t) : (t?.status||'en_espera');
    statusEl.value = estadoEfec;
    statusEl.disabled = hasPasosEdit;
    statusEl.style.opacity = hasPasosEdit ? '0.6' : '1';
    statusEl.title = hasPasosEdit ? 'Se hereda del paso activo' : '';
  }
  document.getElementById('tarea-date').value=t?.date||(isNew&&presetDate?presetDate:'');
  document.getElementById('tarea-notes').value=t?.notes||'';
  // hoy is auto-managed by status
  document.getElementById('tarea-sheet-title').textContent=isNew?'Nueva tarea':'Editar tarea';
  document.getElementById('tarea-delete-btn').style.display=isNew?'none':'block';
  // Pasos
  const tienePasos = !!(t?.pasos && Object.keys(t.pasos).length);
  document.getElementById('tarea-tipo').value = tienePasos ? 'pasos' : 'simple';
  editingPasos = tienePasos ? Object.values(t.pasos).map(p=>({...p})) : [];
  renderPasosList();
  togglePasos();
  populateTareaCatSelect();
  if(t?.cat) document.getElementById('tarea-cat').value=t.cat;
  document.getElementById('tarea-sheet').classList.add('open');
}
function closeTareaSheet(){document.getElementById('tarea-sheet').classList.remove('open');}
function saveTarea(){
  const name=document.getElementById('tarea-name').value.trim();
  if(!name){showToast('Escribe el nombre');return;}
  const id=document.getElementById('tarea-id').value||Date.now().toString();
  const tipo=document.getElementById('tarea-tipo').value;
  const pasosArr = editingPasos.filter(p=>p.text.trim());
  const hasPasos = tipo==='pasos' && pasosArr.length>0;
  const pasos = hasPasos
    ? Object.fromEntries(pasosArr.map((p,i)=>[p.id,{
        id:p.id, text:p.text.trim(), date:p.date||'',
        done: p.estado==='terminada' || p.done || false,
        estado: p.estado||'en_espera',
        order: i
      }]))
    : null;
  // Para tareas con pasos: estado = estado del primer paso no terminado
  // Status: única fuente de verdad
  let statusVal;
  if(hasPasos){
    const firstPending = pasosArr.find(p=>p.estado!=='terminada'&&!p.done);
    statusVal = firstPending ? (firstPending.estado||'en_espera') : 'terminada';
  } else {
    statusVal = document.getElementById('tarea-status').value || 'en_espera';
  }
  const hoyVal = statusVal === 'en_curso';
  DB.set(`refugio2/tareas/${id}`,{
    id,name,
    priority:document.getElementById('tarea-priority').value,
    status: statusVal,
    date:document.getElementById('tarea-date').value,
    cat:document.getElementById('tarea-cat').value,
    notes:document.getElementById('tarea-notes').value.trim(),
    hoy: hoyVal,
    pasos,
    completedAt:statusVal==='terminada'?(state.tareas[id]?.completedAt||todayKey()):null,
    createdAt:state.tareas[id]?.createdAt||Date.now(),
    order: state.tareas[id]?.order !== undefined ? state.tareas[id].order : minOrderInStatus(statusVal)
  }).then(()=>{closeTareaSheet();showToast('Tarea guardada ✓');});
}
function deleteTarea(){const id=document.getElementById('tarea-id').value;if(!id||!confirm('¿Eliminar?'))return;DB.remove(`refugio2/tareas/${id}`).then(()=>{closeTareaSheet();showToast('Eliminada');});}

// Borra automáticamente las tareas terminadas hace más de 7 días
function limpiarTareasTerminadasViejas(){
  const limite = new Date();
  limite.setDate(limite.getDate()-7);
  const limiteKey = limite.toISOString().slice(0,10);
  Object.values(state.tareas).forEach(t=>{
    if(t.status==='terminada' && t.completedAt && t.completedAt < limiteKey){
      DB.remove(`refugio2/tareas/${t.id}`).catch(e=>console.error('limpieza automática de tareas', e));
    }
  });
}

// Borrado directo desde la tarjeta (botón 🗑 en tareas terminadas), sin pasar por la ficha
function deleteTareaDirect(id){
  const t = state.tareas[id]; if(!t) return;
  if(!confirm(`¿Eliminar "${t.name}"?`)) return;
  delete state.tareas[id];
  renderTareas(); renderHoy();
  DB.remove(`refugio2/tareas/${id}`).then(()=>showToast('Eliminada')).catch(e=>{showToast('No se pudo eliminar'); console.error(e);});
}

// ── AGENDA CALENDARIO ──
function setCalView(v){
  calView=v;
  ['mes','semana','dia'].forEach(x=>document.getElementById('view-'+x)?.classList.toggle('active',x===v));
  renderCalendar();
}

function calNav(dir){
  if(calView==='mes'){calDate.setMonth(calDate.getMonth()+dir);}
  else if(calView==='semana'){calDate.setDate(calDate.getDate()+dir*7);}
  else{calDate.setDate(calDate.getDate()+dir);}
  calDate=new Date(calDate);
  renderCalendar();
}

function renderCalendar(){
  const title=document.getElementById('cal-title');
  const area=document.getElementById('cal-area'); if(!area) return;

  if(calView==='mes') renderCalMes(title,area);
  else if(calView==='semana') renderCalSemana(title,area);
  else renderCalDia(title,area);
}

function eventosDelDia(dateKey){
  return Object.values(state.eventos).filter(e=>e.date===dateKey).sort((a,b)=>(a.time||'').localeCompare(b.time||''));
}

// Formatea una fecha en clave YYYY-MM-DD usando el día LOCAL (evita el desfase de toISOString, que usa UTC)
function localKey(d){
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

function getTareasByDate(){
  const byDate={};
  Object.values(state.tareas).forEach(t=>{
    if(t.status==='terminada') return;
    if(t.date){
      if(!byDate[t.date]) byDate[t.date]=[];
      byDate[t.date].push({id:t.id,name:t.name,priority:t.priority,type:'tarea'});
    }
    if(t.pasos) Object.values(t.pasos).forEach(p=>{
      if(p.done) return;
      if(p.date){
        if(!byDate[p.date]) byDate[p.date]=[];
        byDate[p.date].push({id:t.id,name:t.name+': '+p.text,priority:t.priority,type:'paso'});
      }
    });
  });
  return byDate;
}

function renderCalMes(title,area){
  const y=calDate.getFullYear(),m=calDate.getMonth();
  if(title) title.textContent=new Date(y,m,1).toLocaleDateString('es-ES',{month:'long',year:'numeric'}).replace(/^\w/,c=>c.toUpperCase());
  const firstDay=(new Date(y,m,1).getDay()+6)%7;
  const days=new Date(y,m+1,0).getDate();
  const today=todayKey();
  const tareasByDate=getTareasByDate();
  const priColor={alta:'var(--red)',media:'var(--lav)',baja:'var(--green)'};

  let html=`<div class="cal-grid">${['L','M','X','J','V','S','D'].map(d=>`<div class="cal-day-label">${d}</div>`).join('')}`;
  for(let i=0;i<firstDay;i++) html+=`<div class="cal-day empty"></div>`;
  for(let d=1;d<=days;d++){
    const key=`${y}-${String(m+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
    const isToday=key===today,isSel=key===calSelected;
    const items=tareasByDate[key]||[];
    html+=`<div class="cal-day ${isToday?'today':isSel?'selected':''}" onclick="selectDay('${key}')">
      <div class="cal-day-num">${d}</div>
      ${items.slice(0,2).map(t=>`<div style="font-size:9px;font-weight:600;color:${isToday?'rgba(255,255,255,0.85)':priColor[t.priority]||'var(--lav)'};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%;line-height:1.3;margin-top:1px;">${t.name}</div>`).join('')}
      ${items.length>2?`<div style="font-size:9px;color:${isToday?'rgba(255,255,255,0.6)':'var(--text-muted)'};">+${items.length-2} más</div>`:''}
    </div>`;
  }
  html+='</div>';

  if(calSelected){
    const selItems=tareasByDate[calSelected]||[];
    const selDate=new Date(calSelected+'T12:00:00').toLocaleDateString('es-ES',{weekday:'long',day:'numeric',month:'long'});
    html+=`<div class="section-label" style="display:flex;align-items:center;justify-content:space-between;">
      <span>${selDate.replace(/^\w/,c=>c.toUpperCase())}</span>
      <button onclick="openTareaSheet(null,'${calSelected}')" style="font-size:11px;color:var(--lav);background:var(--lav-light);border:none;padding:4px 10px;border-radius:99px;cursor:pointer;font-weight:700;text-transform:none;letter-spacing:0;">+ Tarea</button>
    </div>`;
    if(selItems.length){
      html+=`<div class="cal-selected-events">${selItems.map(t=>`
        <div class="cal-event-row" onclick="openTareaSheet(state.tareas['${t.id}'])">
          <div class="cal-event-time" style="color:${priColor[t.priority]};">${t.priority==='alta'?'🔴':t.priority==='media'?'🟡':'🟢'}</div>
          <div class="cal-event-info">
            <div class="cal-event-name">${t.name}</div>
            <div class="cal-event-type">${t.type==='paso'?'Paso de tarea':'Tarea'}</div>
          </div>
        </div>`).join('')}</div>`;
    } else {
      html+=`<div style="text-align:center;padding:16px 0;color:var(--text-muted);font-size:13px;">Sin tareas este día</div>`;
    }
  }
  area.innerHTML=html;
}

function renderCalSemana(title,area){
  const wd=(calDate.getDay()+6)%7;
  const mon=new Date(calDate); mon.setDate(calDate.getDate()-wd);
  const days=Array.from({length:7},(_,i)=>{const d=new Date(mon);d.setDate(mon.getDate()+i);return d;});
  if(title) title.textContent=`${mon.toLocaleDateString('es-ES',{day:'numeric',month:'short'})} – ${days[6].toLocaleDateString('es-ES',{day:'numeric',month:'short'})}`;
  const today=todayKey();
  const dayLabels=['L','M','X','J','V','S','D'];
  const tareasByDate=getTareasByDate();
  const priIcon={alta:'🔴',media:'🟡',baja:'🟢'};
  area.innerHTML=`<div class="week-row">${days.map((d,i)=>{
    const key=localKey(d);
    const evs=eventosDelDia(key);
    const tareasDia=tareasByDate[key]||[];
    const isToday=key===today;
    return`<div class="week-day-col">
      <div class="week-day-header ${isToday?'today':''}">${dayLabels[i]}<br><span style="font-size:13px;font-weight:700;">${d.getDate()}</span></div>
      ${evs.map(e=>`<div class="week-event" onclick="openEventoSheet(${JSON.stringify(e).replace(/"/g,'&quot;')})">
        <div class="week-event-time">${e.time||'·'}</div>
        <div class="week-event-name">${e.name}</div>
      </div>`).join('')}
      ${tareasDia.map(t=>`<div class="week-event" onclick="openTareaSheet(state.tareas['${t.id}'])">
        <div class="week-event-time">${priIcon[t.priority]||'🔔'}</div>
        <div class="week-event-name">${t.name}</div>
      </div>`).join('')}
    </div>`;
  }).join('')}</div>`;
}

function renderCalDia(title,area){
  const key=localKey(calDate);
  const fecha=calDate.toLocaleDateString('es-ES',{weekday:'long',day:'numeric',month:'long'});
  if(title) title.textContent=fecha.replace(/^\w/,c=>c.toUpperCase());
  const evs=eventosDelDia(key);
  const tareasDia=getTareasByDate()[key]||[];
  const priIcon={alta:'🔴',media:'🟡',baja:'🟢'};
  const addBar=`<div style="display:flex;justify-content:center;margin-top:12px;">
    <button onclick="openTareaSheet(null,'${key}')" style="font-size:12px;color:var(--lav);background:var(--lav-light);border:none;padding:6px 14px;border-radius:99px;cursor:pointer;font-weight:700;">+ Tarea</button>
  </div>`;
  const evsHtml=evs.map(e=>`<div class="cal-event-row" onclick="openEventoSheet(${JSON.stringify(e).replace(/"/g,'&quot;')})"><div class="cal-event-time">${e.time||'·'}</div><div class="cal-event-info"><div class="cal-event-name">${TIPO_ICONS[e.tipo]||'📅'} ${e.name}</div>${e.notes?`<div class="cal-event-type">${e.notes}</div>`:''}</div></div>`).join('');
  const tareasHtml=tareasDia.map(t=>`<div class="cal-event-row" onclick="openTareaSheet(state.tareas['${t.id}'])"><div class="cal-event-time">${priIcon[t.priority]||'🔔'}</div><div class="cal-event-info"><div class="cal-event-name">${t.name}</div><div class="cal-event-type">${t.type==='paso'?'Paso de tarea':'Tarea'}</div></div></div>`).join('');
  area.innerHTML=((evs.length||tareasDia.length)
    ?`<div class="cal-selected-events">${evsHtml}${tareasHtml}</div>`
    :`<div class="empty-state"><div class="empty-icon">📅</div><p>Sin eventos ni tareas este día.</p></div>`)+addBar;
}

function selectDay(key){calSelected=key;renderCalendar();}

function openEventoSheet(e){
  const isNew=!e;
  document.getElementById('evento-id').value=e?.id||'';
  document.getElementById('evento-name').value=e?.name||'';
  document.getElementById('evento-tipo').value=e?.tipo||'reunion';
  document.getElementById('evento-date').value=e?.date||(calSelected||todayKey());
  document.getElementById('evento-time').value=e?.time||'';
  document.getElementById('evento-notes').value=e?.notes||'';
  document.getElementById('evento-sheet-title').textContent=isNew?'Nuevo evento':'Editar evento';
  document.getElementById('evento-delete-btn').style.display=isNew?'none':'block';
  document.getElementById('evento-sheet').classList.add('open');
}
function closeEventoSheet(){document.getElementById('evento-sheet').classList.remove('open');}
function saveEvento(){
  const name=document.getElementById('evento-name').value.trim();
  if(!name){showToast('Escribe el título');return;}
  const id=document.getElementById('evento-id').value||Date.now().toString();
  DB.set(`refugio2/eventos/${id}`,{id,name,tipo:document.getElementById('evento-tipo').value,date:document.getElementById('evento-date').value,time:document.getElementById('evento-time').value,notes:document.getElementById('evento-notes').value.trim()}).then(()=>{closeEventoSheet();showToast('Evento guardado ✓');renderCalendar();});
}
function deleteEvento(){const id=document.getElementById('evento-id').value;if(!id||!confirm('¿Eliminar?'))return;DB.remove(`refugio2/eventos/${id}`).then(()=>{closeEventoSheet();showToast('Eliminado');renderCalendar();});}

// ── CATEGORÍAS DE TAREAS ──
function getCatName(catId){
  if(!catId) return '';
  const cat = state.tareaCats[catId];
  if(cat) return `${cat.emoji||'📁'} ${cat.name}`;
  // Si no existe en las categorías actuales, no mostrar nada
  return '';
}

function getTareaCats(){
  const custom = Object.values(state.tareaCats);
  return custom.length ? custom : [];
}

function populateTareaCatSelect(){
  const sel = document.getElementById('tarea-cat'); if(!sel) return;
  const current = sel.value;
  sel.innerHTML = `<option value="">Sin categoría</option>` +
    getTareaCats().map(c=>`<option value="${c.id}" ${current===c.id?'selected':''}>${c.emoji||'📁'} ${c.name}</option>`).join('');
}

function renderTareaCatList(){
  const container = document.getElementById('tarea-cat-list'); if(!container) return;
  const cats = getTareaCats();
  if(!cats.length){container.innerHTML=`<div style="font-size:13px;color:var(--text-muted);padding:8px 0;">Sin categorías todavía.</div>`;return;}
  container.innerHTML = cats.map(c=>`
    <div style="display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid var(--border);">
      <span style="font-size:18px;">${c.emoji||'📁'}</span>
      <span style="flex:1;font-size:14px;font-weight:500;">${c.name}</span>
      <button onclick="deleteTareaCat('${c.id}')" style="background:none;border:none;color:var(--text-muted);font-size:18px;cursor:pointer;">×</button>
    </div>`).join('');
}

function toggleCatManager(){
  const el=document.getElementById('cat-manager');
  if(el) el.style.display=el.style.display==='none'?'block':'none';
}

function addTareaCat(){
  const name=document.getElementById('tarea-cat-new').value.trim();
  const emoji=document.getElementById('tarea-cat-emoji').value||'📁';
  if(!name){showToast('Escribe un nombre');return;}
  const id=Date.now().toString();
  DB.set(`refugio2/tareaCats/${id}`,{id,name,emoji}).then(()=>{
    document.getElementById('tarea-cat-new').value='';
    showToast('Categoría añadida ✓');
  });
}

function deleteTareaCat(id){
  if(!confirm('¿Eliminar esta categoría?'))return;
  DB.remove(`refugio2/tareaCats/${id}`);
}

// ── WET LEASE IN / OUT ──
// Ordena por el campo `order` (lo que tú decides con las flechas) — igual que en Tareas, nunca por la fecha de caducidad
function getWLSortedOps(){
  return Object.values(state.wlIn).sort((a,b)=>{
    const ao = a.order!==undefined ? a.order : (a.createdAt||0);
    const bo = b.order!==undefined ? b.order : (b.createdAt||0);
    return ao-bo;
  });
}

// Devuelve un valor de `order` que coloca un operador nuevo ARRIBA del todo de la lista
function minOrderWL(){
  const ops = getWLSortedOps();
  if(!ops.length) return 0;
  const primero = ops[0];
  const primerOrder = primero.order!==undefined ? primero.order : (primero.createdAt||0);
  return primerOrder - 10;
}

function moveWLOperador(id, dir){
  const list = getWLSortedOps();
  // Normaliza SIEMPRE a valores únicos y crecientes, igual que en Tareas
  list.forEach((item,i)=>{
    const clean=i*10;
    if(item.order!==clean){
      item.order=clean;
      DB.update(`refugio2/wlIn/${item.id}`, {order:clean}).catch(e=>console.error('normalizando orden wl', e));
    }
  });
  const idx=list.findIndex(x=>x.id===id);
  if(idx===-1) return;
  const swapIdx = dir==='up' ? idx-1 : idx+1;
  if(swapIdx<0||swapIdx>=list.length) return;
  const other=list[swapIdx];
  const aOrder=list[idx].order, bOrder=other.order;
  list[idx].order=bOrder; other.order=aOrder;
  renderWL();
  DB.update(`refugio2/wlIn/${id}`, {order:bOrder}).catch(e=>{showToast('No se pudo guardar el orden'); console.error(e);});
  DB.update(`refugio2/wlIn/${other.id}`, {order:aOrder}).catch(e=>{showToast('No se pudo guardar el orden'); console.error(e);});
}

function toggleWLDepAprobado(opId, depId, checked){
  const op = state.wlIn[opId]; if(!op || !op.departamentos || !op.departamentos[depId]) return;
  op.departamentos[depId].aprobado = checked;
  renderWL();
  DB.update(`refugio2/wlIn/${opId}/departamentos/${depId}`, {aprobado: checked}).catch(e=>{showToast('No se pudo guardar'); console.error(e);});
}
function toggleWLDocTenida(opId, docId, checked){
  const op = state.wlIn[opId]; if(!op || !op.docs || !op.docs[docId]) return;
  op.docs[docId].tenida = checked;
  renderWL();
  DB.update(`refugio2/wlIn/${opId}/docs/${docId}`, {tenida: checked}).catch(e=>{showToast('No se pudo guardar'); console.error(e);});
}

function toggleWLFechaVisible(){
  const inicial = document.getElementById('wl-in-inicial').checked;
  document.getElementById('wl-in-fecha-group').style.display = inicial ? 'none' : 'block';
  if(inicial) document.getElementById('wl-in-fecha').value = '';
}

function onWLAprobadoToggle(){
  const chk = document.getElementById('wl-in-aprobado');
  if(!chk.checked){
    // Vuelve a "en proceso": empieza un ciclo nuevo, reinicia los checks de departamentos y documentos
    const hayAlgoMarcado = editingWLDeps.some(d=>d.aprobado) || editingWLDocs.some(d=>d.tenida);
    if(hayAlgoMarcado && !confirm('¿Reiniciar las casillas de departamentos y documentos para el nuevo ciclo?')){
      return;
    }
    editingWLDeps.forEach(d=>d.aprobado=false);
    editingWLDocs.forEach(d=>d.tenida=false);
    renderWLDeps('in');
    renderWLDocs('in');
  }
}

function setWLTab(tab){
  wlTab=tab;
  document.getElementById('wl-tab-in').classList.toggle('active',tab==='in');
  document.getElementById('wl-tab-out').classList.toggle('active',tab==='out');
  const tplBtn=document.getElementById('wl-template-btn'); if(tplBtn) tplBtn.style.display = tab==='in' ? 'block' : 'none';
  renderWL();
}

// Calcula el color de la tarjeta de un operador Wet Lease In según su fecha de caducidad
function wlEstadoColor(fechaCaducidad){
  if(!fechaCaducidad) return {color:'var(--text-muted)', bg:'var(--surface)', border:'var(--border)', label:''};
  const hoy=new Date(todayKey());
  const cad=new Date(fechaCaducidad);
  const diasRestantes=Math.round((cad-hoy)/86400000);
  if(diasRestantes<=30) return {color:'var(--red)', bg:'#FFF5F5', border:'var(--red)', label: diasRestantes<0?'Caducado':`${diasRestantes}d`};
  if(diasRestantes<=90) return {color:'#B8860B', bg:'#FFFBEB', border:'var(--yellow)', label:`${diasRestantes}d`};
  return {color:'var(--green)', bg:'var(--green-light)', border:'var(--green)', label:`${diasRestantes}d`};
}

function renderWL(){
  const area=document.getElementById('wl-area'); if(!area) return;
  const tplBtn=document.getElementById('wl-template-btn'); if(tplBtn) tplBtn.style.display = wlTab==='in' ? 'block' : 'none';
  if(wlTab==='in'){
    const ops=getWLSortedOps();
    if(!ops.length){area.innerHTML=`<div class="empty-state"><div class="empty-icon">✈️</div><p>Sin operadores todavía.<br>Pulsa "+ Operador" para añadir el primero.</p></div>`;return;}
    area.innerHTML=ops.map((op,i,arr)=>{
      const est=op.aprobacionInicial ? {color:'var(--lav-dark)', bg:'var(--lav-light)', border:'var(--lav)', label:'🆕 Inicial'} : wlEstadoColor(op.fechaCaducidad);
      const deps=Object.values(op.departamentos||{});
      const depsOk=deps.filter(d=>d.aprobado).length;
      const docs=Object.values(op.docs||{});
      const docsOk=docs.filter(d=>d.tenida).length;
      const chip=(checked)=>`display:flex;align-items:center;gap:5px;font-size:12px;background:${checked?'var(--green-light)':'var(--surface)'};border:1px solid ${checked?'var(--green)':'var(--border)'};padding:3px 9px;border-radius:99px;cursor:pointer;-webkit-tap-highlight-color:transparent;`;
      const ordBtns = `<div onclick="event.stopPropagation()" style="display:flex;gap:6px;flex-shrink:0;padding-left:8px;margin-left:auto;border-left:1px solid ${est.border};">
        <button class="order-circle-btn" onclick="event.stopPropagation();moveWLOperador('${op.id}','up')" ${i>0?'':'disabled'}>▲</button>
        <button class="order-circle-btn" onclick="event.stopPropagation();moveWLOperador('${op.id}','down')" ${i<arr.length-1?'':'disabled'}>▼</button>
      </div>`;
      return `<div onclick="openWLSheet('${op.id}','in')" style="background:${est.bg};border:1.5px solid ${est.border};border-radius:var(--radius);padding:14px 16px;margin-bottom:10px;cursor:pointer;">
        <div style="display:flex;align-items:center;gap:10px;">
          <span style="flex:1;min-width:0;font-size:15px;font-weight:700;">${op.name}</span>
          <span style="font-size:12px;font-weight:700;color:${est.color};white-space:nowrap;">${est.label}</span>
          ${ordBtns}
        </div>
        <div style="font-size:12px;color:var(--text-muted);margin-top:4px;">${op.aprobacionInicial?'Aún sin fecha de caducidad':'Caduca: '+(op.fechaCaducidad||'sin fecha')}${op.aprobado?' · ✅ Aprobado':''}</div>
        ${op.aprobado ? '' : (deps.length||docs.length?`<div onclick="event.stopPropagation()" style="margin-top:10px;">
          ${deps.length?`<div style="font-size:10px;font-weight:800;color:var(--text-muted);letter-spacing:0.03em;margin-bottom:5px;">DEPARTAMENTOS (${depsOk}/${deps.length})</div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:${docs.length?'10px':'0'};">
            ${deps.map(d=>`<label style="${chip(d.aprobado)}"><input type="checkbox" ${d.aprobado?'checked':''} onchange="toggleWLDepAprobado('${op.id}','${d.id}',this.checked)" style="margin:0;">${d.nombre}</label>`).join('')}
          </div>`:''}
          ${docs.length?`<div style="font-size:10px;font-weight:800;color:var(--text-muted);letter-spacing:0.03em;margin-bottom:5px;">DOCUMENTACIÓN AESA (${docsOk}/${docs.length})</div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;">
            ${docs.map(d=>`<label style="${chip(d.tenida)}"><input type="checkbox" ${d.tenida?'checked':''} onchange="toggleWLDocTenida('${op.id}','${d.id}',this.checked)" style="margin:0;">${d.texto}</label>`).join('')}
          </div>`:''}
        </div>`:'')}
      </div>`;
    }).join('');
  } else {
    const ops=Object.values(state.wlOut).sort((a,b)=>(a.name||'').localeCompare(b.name||''));
    if(!ops.length){area.innerHTML=`<div class="empty-state"><div class="empty-icon">✈️</div><p>Sin operadores todavía.<br>Pulsa "+ Operador" para añadir el primero.</p></div>`;return;}
    area.innerHTML=ops.map(op=>{
      const deps=Object.values(op.departamentos||{});
      const depsOk=deps.filter(d=>d.contestado).length;
      const docs=Object.values(op.docs||{});
      const docsOk=docs.filter(d=>d.tenida).length;
      return `<div onclick="openWLSheet('${op.id}','out')" style="background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);padding:14px 16px;margin-bottom:10px;cursor:pointer;">
        <div style="font-size:15px;font-weight:700;">${op.name}</div>
        <div style="font-size:12px;color:var(--text-muted);margin-top:4px;">Departamentos: ${depsOk}/${deps.length} contestados · Documentos: ${docsOk}/${docs.length}</div>
      </div>`;
    }).join('');
  }
}

function openWLSheet(id, tipoArg){
  const tipo = tipoArg || wlTab;
  const store = tipo==='in' ? state.wlIn : state.wlOut;
  const op = id ? store[id] : null;
  const isNew = !op;
  document.getElementById(`wl-${tipo}-id`).value = op?.id || '';
  document.getElementById(`wl-${tipo}-name`).value = op?.name || '';
  if(tipo==='in') document.getElementById('wl-in-fecha').value = op?.fechaCaducidad || '';
  if(tipo==='in'){
    document.getElementById('wl-in-inicial').checked = !!op?.aprobacionInicial;
    document.getElementById('wl-in-aprobado').checked = !!op?.aprobado;
    toggleWLFechaVisible();
  }
  editingWLDeps = op?.departamentos ? Object.values(op.departamentos).map(d=>({...d}))
    : (isNew && tipo==='in') ? Object.values(state.wlInTemplate.departamentos||{}).map((d,i)=>({id:'d'+Date.now()+'_'+i+Math.random().toString(36).slice(2,6), nombre:d.nombre, aprobado:false, nota:''}))
    : [];
  editingWLDocs = op?.docs ? Object.values(op.docs).map(d=>({...d}))
    : (isNew && tipo==='in') ? Object.values(state.wlInTemplate.docs||{}).map((d,i)=>({id:'doc'+Date.now()+'_'+i+Math.random().toString(36).slice(2,6), texto:d.texto, tenida:false}))
    : [];
  renderWLDeps(tipo);
  renderWLDocs(tipo);
  document.getElementById(`wl-${tipo}-sheet-title`).textContent = isNew ? `Nuevo operador (Wet Lease ${tipo==='in'?'In':'Out'})` : `Editar operador`;
  document.getElementById(`wl-${tipo}-delete-btn`).style.display = isNew ? 'none' : 'block';
  document.getElementById(`wl-${tipo}-sheet`).classList.add('open');
}
function closeWLSheet(){
  document.getElementById('wl-in-sheet').classList.remove('open');
  document.getElementById('wl-out-sheet').classList.remove('open');
}

function renderWLDeps(tipo){
  const c=document.getElementById(`wl-${tipo}-deps-list`); if(!c) return;
  if(tipo==='in'){
    c.innerHTML=editingWLDeps.map((d,i)=>`
      <div style="border:1px solid var(--border);border-radius:10px;padding:10px;margin-bottom:8px;">
        <div style="display:flex;align-items:center;gap:8px;">
          <input class="input-field" value="${d.nombre||''}" placeholder="Departamento" oninput="editingWLDeps[${i}].nombre=this.value" style="flex:1;">
          <label style="display:flex;align-items:center;gap:4px;font-size:12px;white-space:nowrap;cursor:pointer;">
            <input type="checkbox" ${d.aprobado?'checked':''} onchange="editingWLDeps[${i}].aprobado=this.checked">Aprobado
          </label>
          <button class="remove-btn" onclick="editingWLDeps.splice(${i},1);renderWLDeps('in')">×</button>
        </div>
        <input class="input-field" value="${d.nota||''}" placeholder="Nota — qué falta por su parte..." oninput="editingWLDeps[${i}].nota=this.value" style="margin-top:6px;font-size:12px;">
      </div>`).join('');
  } else {
    c.innerHTML=editingWLDeps.map((d,i)=>`
      <div style="border:1px solid var(--border);border-radius:10px;padding:10px;margin-bottom:8px;">
        <div style="display:flex;align-items:center;gap:8px;">
          <input class="input-field" value="${d.nombre||''}" placeholder="Departamento" oninput="editingWLDeps[${i}].nombre=this.value" style="flex:1;">
          <label style="display:flex;align-items:center;gap:4px;font-size:12px;white-space:nowrap;cursor:pointer;">
            <input type="checkbox" ${d.contestado?'checked':''} onchange="editingWLDeps[${i}].contestado=this.checked">Contestado
          </label>
          <button class="remove-btn" onclick="editingWLDeps.splice(${i},1);renderWLDeps('out')">×</button>
        </div>
        <input class="input-field" value="${d.quePide||''}" placeholder="Qué parte del cuestionario pide..." oninput="editingWLDeps[${i}].quePide=this.value" style="margin-top:6px;font-size:12px;">
        <input class="input-field" value="${d.nota||''}" placeholder="Nota — qué falta por su parte..." oninput="editingWLDeps[${i}].nota=this.value" style="margin-top:6px;font-size:12px;">
      </div>`).join('');
  }
}
function addWLDep(tipo){
  editingWLDeps.push(tipo==='in'
    ? {id:'d'+Date.now()+Math.random().toString(36).slice(2,6), nombre:'', aprobado:false, nota:''}
    : {id:'d'+Date.now()+Math.random().toString(36).slice(2,6), nombre:'', quePide:'', contestado:false, nota:''});
  renderWLDeps(tipo);
}

function renderWLDocs(tipo){
  const c=document.getElementById(`wl-${tipo}-docs-list`); if(!c) return;
  c.innerHTML=editingWLDocs.map((d,i)=>`
    <div class="item-row">
      <label style="display:flex;align-items:center;gap:8px;flex:1;cursor:pointer;">
        <input type="checkbox" ${d.tenida?'checked':''} onchange="editingWLDocs[${i}].tenida=this.checked">
        <input class="input-field" value="${d.texto||''}" placeholder="Documento..." oninput="editingWLDocs[${i}].texto=this.value" style="flex:1;">
      </label>
      <button class="remove-btn" onclick="editingWLDocs.splice(${i},1);renderWLDocs('${tipo}')">×</button>
    </div>`).join('');
}
function addWLDoc(tipo){
  editingWLDocs.push({id:'doc'+Date.now()+Math.random().toString(36).slice(2,6), texto:'', tenida:false});
  renderWLDocs(tipo);
}

function saveWLOperador(tipo){
  const name=document.getElementById(`wl-${tipo}-name`).value.trim();
  if(!name){showToast('Ponle un nombre al operador');return;}
  const existing = tipo==='in' ? state.wlIn : state.wlOut;
  const id=document.getElementById(`wl-${tipo}-id`).value || ('op'+Date.now());
  const createdAt = existing[id]?.createdAt !== undefined ? existing[id].createdAt : Date.now();
  const order = existing[id]?.order !== undefined ? existing[id].order : (tipo==='in' ? minOrderWL() : Date.now());
  const departamentos={}; editingWLDeps.filter(d=>d.nombre.trim()).forEach(d=>departamentos[d.id]=d);
  const docs={}; editingWLDocs.filter(d=>d.texto.trim()).forEach(d=>docs[d.id]=d);
  const data = tipo==='in'
    ? {id, name, createdAt, order, fechaCaducidad:document.getElementById('wl-in-fecha').value||'', departamentos, docs,
       aprobacionInicial: document.getElementById('wl-in-inicial').checked,
       aprobado: document.getElementById('wl-in-aprobado').checked}
    : {id, name, createdAt, order, departamentos, docs};
  DB.set(`refugio2/wl${tipo==='in'?'In':'Out'}/${id}`, data).then(()=>{closeWLSheet();showToast('Guardado ✓');});
}

function deleteWLOperador(tipo){
  const id=document.getElementById(`wl-${tipo}-id`).value;
  if(!id||!confirm('¿Eliminar este operador?'))return;
  DB.remove(`refugio2/wl${tipo==='in'?'In':'Out'}/${id}`).then(()=>{closeWLSheet();showToast('Eliminado');});
}

// ── PLANTILLA WET LEASE IN (departamentos y documentos por defecto) ──
let editingWLTemplateDeps=[], editingWLTemplateDocs=[];

function openWLTemplateSheet(){
  editingWLTemplateDeps = Object.values(state.wlInTemplate.departamentos||{}).map(d=>({...d}));
  editingWLTemplateDocs = Object.values(state.wlInTemplate.docs||{}).map(d=>({...d}));
  renderWLTemplateDeps();
  renderWLTemplateDocs();
  document.getElementById('wl-template-sheet').classList.add('open');
}
function closeWLTemplateSheet(){
  document.getElementById('wl-template-sheet').classList.remove('open');
}

function renderWLTemplateDeps(){
  const c=document.getElementById('wl-template-deps-list'); if(!c) return;
  c.innerHTML=editingWLTemplateDeps.map((d,i)=>`
    <div class="item-row">
      <input class="input-field" value="${d.nombre||''}" placeholder="Nombre del departamento" oninput="editingWLTemplateDeps[${i}].nombre=this.value">
      <button class="remove-btn" onclick="editingWLTemplateDeps.splice(${i},1);renderWLTemplateDeps()">×</button>
    </div>`).join('');
}
function addWLTemplateDep(){
  editingWLTemplateDeps.push({id:'d'+Date.now()+Math.random().toString(36).slice(2,6), nombre:''});
  renderWLTemplateDeps();
}

function renderWLTemplateDocs(){
  const c=document.getElementById('wl-template-docs-list'); if(!c) return;
  c.innerHTML=editingWLTemplateDocs.map((d,i)=>`
    <div class="item-row">
      <input class="input-field" value="${d.texto||''}" placeholder="Nombre del documento" oninput="editingWLTemplateDocs[${i}].texto=this.value">
      <button class="remove-btn" onclick="editingWLTemplateDocs.splice(${i},1);renderWLTemplateDocs()">×</button>
    </div>`).join('');
}
function addWLTemplateDoc(){
  editingWLTemplateDocs.push({id:'doc'+Date.now()+Math.random().toString(36).slice(2,6), texto:''});
  renderWLTemplateDocs();
}

function saveWLTemplate(){
  const departamentos={}; editingWLTemplateDeps.filter(d=>d.nombre.trim()).forEach(d=>departamentos[d.id]={id:d.id,nombre:d.nombre.trim()});
  const docs={}; editingWLTemplateDocs.filter(d=>d.texto.trim()).forEach(d=>docs[d.id]={id:d.id,texto:d.texto.trim()});
  DB.set('refugio2/wlInTemplate', {departamentos, docs}).then(()=>{closeWLTemplateSheet();showToast('Plantilla guardada ✓');});
}

// ── TRABAJO · NOTAS Y RECORDATORIOS (lista simple, sin fechas) ──
function renderTrabajoNotas(){
  const area=document.getElementById('recordatorios-area'); if(!area) return;
  const checkSvg=`<svg width="11" height="11" viewBox="0 0 11 11" fill="none"><path d="M1.5 5.5L4 8L9.5 2.5" stroke="white" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const items=Object.values(state.trabajoNotas||{}).sort((a,b)=>(a.done===b.done?0:(a.done?1:-1))||(b.createdAt||0)-(a.createdAt||0));

  let html=`<div style="display:flex;gap:8px;margin-bottom:16px;">
    <input class="input-field" id="recordatorios-input" placeholder="Nota o recordatorio..." style="flex:1;" onkeydown="if(event.key==='Enter')addTrabajoNota()">
    <button class="remove-btn" style="color:var(--lav);border-color:var(--lav);font-size:20px;" onclick="addTrabajoNota()">+</button>
  </div>`;

  if(!items.length){
    html+=`<div class="empty-state"><div class="empty-icon">📌</div><p>Nada por aquí todavía.<br>Apunta lo que necesites recordar.</p></div>`;
  } else {
    html+=`<div class="card">${items.map(it=>`
      <div class="check-item">
        <div class="check-box ${it.done?'checked':''}" onclick="toggleTrabajoNota('${it.id}')">${checkSvg}</div>
        <span class="check-label ${it.done?'done':''}" style="flex:1;">${it.text}</span>
        <button class="remove-btn" onclick="deleteTrabajoNota('${it.id}')">×</button>
      </div>`).join('')}</div>`;
  }

  area.innerHTML=html;
}
function addTrabajoNota(){
  const input=document.getElementById('recordatorios-input');
  const text=input.value.trim();
  if(!text) return;
  const id='tn'+Date.now()+Math.random().toString(36).slice(2,6);
  DB.set(`refugio2/trabajoNotas/${id}`,{id,text,done:false,createdAt:Date.now()}).then(()=>{input.value='';input.focus();});
}
function toggleTrabajoNota(id){
  const n=state.trabajoNotas[id]; if(!n) return;
  DB.update(`refugio2/trabajoNotas/${id}`,{done:!n.done});
}
function deleteTrabajoNota(id){
  DB.remove(`refugio2/trabajoNotas/${id}`);
}

// ── FORMACIONES MSM ──
// Lista siempre ordenada por caducidad: de la más cercana a la más lejana
function getFormacionesSorted(){
  return Object.values(state.formaciones).sort((a,b)=>(a.caducidad||'').localeCompare(b.caducidad||''));
}

let formacionFiltro='todos';
function setFormacionFiltro(f){
  formacionFiltro=f;
  document.getElementById('formacion-tab-todos').classList.toggle('active',f==='todos');
  document.getElementById('formacion-tab-programados').classList.toggle('active',f==='programados');
  renderFormaciones();
}

function renderFormaciones(){
  const area=document.getElementById('formaciones-area'); if(!area) return;
  let list=getFormacionesSorted();
  if(formacionFiltro==='programados'){
    list=list.filter(p=>p.fechaProgramada).sort((a,b)=>(a.fechaProgramada||'').localeCompare(b.fechaProgramada||''));
  }
  if(!list.length){
    const msg=formacionFiltro==='programados' ? 'Nadie tiene fecha programada por ahora.' : 'Sin personas todavía.<br>Pulsa "+ Persona" para añadir la primera.';
    area.innerHTML=`<div class="empty-state"><div class="empty-icon">🎓</div><p>${msg}</p></div>`;return;
  }
  area.innerHTML=list.map(p=>{
    const est=wlEstadoColor(p.caducidad);
    const esTCPoFC=formacionEsTCP(p.departamento)||formacionEsFC(p.departamento);
    const programarBtn=esTCPoFC
      ? `<button class="btn-sm" onclick="event.stopPropagation();openFormacionProgramarSheet('${p.id}')">📅 ${p.fechaProgramada?'Editar fecha':'Programar'}</button>`
      : '';
    const programadaLine=p.fechaProgramada
      ? `<div style="font-size:12px;color:var(--lav);font-weight:700;margin-top:4px;">📅 Programado: ${formatFechaEs(p.fechaProgramada)}</div>`
      : '';
    return `<div style="background:${est.bg};border:1.5px solid ${est.border};border-radius:var(--radius);padding:14px 16px;margin-bottom:10px;">
      <div style="display:flex;align-items:center;gap:10px;cursor:pointer;" onclick="openFormacionSheet('${p.id}')">
        <span style="flex:1;min-width:0;font-size:15px;font-weight:700;">${p.name}</span>
        <span style="font-size:12px;font-weight:700;color:${est.color};white-space:nowrap;">${est.label}</span>
      </div>
      <div style="font-size:12px;color:var(--text-muted);margin-top:4px;cursor:pointer;" onclick="openFormacionSheet('${p.id}')">${p.departamento?p.departamento+' · ':''}Caduca: ${p.caducidad||'sin fecha'}</div>
      ${programadaLine}
      <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn-sm-lav" onclick="event.stopPropagation();openFormacionRealizarSheet('${p.id}')">✅ Marcar como realizado</button>
        ${programarBtn}
      </div>
    </div>`;
  }).join('');
}

function openFormacionSheet(id){
  const p=id?state.formaciones[id]:null;
  const isNew=!p;
  document.getElementById('formacion-id').value=p?.id||'';
  document.getElementById('formacion-name').value=p?.name||'';
  document.getElementById('formacion-dept').value=p?.departamento||'';
  document.getElementById('formacion-caducidad').value=p?.caducidad||'';
  document.getElementById('formacion-sheet-title').textContent=isNew?'Nueva persona':'Editar persona';
  document.getElementById('formacion-delete-btn').style.display=isNew?'none':'block';
  document.getElementById('formacion-sheet').classList.add('open');
}
function closeFormacionSheet(){document.getElementById('formacion-sheet').classList.remove('open');}
function saveFormacion(){
  const name=document.getElementById('formacion-name').value.trim();
  if(!name){showToast('Escribe el nombre');return;}
  const id=document.getElementById('formacion-id').value||Date.now().toString();
  const data={
    id, name,
    departamento:document.getElementById('formacion-dept').value.trim(),
    caducidad:document.getElementById('formacion-caducidad').value||'',
    ultimaRealizacion:state.formaciones[id]?.ultimaRealizacion||'',
    fechaProgramada:state.formaciones[id]?.fechaProgramada||'',
    createdAt:state.formaciones[id]?.createdAt||Date.now()
  };
  DB.set(`refugio2/formaciones/${id}`,data).then(()=>{closeFormacionSheet();showToast('Guardado ✓');});
}
function deleteFormacion(){
  const id=document.getElementById('formacion-id').value;
  if(!id||!confirm('¿Eliminar a esta persona?'))return;
  DB.remove(`refugio2/formaciones/${id}`).then(()=>{closeFormacionSheet();showToast('Eliminada');});
}

// Marcar curso como realizado → pide la fecha y recalcula la caducidad (+2 años)
function openFormacionRealizarSheet(id){
  const p=state.formaciones[id];
  document.getElementById('formacion-realizar-id').value=id;
  document.getElementById('formacion-realizar-fecha').value=p?.fechaProgramada||todayKey();
  document.getElementById('formacion-realizar-sheet').classList.add('open');
}
function closeFormacionRealizarSheet(){document.getElementById('formacion-realizar-sheet').classList.remove('open');}

// Ventana válida para TCP/FC: desde 3 meses antes de la caducidad original hasta el fin del mes en que caducaba (mes vencido)
function ventanaValidaFCTCP(caducidadISO){
  const [y,m,d]=caducidadISO.split('-').map(Number);
  const inicio=new Date(y,m-1-3,d);
  const fin=new Date(y,m,0);
  return {inicio:localKey(inicio), fin:localKey(fin)};
}

function confirmFormacionRealizada(){
  const id=document.getElementById('formacion-realizar-id').value;
  const fecha=document.getElementById('formacion-realizar-fecha').value;
  if(!fecha){showToast('Selecciona una fecha');return;}
  const p=state.formaciones[id];
  const esTCPoFC=p && (formacionEsTCP(p.departamento)||formacionEsFC(p.departamento));
  let nuevaCaducidad;
  if(esTCPoFC && p.caducidad){
    const ventana=ventanaValidaFCTCP(p.caducidad);
    if(fecha<ventana.inicio || fecha>ventana.fin){
      const seguir=confirm(`La fecha de realización (${formatFechaEs(fecha)}) está fuera del periodo válido para ${p.name} (${formatFechaEs(ventana.inicio)} – ${formatFechaEs(ventana.fin)}).\n\n¿Quieres guardarlo igualmente?`);
      if(!seguir) return;
    }
    const d=new Date(p.caducidad+'T12:00:00'); d.setFullYear(d.getFullYear()+2);
    nuevaCaducidad=localKey(d);
  } else {
    const d=new Date(fecha+'T12:00:00'); d.setFullYear(d.getFullYear()+2);
    nuevaCaducidad=localKey(d);
  }
  DB.update(`refugio2/formaciones/${id}`,{caducidad:nuevaCaducidad, ultimaRealizacion:fecha, fechaProgramada:''}).then(()=>{
    closeFormacionRealizarSheet();
    showToast('Curso registrado ✓ Nueva caducidad: '+nuevaCaducidad, 3000);
  });
}

// Programar fecha con Crew Control (solo TCP/FC)
function openFormacionProgramarSheet(id){
  const p=state.formaciones[id];
  document.getElementById('formacion-programar-id').value=id;
  document.getElementById('formacion-programar-fecha').value=p?.fechaProgramada||'';
  document.getElementById('formacion-programar-quitar-btn').style.display=p?.fechaProgramada?'block':'none';
  document.getElementById('formacion-programar-sheet').classList.add('open');
}
function closeFormacionProgramarSheet(){document.getElementById('formacion-programar-sheet').classList.remove('open');}
function saveFormacionProgramada(){
  const id=document.getElementById('formacion-programar-id').value;
  const fecha=document.getElementById('formacion-programar-fecha').value;
  if(!fecha){showToast('Selecciona una fecha');return;}
  DB.update(`refugio2/formaciones/${id}`,{fechaProgramada:fecha}).then(()=>{
    closeFormacionProgramarSheet();
    showToast('Fecha programada guardada ✓');
  });
}
function quitarFormacionProgramada(){
  const id=document.getElementById('formacion-programar-id').value;
  DB.update(`refugio2/formaciones/${id}`,{fechaProgramada:''}).then(()=>{
    closeFormacionProgramarSheet();
    showToast('Fecha programada eliminada');
  });
}

// Personas cuyo MSM caduca este mes o el siguiente (para avisar con tiempo)
function getFormacionesProximas(){
  const now=new Date();
  const y=now.getFullYear(), m=now.getMonth();
  const startKey=`${y}-${String(m+1).padStart(2,'0')}-01`;
  const endDate=new Date(y,m+2,0);
  const endKey=localKey(endDate);
  return Object.values(state.formaciones||{})
    .filter(p=>p.caducidad && p.caducidad>=startKey && p.caducidad<=endKey)
    .sort((a,b)=>(a.caducidad||'').localeCompare(b.caducidad||''));
}

// ── FORMACIONES MSM · MAILS DE AVISO ──
function formatFechaEs(iso){
  if(!iso) return '';
  const [y,m,d]=iso.split('-');
  return `${d}/${m}/${y}`;
}

function formacionEsTCP(dep){
  const d=(dep||'').toLowerCase();
  return d.includes('tcp') && !d.includes('flight crew');
}
function formacionEsFC(dep){
  const d=(dep||'').toLowerCase();
  return d.includes('flight crew');
}
function quitarSufijoDept(name){
  return (name||'').replace(/\s*\(TCP\)/i,'').replace(/\s*\(FC\)/i,'').trim();
}

const MESES_ABR=['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];
const MESES_LARGO=['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
function mesKeyOffset(n){
  const now=new Date();
  const d=new Date(now.getFullYear(), now.getMonth()+n, 1);
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`;
}
function mesLabelCorto(key){
  const [y,m]=key.split('-').map(Number);
  return `${MESES_ABR[m-1]} ${y}`;
}
function mesLabelLargo(key){
  const [y,m]=key.split('-').map(Number);
  return `${MESES_LARGO[m-1]} de ${y}`;
}
function listaMesesEs(set){
  const arr=[...set].sort();
  if(!arr.length) return '(ningún mes seleccionado)';
  const labels=arr.map(mesLabelLargo);
  if(labels.length===1) return labels[0];
  return labels.slice(0,-1).join(', ')+' y '+labels[labels.length-1];
}

// Selección de meses independiente para cada mail (por defecto, el mes actual)
let formacionMesesSel={normal:new Set([mesKeyOffset(0)]), tcp:new Set([mesKeyOffset(0)]), fc:new Set([mesKeyOffset(0)])};

// Personas de un grupo (resto/tcp/fc) que caducan en alguno de los meses seleccionados para ese mail, + las ya caducadas (siempre entran)
function getFormacionesPorTipo(tipo){
  const todayK=localKey(new Date());
  const meses=formacionMesesSel[tipo];
  return getFormacionesSorted().filter(p=>{
    if(!p.caducidad) return false;
    const esTCP=formacionEsTCP(p.departamento), esFC=formacionEsFC(p.departamento);
    if(tipo==='tcp' && !esTCP) return false;
    if(tipo==='fc' && !esFC) return false;
    if(tipo==='normal' && (esTCP||esFC)) return false;
    if(p.caducidad<todayK) return true;
    return meses.has(p.caducidad.slice(0,7));
  });
}

function buildFormacionMailHTML(tipo){
  const personas=getFormacionesPorTipo(tipo);
  const mesesTxt=listaMesesEs(formacionMesesSel[tipo]);
  if(tipo==='normal'){
    const items=personas.length
      ? personas.map(p=>`<li>${p.name} – ${formatFechaEs(p.caducidad)}</li>`).join('')
      : `<li>(nadie en este grupo)</li>`;
    return `<p>Buenos días,</p>
<p>Recientemente habréis sido ya informados de modo automático a través de GladToLink (emails con Asunto: Important: Imminent training courses dues) de la fecha debida inminente de realización obligatoria del <b>MSM Training (incluye Test obligatorio a superar)</b>, que se ha de realizar cada 24 meses i.a.w. MSM 6.3.2 en vigor, para el personal detallado a continuación, el cual <u>deberá llevar a cabo a través de Albastar Moodle dicha formación <b>antes de la fecha debida correspondiente a continuación indicada</b></u>.</p>
<ul style="margin:8px 0 8px 20px;padding:0;">${items}</ul>
<p><u>Todos vosotros ya os encontráis matriculados en la plataforma Albastar Moodle hasta el día de vuestra fecha debida inclusive.</u></p>
<p>NOTA.- Si alguna persona no tuviera acceso a Albastar Mooddle, o a este curso, deberá contactar con IT Support.</p>
<p>Saludos/Best Regards</p>`;
  }
  if(tipo==='tcp'){
    const items=personas.length
      ? personas.map(p=>`<li>${quitarSufijoDept(p.name)} – ${formatFechaEs(p.caducidad)}</li>`).join('')
      : `<li>(nadie en este grupo)</li>`;
    return `<p>Buenas tardes,</p>
<p>A continuación, tenéis el listado de CC cuyos cursos MSM caducan durante ${mesesTxt}:</p>
<ul style="margin:8px 0 8px 20px;padding:0;">${items}</ul>
<p>Cuando me aviséis con las fechas en las que se lo vais a programar les matriculo hasta dicha fecha y envío el recordatorio.</p>
<p>NOTA.- Si alguna persona no tuviera acceso a Albastar Mooddle, o a este curso, deberá contactar con IT Support.</p>
<p>Saludos/Best Regards</p>`;
  }
  const items=personas.length
    ? personas.map(p=>`<li>${quitarSufijoDept(p.name)} – ${formatFechaEs(p.caducidad)}</li>`).join('')
    : `<li>(nadie en este grupo)</li>`;
  return `<p>Buenas tardes,</p>
<p>A continuación, tenéis el listado de CC y FC cuyos cursos MSM caducan durante ${mesesTxt}:</p>
<ul style="margin:8px 0 8px 20px;padding:0;">${items}</ul>
<p>Cuando me aviséis con las fechas en las que se lo vais a programar les matriculo hasta dicha fecha y envío el recordatorio.</p>
<p>NOTA.- Si alguna persona no tuviera acceso a Albastar Mooddle, o a este curso, deberá contactar con IT Support.</p>
<p>Saludos/Best Regards</p>`;
}

function renderFormacionMesesChips(tipo){
  const el=document.getElementById(`formacion-meses-${tipo}`); if(!el) return;
  const sel=formacionMesesSel[tipo];
  el.innerHTML=Array.from({length:12},(_,i)=>mesKeyOffset(i)).map(key=>{
    const active=sel.has(key)?' active':'';
    return `<button type="button" class="mes-chip${active}" onclick="toggleFormacionMes('${tipo}','${key}')">${mesLabelCorto(key)}</button>`;
  }).join('');
}

function renderFormacionMailSeccion(tipo){
  renderFormacionMesesChips(tipo);
  const mailEl=document.getElementById(`formacion-mail-${tipo}`);
  if(mailEl) mailEl.innerHTML=buildFormacionMailHTML(tipo);
}

function toggleFormacionMes(tipo,key){
  const set=formacionMesesSel[tipo];
  if(set.has(key)) set.delete(key); else set.add(key);
  renderFormacionMailSeccion(tipo);
}

function openFormacionMailsSheet(){
  renderFormacionMailSeccion('normal');
  renderFormacionMailSeccion('tcp');
  renderFormacionMailSeccion('fc');
  document.getElementById('formacion-mails-sheet').classList.add('open');
}
function closeFormacionMailsSheet(){document.getElementById('formacion-mails-sheet').classList.remove('open');}

function copyFormacionMail(tipo){
  const el=document.getElementById(`formacion-mail-${tipo}`);
  if(!el) return;
  const html=el.innerHTML, text=el.innerText;
  try{
    if(navigator.clipboard && window.ClipboardItem){
      const item=new ClipboardItem({
        'text/html': new Blob([html], {type:'text/html'}),
        'text/plain': new Blob([text], {type:'text/plain'})
      });
      navigator.clipboard.write([item]).then(()=>showToast('Mail copiado ✓ (con formato)')).catch(()=>fallbackCopyFormacionMail(text));
    } else {
      fallbackCopyFormacionMail(text);
    }
  }catch(e){
    fallbackCopyFormacionMail(text);
  }
}
function fallbackCopyFormacionMail(text){
  const ta=document.createElement('textarea');
  ta.value=text; ta.style.position='fixed'; ta.style.opacity='0';
  document.body.appendChild(ta); ta.focus(); ta.select();
  try{ document.execCommand('copy'); showToast('Mail copiado ✓'); }
  catch(e){ showToast('No se pudo copiar, selecciona el texto manualmente'); }
  document.body.removeChild(ta);
}

// ── NO CONFORMIDADES (NC) ──
const NC_SEVERIDADES=[
  {id:'CAT1', label:'CAT 1', badge:'nc-badge-cat1'},
  {id:'CAT2', label:'CAT 2', badge:'nc-badge-cat2'},
  {id:'CAT3', label:'CAT 3', badge:'nc-badge-cat3'},
  {id:'OBS', label:'OBS', badge:'nc-badge-obs'},
  {id:'REC', label:'REC', badge:'nc-badge-rec'}
];
function ncSeveridadInfo(sev){ return NC_SEVERIDADES.find(s=>s.id===sev)||null; }
function ncSeveridadRank(sev){ const i=NC_SEVERIDADES.findIndex(s=>s.id===sev); return i===-1?99:i; }

// Lista temporal para la importación puntual del Excel de NCs — se borra después de usarla
const IMPORT_NC_LISTA = [
  {
    "nombre": "OBS 26A25-02",
    "titulo": "PARTICIPACIÓN DE RESPONSABLE HR",
    "texto": "Se evidencia que el reunión anual del PSP en febrero do 2026, no ha contado con la participación del responsable de HR como en 2025.",
    "severidad": "OBS",
    "fechaLimiteEvidencias": "2027-04-16",
    "fechaLimitePAC": "2026-12-10",
    "responsable": "Alfredo Avilés"
  },
  {
    "nombre": "OBS 26A25-01",
    "titulo": "RESPONSABLE DE PROCEDIMIENTOS DEL PROGRAMA",
    "texto": "En el momento de la auditoria no estaba definida con claridad la responsabilidad del programa en del PPMPS Rev.4. En septiembre/2026 se realizó la Rev.05 que ha definido las líneas de responsabilidad de forma mas clara en todos sus aspectos.\n\n (a) Se evidencia que la política está definida en OMA 6.3 , 2.4.8.2 - 2.4.8.7 y en el PPMPS con mayor desarrollo conforme con los ítems de la norma, sin embargo el procedimiento en ambos es ambiguo y no define con claridad quien es el responsable de tomar las acciones en cada etapa, que acciones concretas se deben tomar y que registros se deben conservar. No se evidencia mucha implicación de RRHH en el programa pese a que el PPMPS define con claridad que son parte de los principales responsables de mantener y promover el programa. En términos generales si bien el proceso esta implantado, documentalmente carece de robustez.",
    "severidad": "OBS",
    "fechaLimiteEvidencias": "2027-04-09",
    "fechaLimitePAC": "2026-12-10",
    "responsable": "Alfredo Avilés"
  },
  {
    "nombre": "NC 26A25-01",
    "titulo": "RESPONSABILIDAD DE LA EVALUACION PSICOLOGICA",
    "texto": "RESPONSABILIDAD DE LA EVALUACION PSICOLOGICA\nNo se evidencia en OMA 6.4 que defina con claridad quien o que departamento gestionar o es el responsable de realizar la evaluaciones psicológicas.\nSe evidencia que la política está definida en el OMA 6.4 y 5.2, sin embargo al igual que en ítem anterior no se ha definido con claridad quien es el responsable de gestionar la política de la prueba psicológica.",
    "severidad": "CAT3",
    "fechaLimiteEvidencias": "2027-04-09",
    "fechaLimitePAC": "2026-12-10",
    "responsable": "Alfredo Avilés"
  },
  {
    "nombre": "NC 26A13-02",
    "titulo": "Programa de formación MEL poco claro",
    "texto": "No se ve en el CAME un programa claro de formación en temas MEL del personal: duración, contenidos, etc, ni trazabilidad a otros documentos dónde esté detallado dicho programa. En el CAME aparece referencia a varios perfiles CAMO en CAME 0.0.3.7 indicando la formación inicial y/o recurrente, pero no el programa a seguir ni trazabilidad a éste.",
    "severidad": "CAT3",
    "fechaLimiteEvidencias": "2027-04-21",
    "fechaLimitePAC": "2026-11-21",
    "responsable": "Sara González"
  },
  {
    "nombre": "NC 26A13-01",
    "titulo": "Perfil instructor MEL simulador no definido",
    "texto": "En MO D 2.4.3.9.2 CUALIFICACIÓN DE INSTRUCTORES Y EXAMINADORES pone que los instructores serán quiénes designe el Responsable CAMO, y el curso tiene una parte práctica en el simulador. Se debería modificar el programa del MO aclarando el perfil del instructor de la parte práctica (simulador) para separarlo de la parte teórica.",
    "severidad": "CAT3",
    "fechaLimiteEvidencias": "2027-04-21",
    "fechaLimitePAC": "2026-11-21",
    "responsable": "Sara González"
  },
  {
    "nombre": "OBS 26A13-01",
    "titulo": "HIL caducado antes de su cierre debido a extensión",
    "texto": "Se evidencia que el HIL asociado al RIE 001-26 se caduca antes de su fecha de cierre, aunque se comprueba que el avión no vuela en el tiempo en el que el HIL está caducado.",
    "severidad": "OBS",
    "fechaLimiteEvidencias": "2027-04-21",
    "fechaLimitePAC": "2027-04-21",
    "responsable": "Sara González"
  },
  {
    "nombre": "OBS 26A13-02",
    "titulo": "Procedimiento cierre HIL no seguido",
    "texto": "Se identifica que en varias ocasiones, no se utiliza en campo \"HIL # close\" cuando se cierra un item HIL en el TLB.\nEjemplos identificados: 26-057, 058 & 059\nSe mantiene la trazabilidad de apertura y cierre de HILs, pero no se rellenan correctamente todos los campos del TLB.",
    "severidad": "OBS",
    "fechaLimiteEvidencias": "2027-04-21",
    "fechaLimitePAC": "2027-04-21",
    "responsable": "Sara González"
  },
  {
    "nombre": "REC 26CO01-01",
    "titulo": "Recomendación de mejora del proceso de biocombustibles",
    "texto": "Se recomienda, en la medida de lo posible, realizar la reclamación de los POC/POS a los proveedores de combustible a lo largo de todo el año o acordar con ellos una recepción progresiva a lo largo del año, con el fin de no concentrar dichas peticiones al inicio de año, con la consecuente sobrecarga en el procesamiento de todos los datos recibidos. \n\nAsí mismo, se recomienda aclarar de manera consensuada entre el departamento financiero y la responsable del proyecto, la implementación del proceso completo desde la facturación del combustible en el avión, hasta el procesamiento de datos de los POC/POS.",
    "severidad": "REC",
    "fechaLimiteEvidencias": "2026-11-30",
    "fechaLimitePAC": "2026-11-30",
    "responsable": "Pilar Garcés"
  },
  {
    "nombre": "OBS 26CO01-01",
    "titulo": "POC/POS no recibidos",
    "texto": "A fecha de emisión de este informe, no se han recibido todos los POC/POS justificativos de los proveedores de combustible para todo el SAF cargado en el año 2025.",
    "severidad": "OBS",
    "fechaLimiteEvidencias": "2026-11-30",
    "fechaLimitePAC": "2026-11-30",
    "responsable": "Pilar Garcés"
  },
  {
    "nombre": "REC 26CO01-02",
    "titulo": "Clarificación de procedimientos",
    "texto": "En línea con lo indicado en la REC 24CO2-01, se recomienda actualizar y especificar el proceso asociado a los diferentes tipos de vuelo referente a la tabla en el punto 2.2 del Procedimiento de monitorización de emisiones anexo al plan de emisiones.",
    "severidad": "REC",
    "fechaLimiteEvidencias": "2026-11-30",
    "fechaLimitePAC": "2026-11-30",
    "responsable": "Pilar Garcés"
  },
  {
    "nombre": "REC 26A16-01",
    "titulo": "Revisión de trazabilidad entre los diferentes manuales de training de DDGG",
    "texto": "Se recomienda revisar la trazabilidad y jerarquías en los manuales, presentaciones y formatos de las formaciones que incluyen Dangerous Goods (PFMMPP, OMD, Powerpoint, examen de curso para FC y CC) ya que:\nSe ha observado que la jerarquía entre el Curso inicial y el Curso Periódico no sigue una lógica.\nSe ha observado que siendo el mismo examen para FC y CC los contenidos del curso y su profundidad no son los mismos.\nSe ha observado que el powerpoint de FC y CC no sigue exactamente el contenido del syllabus indicado en OMD 2.4.1.16 ni PFMMPP.",
    "severidad": "REC",
    "fechaLimiteEvidencias": "2027-04-30",
    "fechaLimitePAC": "2027-04-30",
    "responsable": "Francisco Pascual"
  },
  {
    "nombre": "OBS 26M05-01",
    "titulo": "Cambios regulatorios con impacto en la Checklist",
    "texto": "De cara a la auditoría 27M05 esta checklist debe recibir una revisión conforme a lo indicado en el Commission Implementing Regulation (EU) 2026/100, regulación que entrará en vigor en agosto del 2026, según la estructura nueva de los requisitos ahí indicados y cubriendo estos cambios normativos: M.A.202, M.A.901 - M.A.907, M.A.APP3, CAW.CR ART3 & CAW.CR AR T5, CAMO.A.125 (d)(4)/(e)/(f), CAMO.A.160, CAMO.A.220(a)(3)-(8), CAMO.A.300(a)(8), CAMO.A.310 & CAMO.A.320",
    "severidad": "OBS",
    "fechaLimiteEvidencias": "2027-01-18",
    "fechaLimitePAC": "2027-01-18",
    "responsable": "Eider Freile"
  },
  {
    "nombre": "NC 26EXT11-02",
    "titulo": "Defecto conocido sin evidencia de estar notificado y/o evaluado",
    "texto": "Defecto conocido sin evidencia de estar notificado y/o evaluado. Ver OBS 26EXT11-01.",
    "severidad": "CAT2",
    "fechaLimiteEvidencias": "2027-01-01",
    "fechaLimitePAC": "2026-11-16",
    "responsable": "Borja Cirés"
  },
  {
    "nombre": "OBS 26EXT11-01",
    "titulo": "NLG door con fibra expuesta",
    "texto": "NLG door con fibra expuesta. Daño material expuesto al lado de barquilla RH\n#2",
    "severidad": "OBS",
    "fechaLimiteEvidencias": "2027-01-01",
    "fechaLimitePAC": "2026-11-16",
    "responsable": "Borja Cirés"
  },
  {
    "nombre": "NC 26EXT11-04",
    "titulo": "Fastener o remaches o cierres faltantes o sueltos",
    "texto": "Fastener o remaches o cierres faltantes o sueltos en estructura secundaria\ncon un efecto menor en la seguridad, dentro de los límites/condiciones de\noperación y/o despacho, sin registrar en TLB (o equivalente) siguiendo lo\nindicado por el fabricante. Panel Borde de Ataque de plano LH.",
    "severidad": "CAT3",
    "fechaLimiteEvidencias": "2027-01-01",
    "fechaLimitePAC": "2026-11-16",
    "responsable": "Borja Cirés"
  },
  {
    "nombre": "NC 26EXT11-03",
    "titulo": "Etiquetas en mal estado",
    "texto": "Placas, marcas e indicadores no relacionados con tareas de servicio en\ntierra y requeridas por el fabricante inexistentes o ilegibles. Etiquetas en mal\nestado \"Warning\" release pressure LH y \"Caution\" Puerta de Bodega trasera",
    "severidad": "CAT3",
    "fechaLimiteEvidencias": "2027-01-01",
    "fechaLimitePAC": "2026-11-16",
    "responsable": "Borja Cirés"
  },
  {
    "nombre": "OBS 26A14-01",
    "titulo": "Referencia errónea en OMA 8.1.1.3",
    "texto": "Se evidencia que hay una referencia incorrecta en el OMA 8.1.1.3, donde se indica que el proceso de categorización de rutas se detalla en el capítulo 9 del MOT cuando en realidad se detalla en el capítulo 6.",
    "severidad": "OBS",
    "fechaLimiteEvidencias": "2026-11-28",
    "fechaLimitePAC": "2026-11-28",
    "responsable": "Alfredo Avilés"
  },
  {
    "nombre": "REC 26M01-01",
    "titulo": "Webmanuals como gestor documantal para el AMP",
    "texto": "Se recomienda revisar si Webmanuals es el programa más adecuado para el AMP y como se esta aplicando conforme a lo indicado en CAME 1.2 y las necesidades tanto de la organización frente a lo requerido por AESA.",
    "severidad": "REC",
    "fechaLimiteEvidencias": "2026-11-27",
    "fechaLimitePAC": "2026-11-27",
    "responsable": "Juan Manuel Forteza"
  },
  {
    "nombre": "NC 26A26-01",
    "titulo": "Criterio asignación de códigos y tipos de vuelo a vuelos no comerciales",
    "texto": "Se encuentran varios vuelos con el mismo código o similar para diferentes matrículas en la misma fecha que podrían constituir un problema de safety, algunos creados por parte de OCC y otros por parte de Comercial.\n\nEjemplos de vuelos:\n\n19/07/2025 ECMUB / ECMTV LAV992P\n18/08/2025 ECNGC / ECNLK LAV959P\n13/06/2026 ECNGC / ECMUB LAV 987P\n20/06/2026 ECMUB / ECMTV LA987P\n29/06/2026 ECNAB / ECMUB LAV90P\n04/07/2026 ECNGC / ECMUB LAV 987P\n11/07/2026 ECNLK / ECMUB LAV 987P\n\nTampoco se encuentra un criterio claro para asignar los códigos de vuelos no comerciales posicionales o MCF, ya que en algunos se utiliza un sufijo como P o F para los posicionales y en otros no, y los tipos de vuelo no son consistentes, creando un nuevo tipo de vuelo para el MCF-B realizado en el periodo auditado, al que se le asignó el tipo de vuelo Pruebas Técnicas, en vez de uno de los tipos de vuelo ya creados para estos casos (MCFA o MCFB).",
    "severidad": "CAT3",
    "fechaLimiteEvidencias": "2027-03-08",
    "fechaLimitePAC": "2026-10-31",
    "responsable": "Daniel López"
  },
  {
    "nombre": "OM 26I01-01",
    "titulo": "Mejora continua",
    "texto": "Proyectos que se venían haciendo en 2025 (comité de transformación, traslado de indicadores a Power BI, ...) se han congelado debido a la situación financiera de la compañía (ver Análisis R-O AS-MG-03 y Planificación Estratégica asociada). Se recomienda retomar estos procesos tan pronto como la situación financiera lo permita.",
    "severidad": "REC",
    "fechaLimiteEvidencias": "2027-03-15",
    "fechaLimitePAC": "2027-03-15",
    "responsable": "Silvia Fernández"
  },
  {
    "nombre": "OBS 26I01-01",
    "titulo": "Firma del manual",
    "texto": "Manual SGC R5 no firmado por la nueva RCC debido a que no ha habido cambios desde el nombramiento de la nueva responsable.",
    "severidad": "OBS",
    "fechaLimiteEvidencias": "2027-03-15",
    "fechaLimitePAC": "2027-03-15",
    "responsable": "Silvia Fernández"
  },
  {
    "nombre": "OBS 26I01-02",
    "titulo": "Revisión del P-AS-MG-06 (Part-IS)",
    "texto": "Aprobación Part-IS el pasado mes de septiembre. Conviene realizar una revisión del P-AS-MG-06 para evitar duplicidades.",
    "severidad": "OBS",
    "fechaLimiteEvidencias": "2027-03-15",
    "fechaLimitePAC": "2027-03-15",
    "responsable": "Silvia Fernández"
  },
  {
    "nombre": "PF 26I01-01",
    "titulo": "Sistema sólido / maduro",
    "texto": "La organización dispone de un sistema sólido y maduro de gestión debido a la alta regulación a la que está sometido y a los 4 años formando parte del sistema ISO.",
    "severidad": "REC",
    "fechaLimiteEvidencias": "2027-03-15",
    "fechaLimitePAC": "2027-03-15",
    "responsable": "Silvia Fernández"
  },
  {
    "nombre": "OBS 26INS31-02",
    "titulo": "Documentación abordo no necesaria",
    "texto": "Se evidencia que la versión impresa del MO abordo es la Rev.121 cuando cuando no debería haber abordo ninguna revisión impresa del MO. Este evento ha sido ya tratado conforme a las evidencias adjuntas en Centrik y se abre la observación con fines de monitorización.",
    "severidad": "OBS",
    "fechaLimiteEvidencias": "2027-01-15",
    "fechaLimitePAC": "2027-01-15",
    "responsable": "Jorge Gil"
  },
  {
    "nombre": "OBS 26INS31-01",
    "titulo": "Calibración de las basculas de Facturación no trazables",
    "texto": "Se evidencia que las básculas poseen una pegatina de calibración vigente, sin embargo estas pegatinas no evidencian la trazabilidad con las básculas de forma independiente.",
    "severidad": "OBS",
    "fechaLimiteEvidencias": "2027-01-15",
    "fechaLimitePAC": "2027-01-15",
    "responsable": "Silvia Fernández"
  },
  {
    "nombre": "NC 26EXT11-01",
    "titulo": "Asiento de cabina en mal estado",
    "texto": "Asiento de cabina en mal estado. Asiento izquierdo del observador (4) en\nmal estado",
    "severidad": "CAT3",
    "fechaLimiteEvidencias": "2027-01-01",
    "fechaLimitePAC": "2026-11-16",
    "responsable": "Máximo Llorente"
  },
  {
    "nombre": "NC 26C02-01",
    "titulo": "SUCESO NO CONTROLADOS POR SAFETY",
    "texto": "SUCESO NO CONTROLADOS POR SAFETY. De los dos sucesos de 2026 inspeccionados en la auditoria a BA, el suceso de BA 260505-PMI-ALB no estaba controlado por el departamento de safety de Albastar aunque se evidencia que BrokAir envió el suceso a Safety.SUCESO NO CONTROLADOS POR SAFETY. De los dos sucesos de 2026 inspeccionados en la auditoria a BA, el suceso de BA 260505-PMI-ALB no estaba controlado por el departamento de safety de Albastar aunque se evidencia que BrokAir envió el suceso a Safety.",
    "severidad": "CAT3",
    "fechaLimiteEvidencias": "2027-03-18",
    "fechaLimitePAC": "2026-10-18",
    "responsable": "Salvador Escalante"
  },
  {
    "nombre": "OBS 26INS27-01",
    "titulo": "Llegada tardía del sobre de vuelo",
    "texto": "El sobre de vuelo llegó 5 minutos pasada la STD por problemas con MAD Support. Además, el coordinador se retrasó también por tener que imprimir de nuevo el sobre de vuelo y hacérselo llegar a la tripulación.",
    "severidad": "OBS",
    "fechaLimiteEvidencias": "2027-03-17",
    "fechaLimitePAC": "2027-03-17",
    "responsable": "Bernat ferrer"
  },
  {
    "nombre": "OBS 26M01-01",
    "titulo": "Revisiones AMP acorde a procedimiento CAME 1.2",
    "texto": "Se observa que para las revisiones del AMP 29 y 30 no se siguió el procedimiento del CAME 1.2 asociado a Webmanuals, el suceso fue detectado y se implementaron correcciones asociadas entre la responsable de Airworthiness assurance y el responsabe de Fiabilidad y en la R31 del AMP ya quedó correctamente realizado. Se genera observación para realizar una revisión en la próxima auditoría que estos eventos no se vuelven a dar",
    "severidad": "OBS",
    "fechaLimiteEvidencias": "2026-11-27",
    "fechaLimitePAC": "2026-11-27",
    "responsable": "Juan Manuel Forteza"
  },
  {
    "nombre": "NC 26M01-01",
    "titulo": "Procedimiento no seguido",
    "texto": "Se evidencia que la revisión indirecta R31 del AMP fue firmado por el RGMA el 24/04/2026, cuando parte de la documentación de referencia base se dio el 15OCT2025 y notificado a AESA el 30 de abril 2026, no cumpliendo los 6 meses indicados en CAME 1.2.2.5 de firma del RGMA ni lo referenciado en la guía de presentación dentro de los 6 meses desde la modificación de la documentación base.",
    "severidad": "CAT3",
    "fechaLimiteEvidencias": "2026-11-27",
    "fechaLimitePAC": "2026-06-29",
    "responsable": "Juan Manuel Forteza"
  },
  {
    "nombre": "NC 26C01-02",
    "titulo": "FALTA DE DISPONIBILIDAD DE PERSONAL CERTIFICADOR",
    "texto": "FALTA DE DISPONIBILIDAD DE PERSONAL CERTIFICADOR. Tras hacer una inspección de servicios en la base MAD, se evidencia que el día 24/mayo la aeronave EC-NGC no fue atendido en su transito debido a una indisposición médica del personal certificador programado para ese día y no poder conseguir un reemplazo de entre su personal habilitado. No se evidencia si ha habido alguna acción y/o análisis de riesgo de esta situación. (BroakAir MOE 2.28.3, 2.28.4)",
    "severidad": "CAT3",
    "fechaLimiteEvidencias": "2027-03-18",
    "fechaLimitePAC": "2026-08-24",
    "responsable": "Salvador Escalante"
  },
  {
    "nombre": "NC 26G03-04",
    "titulo": "Sistema documental, publicación y difusión de los manuales",
    "texto": "REF: SGHA Paragraph 15.1\nNo se ha podio evidenciar el proceso de de gestión documental iaw Swissport MSM 4 ya que: durante las entrevistas no se mostró el sistema documental de la organización, acceso, recepción de las revisiones actualizadas y también se pudo evidenciar que un cambio relevante en la periodicidad de la formación GE-101 a PAX-101 no fue debidamente notificada causando que el personal muestreado se encontrara con dicha nueva periodicidad caducada.",
    "severidad": "CAT3",
    "fechaLimiteEvidencias": "2027-05-31",
    "fechaLimitePAC": "2026-09-25",
    "responsable": "Silvia Fernández"
  },
  {
    "nombre": "NC 26G03-02",
    "titulo": "Cambio sistema reporte de incidentes",
    "texto": "REF: SGHA Paragraph 16.1\nDe cara a la gestión SMS de los reportes de incidentes, no hay evidencia de acceso a los mismos anteriores a marzo de 2026. Plataforma actual iCare.",
    "severidad": "CAT2",
    "fechaLimiteEvidencias": "2027-05-31",
    "fechaLimitePAC": "2026-09-25",
    "responsable": "Silvia Fernández"
  },
  {
    "nombre": "NC 26G03-03",
    "titulo": "Auditoría interna con NCs caducadas",
    "texto": "REF: SGHA Paragraph 15.1 & 16.2\nNo se han aportado evidencias de cierre de las NCs de la auditoría interna efectuada en 16-18JUN2025.",
    "severidad": "CAT3",
    "fechaLimiteEvidencias": "2027-05-31",
    "fechaLimitePAC": "2026-09-25",
    "responsable": "Silvia Fernández"
  },
  {
    "nombre": "NC 26G03-01",
    "titulo": "Entrenamiento caducado",
    "texto": "REF: SGHA Paragraph 11.4\nSe ha evidenciado que hay personal con la formación recurrente caducada, como por ejemplo: C.M.G  tenía caducado PAX-101 & GE-101",
    "severidad": "CAT2",
    "fechaLimiteEvidencias": "2027-05-31",
    "fechaLimitePAC": "2026-09-25",
    "responsable": "Silvia Fernández"
  },
  {
    "nombre": "OBS 26INS31-03",
    "titulo": "Observaciones del personal supervisor de la Base",
    "texto": "El personal supervisor que ha de aportar el sobre de vuelo, equivocó el sobre de vuelo a aportar, siendo detectado por la tripulación y subsanado pero comprometiendo el tiempo de salida de vuelo y revisión de la documentación por la tripulación. \n\nEl supervisor asociado al vuelo llegó con 15 minutos de retraso, comprometiendo los tiempos de la tripulación y pudiendo provocar retrasos en la salida del vuelo, tampoco se presentó en la facturación del vuelo.",
    "severidad": "OBS",
    "fechaLimiteEvidencias": "2027-01-15",
    "fechaLimitePAC": "2027-01-15",
    "responsable": "Bernat Ferrer"
  },
  {
    "nombre": "OBS 26A13-03",
    "titulo": "Despacho de vuelo con item de MEL incorrecto",
    "texto": "Se evidencia que para el vuelo LAV1374 ALC-VIT-LDE es necesaria la corrección de los despachos de vuelo varias veces ya que se intenta despachar el vuelo con un item de MEL incorrecto debido a la confusión del nº del item de MEL con el nº del item de HIL. El piloto del vuelo se da cuenta del error y lo reporta correctamente, haciendo que se realice una versión correcta del despacho de vuelo.\n\nSe abre como observación ya que ya se está realizando el seguimiento debido por parte de Seguridad Operacional a través del Reporte Centrik nº 000361.",
    "severidad": "OBS",
    "fechaLimiteEvidencias": "2027-04-21",
    "fechaLimitePAC": "2027-04-21",
    "responsable": "Joe Cavanagh"
  },
  {
    "nombre": "REC 26A13-01",
    "titulo": "Registro incompleto de formación MEL",
    "texto": "En los registros de examen de J. E., no se ha indicado la nota del examen, ni las firmas y nombre del instructor en el cuestionario de examen, por lo que no se puede saber si está aprobado o no y con qué nota.\n---\nSe pasa la NC a recomendación al encontrar finalmente el registro correcto del examen en cuestión, con todos los datos que faltaban. Aún así, se recomienda digitalizar todos los registros de formaciones ya que se pueden dar problemas de trazabilidad al tener versiones distintas en formato papel y en formato digital.",
    "severidad": "REC",
    "fechaLimiteEvidencias": "2027-04-21",
    "fechaLimitePAC": "2027-04-21",
    "responsable": "Joe Cavanagh"
  },
  {
    "nombre": "OBS 26EXT09-01",
    "titulo": "Armrest between 17 E&F has masking tape applied",
    "texto": "Armrest between 17 E&F has masking tape\napplied (photo)",
    "severidad": "OBS",
    "fechaLimiteEvidencias": "2026-10-18",
    "fechaLimitePAC": "2026-10-18",
    "responsable": "Borja Cirés"
  },
  {
    "nombre": "NC 26EXT09-02",
    "titulo": "Underseat baggage restraining bar(s) unserviceable with major impact on safety",
    "texto": "Seat 17c baggage restraining bar\nunserviceable (photo).\nNote: seat directly behind emergency exit row.",
    "severidad": "CAT1",
    "fechaLimiteEvidencias": "2026-10-18",
    "fechaLimitePAC": "2026-10-18",
    "responsable": "Borja Cirés"
  },
  {
    "nombre": "NC 26EXT09-01",
    "titulo": "Known defect not reported/assessed",
    "texto": "Known defect not reported/assessed refer to\nB06 G remark.",
    "severidad": "CAT2",
    "fechaLimiteEvidencias": "2026-10-18",
    "fechaLimitePAC": "2026-10-18",
    "responsable": "Borja Cirés"
  },
  {
    "nombre": "NC 26A26-02",
    "titulo": "Vuelos no comerciales no declarados en OFP",
    "texto": "Durante la auditoría se encuentran vuelos posicionales y MCF que no se declaran en el OFP del vuelo como requiere el punto normativo EASA.ORO.AOC.125. Para los vuelos MCF tampoco se está siguiendo el MOCC 4.27.2. Para los vuelos posicionales no existe un procedimiento para incluir la declaración en el OFP, como pide la normativa.",
    "severidad": "CAT3",
    "fechaLimiteEvidencias": "2027-03-08",
    "fechaLimitePAC": "2026-10-31",
    "responsable": "Joe Cavanagh"
  },
  {
    "nombre": "NC 26INS27-03",
    "titulo": "Encendido de luces anticolisión antes de la retirada total de calzos y conos",
    "texto": "Se evidencia que el piloto enciende las luces anticolisión antes de que el personal de Aviapartner haya terminado de sacar todos los conos y calzos.",
    "severidad": "CAT3",
    "fechaLimiteEvidencias": "2027-03-17",
    "fechaLimitePAC": "2026-10-26",
    "responsable": "Alfredo Avilés"
  },
  {
    "nombre": "NC 26INS27-02",
    "titulo": "Falta de cono en la parte frontal del avión",
    "texto": "Se evidencia que el avión no contaba con cono en la parte frontal.",
    "severidad": "CAT3",
    "fechaLimiteEvidencias": "2027-03-17",
    "fechaLimitePAC": "2026-10-17",
    "responsable": "Eider Freile"
  },
  {
    "nombre": "NC 26INS27-01",
    "titulo": "Anclajes de retención de cable del GPU no instalado",
    "texto": "Se evidencia que todos los GSEs están colocados correctamente, pero el cable del GPU no estaba correctamente instalado ya que no estaba correctamente anclado al fuselaje de la aeronave.",
    "severidad": "CAT3",
    "fechaLimiteEvidencias": "2027-03-17",
    "fechaLimitePAC": "2026-10-17",
    "responsable": "Eider Freile"
  },
  {
    "nombre": "NC 26EXT08-01",
    "titulo": "Panel inferior fila 8 descolocado",
    "texto": "Panel inferior fila 8 descolocado",
    "severidad": "CAT3",
    "fechaLimiteEvidencias": "2026-11-06",
    "fechaLimitePAC": "2026-09-24",
    "responsable": "Máximo Llorente"
  },
  {
    "nombre": "NC 26EXT08-02",
    "titulo": "Fila 17 (salida de emergencia). Pegatina con indicaciones en caso de evacuación en asiento 16C corresponden al lado derecho",
    "texto": "Fila 17 (salida de emergencia). Pegatina con indicaciones en caso de evacuación en asiento 16C corresponden al lado derecho",
    "severidad": "OBS",
    "fechaLimiteEvidencias": "2027-02-18",
    "fechaLimitePAC": "2026-11-06",
    "responsable": "Máximo Llorente"
  }
];
function importarNCLista(){
  if(!confirm('¿Importar las '+IMPORT_NC_LISTA.length+' NC del listado? Se añadirán como NC activas (sin PAC ni evidencias presentadas).')) return;
  const existentes = new Set(Object.values(state.nc||{}).map(n=>n.nombre));
  let importadas=0, saltadas=0;
  const proms=[];
  IMPORT_NC_LISTA.forEach((item,i)=>{
    if(existentes.has(item.nombre)){ saltadas++; return; }
    const id='imp_'+Date.now()+'_'+i;
    const data={
      id, nombre:item.nombre, titulo:item.titulo, texto:item.texto, severidad:item.severidad,
      fechaLimitePAC:item.fechaLimitePAC, fechaLimiteEvidencias:item.fechaLimiteEvidencias, responsable:item.responsable,
      pacPresentado:false, fechaPACPresentada:'', resuelta:false, fechaResolucion:'', createdAt:Date.now()
    };
    proms.push(DB.set(`refugio2/nc/${id}`,data));
    importadas++;
  });
  Promise.all(proms).then(()=>{
    showToast(`Importadas ${importadas} NC ✓ (saltadas ${saltadas} ya existentes)`, 4000);
  });
}

let ncFiltro='activas';
function setNCFiltro(f){
  ncFiltro=f;
  document.getElementById('nc-tab-activas').classList.toggle('active',f==='activas');
  document.getElementById('nc-tab-resueltas').classList.toggle('active',f==='resueltas');
  renderNC();
}

let ncOrden='caducidad';
function setNCOrden(o){
  ncOrden=o;
  ['caducidad','pac','evidencias','categoria'].forEach(k=>{
    document.getElementById('nc-orden-'+k).classList.toggle('active',o===k);
  });
  renderNC();
}

// Fecha que cuenta para la caducidad de cada NC: la del PAC mientras no se haya presentado, luego la de evidencias
function ncFechaActiva(n){
  return n.pacPresentado ? n.fechaLimiteEvidencias : n.fechaLimitePAC;
}

// Color de la tarjeta según los días que quedan hasta la fecha activa
function ncEstadoColor(fecha){
  if(!fecha) return {color:'var(--text-muted)', bg:'var(--surface)', border:'var(--border)', label:'Sin fecha'};
  const hoy=new Date(todayKey());
  const lim=new Date(fecha);
  const dias=Math.round((lim-hoy)/86400000);
  if(dias<0) return {color:'var(--red)', bg:'var(--red-light)', border:'var(--red)', label:`Caducada hace ${Math.abs(dias)}d`};
  if(dias<=7) return {color:'var(--peach)', bg:'var(--peach-light)', border:'var(--peach)', label:`${dias} días`};
  if(dias<=30) return {color:'#B8860B', bg:'var(--yellow-light)', border:'var(--yellow)', label:`${dias} días`};
  return {color:'var(--green)', bg:'var(--green-light)', border:'var(--green)', label:`${dias} días`};
}

function getNCSorted(){
  const list=Object.values(state.nc||{});
  if(ncOrden==='pac') return list.sort((a,b)=>(a.fechaLimitePAC||'').localeCompare(b.fechaLimitePAC||''));
  if(ncOrden==='evidencias') return list.sort((a,b)=>(a.fechaLimiteEvidencias||'').localeCompare(b.fechaLimiteEvidencias||''));
  if(ncOrden==='categoria') return list.sort((a,b)=>ncSeveridadRank(a.severidad)-ncSeveridadRank(b.severidad));
  return list.sort((a,b)=>(ncFechaActiva(a)||'').localeCompare(ncFechaActiva(b)||''));
}

function renderNC(){
  const area=document.getElementById('nc-area'); if(!area) return;
  let list=getNCSorted();
  list = ncFiltro==='resueltas' ? list.filter(n=>n.resuelta) : list.filter(n=>!n.resuelta);
  if(!list.length){
    const msg=ncFiltro==='resueltas' ? 'Todavía no hay NC resueltas.' : 'Sin NC abiertas.<br>Pulsa "+ NC" para añadir la primera.';
    area.innerHTML=`<div class="empty-state"><div class="empty-icon">🚨</div><p>${msg}</p></div>`;return;
  }
  area.innerHTML=`<div class="nc-grid">`+list.map(n=>{
    const est=ncEstadoColor(ncFechaActiva(n));
    const sev=ncSeveridadInfo(n.severidad);
    const badge=sev?`<span class="nc-badge ${sev.badge}">${sev.label}</span>`:'';
    const btnPac = n.pacPresentado
      ? `<button class="nc-btn-done" onclick="event.stopPropagation();toggleNCPac('${n.id}')">✅ PAC ${formatFechaEs(n.fechaPACPresentada)}</button>`
      : `<button class="nc-btn-accion" onclick="event.stopPropagation();toggleNCPac('${n.id}')">📝 PAC presentado</button>`;
    const btnEvidencias = `<button class="nc-btn-accion" onclick="event.stopPropagation();toggleNCEvidencias('${n.id}')">📎 Evidencias presentadas</button>`;
    const accionReabrir = ncFiltro==='resueltas'
      ? `<div style="margin-top:10px;"><button class="btn-sm" onclick="event.stopPropagation();reabrirNC('${n.id}')">↩️ Reabrir</button></div>` : '';
    return `<div class="nc-card" style="background:${est.bg};border-color:${est.border};">
      <div class="nc-top" style="cursor:pointer;" onclick="openNCSheet('${n.id}')">
        <div style="min-width:0;">
          <div class="nc-nombre">${n.nombre||'(sin nombre)'}</div>
          <div class="nc-titulo">${n.titulo||''}</div>
        </div>
        ${badge}
      </div>
      <div class="nc-texto" style="cursor:pointer;" onclick="openNCSheet('${n.id}')">${n.texto||''}</div>
      <div class="nc-meta" style="cursor:pointer;" onclick="openNCSheet('${n.id}')">${n.responsable?'Responsable: '+n.responsable:''}</div>
      <div class="nc-bottom">
        <div>
          <div class="nc-dias" style="color:${est.color};">${est.label}</div>
          <div class="nc-fecha-line">Límite PAC: ${n.fechaLimitePAC?formatFechaEs(n.fechaLimitePAC):'sin fecha'}</div>
          <div class="nc-fecha-line">Límite evidencias: ${n.fechaLimiteEvidencias?formatFechaEs(n.fechaLimiteEvidencias):'sin fecha'}</div>
        </div>
        <div class="nc-botones">${btnPac}${btnEvidencias}</div>
      </div>
      ${accionReabrir}
    </div>`;
  }).join('')+`</div>`;
}

function openNCSheet(id){
  const n=id?state.nc[id]:null;
  const isNew=!n;
  document.getElementById('nc-id').value=n?.id||'';
  document.getElementById('nc-nombre').value=n?.nombre||'';
  document.getElementById('nc-titulo').value=n?.titulo||'';
  document.getElementById('nc-texto').value=n?.texto||'';
  document.getElementById('nc-severidad').value=n?.severidad||'';
  document.getElementById('nc-fecha-pac').value=n?.fechaLimitePAC||'';
  document.getElementById('nc-fecha-evidencias').value=n?.fechaLimiteEvidencias||'';
  document.getElementById('nc-responsable').value=n?.responsable||'';
  document.getElementById('nc-sheet-title').textContent=isNew?'Nueva NC':'Editar NC';
  document.getElementById('nc-delete-btn').style.display=isNew?'none':'block';
  document.getElementById('nc-sheet').classList.add('open');
}
function closeNCSheet(){document.getElementById('nc-sheet').classList.remove('open');}
function saveNC(){
  const nombre=document.getElementById('nc-nombre').value.trim();
  if(!nombre){showToast('Escribe el nombre de la NC');return;}
  const id=document.getElementById('nc-id').value||Date.now().toString();
  const data={
    id, nombre,
    titulo:document.getElementById('nc-titulo').value.trim(),
    texto:document.getElementById('nc-texto').value.trim(),
    severidad:document.getElementById('nc-severidad').value||'',
    fechaLimitePAC:document.getElementById('nc-fecha-pac').value||'',
    fechaLimiteEvidencias:document.getElementById('nc-fecha-evidencias').value||'',
    responsable:document.getElementById('nc-responsable').value.trim(),
    pacPresentado:state.nc[id]?.pacPresentado||false,
    fechaPACPresentada:state.nc[id]?.fechaPACPresentada||'',
    resuelta:state.nc[id]?.resuelta||false,
    fechaResolucion:state.nc[id]?.fechaResolucion||'',
    createdAt:state.nc[id]?.createdAt||Date.now()
  };
  DB.set(`refugio2/nc/${id}`,data).then(()=>{closeNCSheet();showToast('Guardado ✓');});
}
function deleteNC(){
  const id=document.getElementById('nc-id').value;
  if(!id||!confirm('¿Eliminar esta NC?'))return;
  DB.remove(`refugio2/nc/${id}`).then(()=>{closeNCSheet();showToast('Eliminada');});
}
function toggleNCPac(id){
  const n=state.nc[id]; if(!n) return;
  if(n.pacPresentado){
    if(!confirm('¿Deshacer "PAC presentado"? Se borrará la fecha guardada.'))return;
    DB.update(`refugio2/nc/${id}`,{pacPresentado:false, fechaPACPresentada:''});
  } else {
    DB.update(`refugio2/nc/${id}`,{pacPresentado:true, fechaPACPresentada:todayKey()});
  }
}
function toggleNCEvidencias(id){
  if(!confirm('¿Quieres cerrar la NC completamente?'))return;
  DB.update(`refugio2/nc/${id}`,{resuelta:true, fechaResolucion:todayKey(), fechaEvidenciasPresentada:todayKey()}).then(()=>{showToast('NC cerrada ✓');});
}
function reabrirNC(id){
  DB.update(`refugio2/nc/${id}`,{resuelta:false, fechaResolucion:''}).then(()=>{showToast('NC reabierta');});
}

// ── AJUSTES ──
function renderSettings(){ /* ajustes eliminados */ }

// ── NOTIFICACIONES ──
const NOTIF_TIMES=[{hour:9,min:0,key:'morning',msg:'¡Buenos días! Revisa tus listas 🌿'},{hour:21,min:0,key:'evening',msg:'¿Has revisado tus tareas de hoy? 🌙'}];
async function initNotifications(){
  if(!('Notification' in window)){showToast('No soportado');return;}
  if(Notification.permission==='denied'){showToast('Bloqueadas en ajustes');return;}
  const r=await Notification.requestPermission();
  if(r==='granted'){showToast('Notificaciones activadas ✓');startNotifCheck();}else showToast('Permiso denegado');
}
function checkAndSendNotif(){
  if(Notification.permission!=='granted') return;
  const now=new Date(),h=now.getHours(),m=now.getMinutes();
  NOTIF_TIMES.forEach(({hour,min,key,msg})=>{
    if(h===hour&&m===min){const k=`notif_${key}_${now.toISOString().slice(0,10)}`;if(!localStorage.getItem(k)){localStorage.setItem(k,'1');new Notification('Mi organizador',{body:msg,icon:'/mi-refugio/icon-192.png'});}}
  });
}
function startNotifCheck(){setInterval(checkAndSendNotif,60000);}

// ── TOAST ──
function showToast(msg,d=2000){
  const t=document.getElementById('toast'); if(!t) return;
  t.textContent=msg;t.style.opacity='1';t.style.transform='translateX(-50%) translateY(0)';
  clearTimeout(t._t);t._t=setTimeout(()=>{t.style.opacity='0';t.style.transform='translateX(-50%) translateY(20px)';},d);
}
