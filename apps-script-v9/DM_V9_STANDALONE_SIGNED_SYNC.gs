/**
 * Delta OPS V9 - standalone publisher to isolated Supabase sandbox.
 * READS only from the existing V9 shadow outbox. Never modifies V8.1.
 * NO triggers are installed. OFF until script property DM_V9_STANDALONE_INGEST_ENABLED=true
 * and HMAC secrets are configured on both Apps Script and Supabase Edge Function.
 */
var DM_V9_STANDALONE_EDGE_URL_ =
  "https://biztlietuvvonigcfdwy.supabase.co/functions/v1/delta-v9-ingest";
var DM_V9_OUTBOX_TAB_ = "ENTREGAS_PREPARADAS";
var DM_V9_FIELDS_ = ["fecha","supervisor","proyecto","interno","numero_parte",
  "tipo_equipo","tarea","horas_productivas","largo","ancho","profundidad",
  "cantidad_produccion","unidad","observaciones","mes"];

function dmV9StandaloneConfig_(){
  var p=PropertiesService.getScriptProperties();
  return {
    outboxId:p.getProperty("DM_U4E_SHADOW_OUTBOX_SPREADSHEET_ID")||"",
    secret:p.getProperty("DM_V9_STANDALONE_INGEST_HMAC_SECRET")||"",
    // A single boolean must never turn on operational delivery.  A later,
    // separately approved cutover can set both values in the CLONE only.
    enabled:p.getProperty("DM_V9_STANDALONE_INGEST_ENABLED")==="true" &&
      p.getProperty("DM_V9_STANDALONE_CUTOVER_APPROVED")==="I_APPROVE_ISOLATED_V9_ONLY",
    snapshotTag:p.getProperty("DM_V9_STANDALONE_SNAPSHOT_TAG")||"2026-10-30",
    cursor:Math.max(2,Number(p.getProperty("DM_V9_STANDALONE_CURSOR")||2)||2)
  };
}
var DM_V9_DELIVERY_TAB_="V9_DELIVERY_OUTBOX";
var DM_V9_DELIVERY_HEADER_=["dataset","task_key","delivery_revision","payload_sha256","request_id","payload_json","delivery_state","attempt_count","last_attempt_at_utc","ack_json","last_error_code","created_at_utc"];
function dmV9StandaloneDeliveryId_(dataset,key,revision,digest){
  // Stable across process restarts and HTTP ambiguity; deliberately distinct
  // from the draft request_id created by 4F.
  var hex=Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,
    "delta-ops-v9/delivery/1|"+dataset+"|"+key+"|"+revision+"|"+digest,
    Utilities.Charset.UTF_8).map(function(x){return("0"+(x&255).toString(16)).slice(-2);}).join("");
  return hex.slice(0,8)+"-"+hex.slice(8,12)+"-8"+hex.slice(13,16)+"-a"+hex.slice(17,20)+"-"+hex.slice(20,32);
}
function dmV9StandaloneDeliverySheet_(book){
  var sh=book.getSheetByName(DM_V9_DELIVERY_TAB_);
  if(!sh){sh=book.insertSheet(DM_V9_DELIVERY_TAB_);sh.getRange(1,1,1,DM_V9_DELIVERY_HEADER_.length).setValues([DM_V9_DELIVERY_HEADER_]);}
  var header=sh.getRange(1,1,1,DM_V9_DELIVERY_HEADER_.length).getValues()[0];
  if(header.join("|")!==DM_V9_DELIVERY_HEADER_.join("|"))throw Error("V9_DELIVERY_OUTBOX_SCHEMA_MISMATCH");
  return sh;
}
function dmV9StandaloneRead_(cfg){
  if(!cfg.outboxId)throw Error("V9_OUTBOX_ID_NOT_CONFIGURED");
  var sheet=SpreadsheetApp.openById(cfg.outboxId).getSheetByName(DM_V9_OUTBOX_TAB_);
  if(!sheet)throw Error("V9_OUTBOX_TAB_NOT_FOUND");
  return sheet;
}
function dmV9StandaloneSignature_(secret,text){
  return Utilities.computeHmacSha256Signature(text,secret,Utilities.Charset.UTF_8)
    .map(function(x){return("0"+(x&255).toString(16)).slice(-2);}).join("");
}
function dmV9StandaloneSignedCall_(secret,body){
  var ts=String(Math.floor(Date.now()/1000));
  var raw=JSON.stringify(body);
  var response=UrlFetchApp.fetch(DM_V9_STANDALONE_EDGE_URL_,{
    method:"post",contentType:"application/json",payload:raw,
    headers:{"X-V9-Timestamp":ts,"X-V9-Signature":dmV9StandaloneSignature_(secret,ts+"."+raw)},
    muteHttpExceptions:true,followRedirects:false
  });
  var status=response.getResponseCode();
  var result;
  try{result=JSON.parse(response.getContentText()||"{}");}
  catch(_){throw Error("V9_EDGE_INVALID_JSON_"+status);}
  if(status!==200||!result.ok)throw Error("V9_EDGE_REJECTED_"+status+"_"+String(result.error||"UNKNOWN").slice(0,90));
  return result;
}
function dmV9StandaloneRecord_(row,cfg){
  var values=JSON.parse(String(row[5]||""));
  var state=String(row[6]||"");
  var source=String(row[0]||"");
  var id=String(row[1]||"");
  if(!Array.isArray(values)||values.length!==15||
    !/^(rop02_jm|rop02_fs):[A-Za-z0-9_-]+:t[123]$/.test(id)||
    id.indexOf(source+":")!==0||
    !/^[0-9a-f]{64}$/.test(String(row[3]||""))||
    state!=="PREPARED_NO_SEND")
     throw Error("V9_OUTBOX_INVALID_RECORD_"+id);
  var data={};
  DM_V9_FIELDS_.forEach(function(key,i){data[key]=values[i]===null||values[i]===undefined?"":values[i];});
  data._v9={
    source_dataset:source,source_draft_revision:Number(row[2])||1,
    source_sha256:String(row[3]),productivity_state:state,
    publication_status:"PROVISIONAL_NOT_ACKED",snapshot:cfg.snapshotTag,
    origin:"V9_OUTBOX"
  };
  return {record_id:id,delivery_revision:1,payload:data};
}
function dmV9StandalonePrepareDeliveryOutbox(){
  var cfg=dmV9StandaloneConfig_(),book=SpreadsheetApp.openById(cfg.outboxId);
  var source=dmV9StandaloneRead_(cfg),delivery=dmV9StandaloneDeliverySheet_(book),n=Math.max(0,source.getLastRow()-1);
  var rows=n?source.getRange(2,1,n,7).getValues():[], existing=Math.max(0,delivery.getLastRow()-1);
  var known={};if(existing)delivery.getRange(2,1,existing,12).getValues().forEach(function(r){known[String(r[1])+"|"+String(r[3])]=true;});
  var append=[],waiting=0;
  rows.forEach(function(row){
    var state=String(row[6]||"");
    if(state==="WAITING_PRODUCTIVITY_NO_SEND"||state==="HISTORY_GAP_NO_SEND"){waiting++;return;}
    if(state!=="PREPARED_NO_SEND")throw Error("V9_UNRECOGNIZED_DRAFT_STATE");
    var rec=dmV9StandaloneRecord_(row,cfg),digest=String(row[3]),key=rec.record_id+"|"+digest;
    if(known[key])return;
    // Delivery revisions are independent from draft revisions. First delivery
    // is always revision 1, even if the local 4E/4F snapshot is later.
    var revision=1,requestId=dmV9StandaloneDeliveryId_("rop05",rec.record_id,revision,digest);
    append.push(["rop05",rec.record_id,revision,digest,requestId,JSON.stringify(rec.payload),"PENDING_NO_SEND",0,"","","",new Date().toISOString()]);
  });
  if(append.length)delivery.getRange(delivery.getLastRow()+1,1,append.length,12).setValues(append);
  return {ok:true,mode:"V9_PERSISTENT_DELIVERY_OUTBOX_PREPARED_NO_SEND",prepared:append.length,waitingProductivity:waiting,operationsSent:0,productionWrites:0};
}
function dmV9StandaloneSyncPreview(){
  var cfg=dmV9StandaloneConfig_();
  var sheet=dmV9StandaloneRead_(cfg);
  var last=sheet.getLastRow(),range=Math.min(Math.max(last-1,0),100);
  var pending=range?sheet.getRange(2,7,range,1).getValues()
    .filter(function(v){return v[0]==="WAITING_PRODUCTIVITY_NO_SEND";}).length:0;
  return {ok:true,mode:"V9_STANDALONE_LOCAL_PREVIEW",outboxRows:last-1,
    sampleWaitingProductivity:pending,cursor:cfg.cursor,
    sendingEnabled:cfg.enabled,signatureConfigured:cfg.secret.length>=32,
    operationsSent:0,productionWrites:0};
}
/**
 * Runs ONE batch of up to 100 ROP05 tasks. Repeated runs traverse outbox.
 * Query remote digest first. Existing revisions are never overwritten.
 * No automatic schedule is installed.
 */
function dmV9StandaloneSyncBatch(){
  var lock=LockService.getScriptLock();
  if(!lock.tryLock(1000))throw Error("V9_STANDALONE_PUBLISHER_BUSY");
  try{
    var cfg=dmV9StandaloneConfig_();
    if(!cfg.enabled)return {ok:true,mode:"DISABLED_NO_SEND",operationsSent:0};
    if(cfg.secret.length<32)throw Error("V9_HMAC_SECRET_NOT_CONFIGURED");
    var book=SpreadsheetApp.openById(cfg.outboxId),sheet=dmV9StandaloneDeliverySheet_(book),last=sheet.getLastRow();
    if(last<2)return {ok:true,mode:"EMPTY_DELIVERY_OUTBOX",operationsSent:0};
    var start=Math.min(Math.max(cfg.cursor,2),last);
    var end=Math.min(last,start+99);
    var rows=sheet.getRange(start,1,end-start+1,12).getValues();
    var pending=rows.map(function(row,i){return {row:row,rowNumber:start+i};}).filter(function(x){return x.row[6]==="PENDING_NO_SEND"||x.row[6]==="UNKNOWN_ACK";}).slice(0,1);
    if(!pending.length)return {ok:true,mode:"V9_NO_PENDING_DELIVERIES",operationsSent:0,cursorNext:end>=last?2:end+1};
    var records=pending.map(function(x){return {record_id:x.row[1],delivery_revision:Number(x.row[2]),payload:JSON.parse(x.row[5])};});
    var probe=dmV9StandaloneSignedCall_(cfg.secret,{
      action:"probe",dataset:"rop05",
      ids:records.map(function(r){return r.record_id;})
    });
    if(probe.mode!=="V9_PROBE"||!Array.isArray(probe.rows))throw Error("V9_PROBE_INVALID");
    var remote={};
    probe.rows.forEach(function(r){remote[String(r.record_id)]=r;});
    var changes=[],skipped=0;
    records.forEach(function(record){
      var prev=remote[record.record_id],source=record.payload._v9;
      if(prev&&prev.source_sha256===source.source_sha256&&prev.productivity_state===source.productivity_state){skipped++;return;}
      changes.push(record);
    });
    var ack={ok:true,mode:"V9_NO_DIFFERENCES",created:0,updated:0};
    if(changes.length){
      // One stable request per persisted delivery row. Batches are deliberately
      // one-record: an uncertain HTTP response can be reconciled and replayed
      // without changing another task's request_id.
      if(changes.length!==1)throw Error("V9_DELIVERY_NOT_ACKABLE_OR_ALREADY_REMOTE");
      var target=pending.filter(function(x){return x.row[1]===changes[0].record_id;})[0];
      ack=dmV9StandaloneSignedCall_(cfg.secret,{request_id:target.row[4],dataset:"rop05",records:changes});
      if(ack.dataset!=="rop05"||Number(ack.created||0)+Number(ack.updated||0)+
        Number(ack.alreadyDelivered||0)!==changes.length || ack.request_id!==target.row[4])
        throw Error("V9_ACK_MISMATCH");
    }
    pending.forEach(function(x){
      var r=x.row.slice();r[6]="ACKED";r[7]=Number(r[7]||0)+1;r[8]=new Date().toISOString();r[9]=JSON.stringify(ack);r[10]="";
      sheet.getRange(x.rowNumber,1,1,12).setValues([r]);
    });
    PropertiesService.getScriptProperties().setProperty("DM_V9_STANDALONE_CURSOR",
      String(end>=last?2:end+1));
    return {ok:true,mode:"V9_STANDALONE_SIGNED_BATCH",
      scanned:records.length,skipped:skipped,delivered:changes.length,
      created:ack.created||0,updated:ack.updated||0,
      cursorNext:end>=last?2:end+1,productionWrites:0};
  }finally{lock.releaseLock();}
}
