const DB_NAME = "ControlIngresoQR";
const STORE = "invitaciones";
let db = null;
let stream = null;
let detector = null;
let scanning = false;
let busy = false;

const $ = id => document.getElementById(id);
function openDB() {
  return new Promise((resolve,reject) => {
    const req = indexedDB.open(DB_NAME,1);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE,{keyPath:"token"});
    };
    req.onsuccess = () => { db=req.result; resolve(db); };
    req.onerror = () => reject(req.error);
  });
}
function allInvites() {
  return new Promise((resolve,reject) => {
    const tx=db.transaction(STORE,"readonly");
    const req=tx.objectStore(STORE).getAll();
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
}
function importData(data) {
  if (!data || !Array.isArray(data.invitaciones) || data.invitaciones.length===0) {
    throw new Error("El archivo no tiene una lista válida de invitaciones.");
  }
  const seen=new Set();
  for (const item of data.invitaciones) {
    if (!item.token || !item.nombre_completo || !item.carrera || !item.paralelo || !Number.isInteger(Number(item.numero)) || seen.has(item.token)) {
      throw new Error("El archivo contiene invitaciones incompletas o códigos repetidos.");
    }
    seen.add(item.token);
  }
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(STORE,"readwrite");
    const store=tx.objectStore(STORE);
    store.clear();
    for (const item of data.invitaciones) {
      store.add({...item, utilizada:false, fechaIngreso:null});
    }
    tx.oncomplete=resolve;
    tx.onerror=()=>reject(tx.error);
    tx.onabort=()=>reject(tx.error || new Error("No se pudo importar."));
  });
}
function verifyToken(token) {
  token=String(token||"").trim();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(STORE,"readwrite");
    const store=tx.objectStore(STORE);
    const req=store.get(token);
    let outcome;
    req.onsuccess=()=>{
      const item=req.result;
      if (!item) {
        outcome={status:"invalid"};
        return;
      }
      if (item.utilizada) {
        outcome={status:"used",item};
        return;
      }
      item.utilizada=true;
      item.fechaIngreso=new Date().toISOString();
      store.put(item);
      outcome={status:"accepted",item};
    };
    tx.oncomplete=()=>resolve(outcome);
    tx.onerror=()=>reject(tx.error);
  });
}
async function refreshStats() {
  if (!db) return;
  const list=await allInvites();
  const used=list.filter(x=>x.utilizada).length;
  $("usedCount").textContent=used;
  $("pendingCount").textContent=list.length-used;
  $("summary").textContent=`${list.length} invitaciones cargadas. ${used} ingresos autorizados.`;
  $("startScan").disabled=list.length===0;
}
function showResult(result) {
  const box=$("result");
  box.className="result "+(result.status==="accepted"?"good":"bad");
  box.classList.remove("hidden");
  if(result.status==="accepted") {
    box.innerHTML=`<div style="font-size:42px">✓</div><h2>INGRESO AUTORIZADO</h2><div class="person">${escapeHTML(result.item.nombre_completo)}</div><p>Carrera: ${escapeHTML(result.item.carrera)}</p><p>Paralelo: ${escapeHTML(result.item.paralelo)}</p><p>Invitación ${result.item.numero} de 4</p><p><b>Registrada correctamente</b></p>`;
  } else if(result.status==="used") {
    box.innerHTML=`<div style="font-size:42px">✕</div><h2>INGRESO RECHAZADO</h2><div class="person">${escapeHTML(result.item.nombre_completo)}</div><p>Carrera: ${escapeHTML(result.item.carrera)}</p><p>Paralelo: ${escapeHTML(result.item.paralelo)}</p><p>Invitación ${result.item.numero} de 4</p><p><b>Este QR ya fue utilizado.</b></p>`;
  } else {
    box.innerHTML=`<div style="font-size:42px">✕</div><h2>INGRESO RECHAZADO</h2><p><b>Código no autorizado.</b></p><p>La invitación no figura en la lista cargada.</p>`;
  }
  refreshStats();
}
function escapeHTML(value) {
  return String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
async function checkCode(code) {
  if(busy) return;
  busy=true;
  try { showResult(await verifyToken(code)); }
  catch(e) { alert("No se pudo verificar: "+e.message); }
  finally { busy=false; }
}
async function startCamera() {
  if(!db) return;
  if(!("BarcodeDetector" in window)) {
    alert("Este navegador no dispone del lector QR integrado. Actualiza Chrome Android o utiliza el ingreso manual del código.");
    $("scannerPanel").classList.remove("hidden");
    return;
  }
  try {
    detector=new BarcodeDetector({formats:["qr_code"]});
    stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"}},audio:false});
    $("video").srcObject=stream;
    await $("video").play();
    $("scannerPanel").classList.remove("hidden");
    scanning=true;
    scanLoop();
  } catch(e) {
    alert("No se pudo abrir la cámara. Comprueba el permiso de cámara y que la aplicación se abra desde HTTPS o instalada.");
  }
}
async function scanLoop() {
  if(!scanning || busy) { if(scanning) requestAnimationFrame(scanLoop); return; }
  try {
    const codes=await detector.detect($("video"));
    if(codes.length && codes[0].rawValue) {
      // Una captura por pulsación: evita lecturas repetidas automáticas.
      scanning=false;
      if(stream) stream.getTracks().forEach(t=>t.stop());
      stream=null;
      $("video").srcObject=null;
      $("scannerPanel").classList.add("hidden");
      await checkCode(codes[0].rawValue);
      return;
    }
  } catch(e) { /* continúa intentando leer */ }
  if(scanning) requestAnimationFrame(scanLoop);
}
function stopCamera() {
  scanning=false;
  if(stream) stream.getTracks().forEach(t=>t.stop());
  stream=null;
  $("video").srcObject=null;
  $("scannerPanel").classList.add("hidden");
}
$("importFile").addEventListener("change",async e=>{
  const file=e.target.files[0]; if(!file) return;
  try {
    const data=JSON.parse(await file.text());
    await importData(data);
    await refreshStats();
    alert("Invitaciones cargadas correctamente.");
  } catch(err) { alert("Error al cargar: "+err.message); }
  e.target.value="";
});
$("startScan").addEventListener("click",startCamera);
$("stopScan").addEventListener("click",stopCamera);
$("manualCheck").addEventListener("click",async()=>{
  const value=$("manualToken").value.trim();
  if(!value) return alert("Escribe o pega el código.");
  await checkCode(value);
  $("manualToken").value="";
});
$("connection").textContent=navigator.onLine?"Conexión disponible":"Modo sin conexión";
window.addEventListener("online",()=>{$("connection").textContent="Conexión disponible";});
window.addEventListener("offline",()=>{$("connection").textContent="Modo sin conexión";});
(async()=>{
  await openDB();
  await refreshStats();
  if("serviceWorker" in navigator) {
    try { await navigator.serviceWorker.register("./sw.js"); }
    catch(e) { console.warn("No se pudo registrar el modo offline",e); }
  }
})();
