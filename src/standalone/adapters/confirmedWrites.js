// El formulario de acceso es el original de Delta OPS, pero su autenticación es V9.
import {loginV9,requestV9,saveSession,currentSession,refreshV9,updateV9UserProfile} from "../session.js";
import {getAuthenticatedUser} from "../../services/authSession.js";
export function newOperationId(){
  if(globalThis.crypto?.randomUUID)return globalThis.crypto.randomUUID();
  throw new Error("No se puede crear un identificador seguro.");
}
async function updateV9Profile(payload){
  const current=getAuthenticatedUser()||{};
  const normalizeArea=value=>String(value||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").trim().toUpperCase();
  if(normalizeArea(payload?.area)!==normalizeArea(sessionStorage.getItem("dm_area")||current.area||""))
    return {ok:false,error:{code:"V9_AREA_MANAGED_BY_ADMIN",message:"El área se administra desde los permisos de V9 y no se puede cambiar desde esta pantalla."}};
  const nombre=String(payload?.nombre||"").trim().slice(0,90);
  if(!nombre)return {ok:false,error:{code:"V9_PROFILE_NAME_REQUIRED",message:"Ingresá un nombre."}};
  try{
    if(payload?.newPassword){
      if(!payload?.currentPassword)return {ok:false,error:{code:"V9_CURRENT_PASSWORD_REQUIRED",message:"Ingresá la contraseña actual."}};
      await loginV9(payload.email,payload.currentPassword);
    }
    const saved=await updateV9UserProfile({nombre,password:payload?.newPassword||""});
    let activeSession=saved.session;
    if(payload?.newPassword){
      activeSession=await loginV9(payload.email,payload.newPassword);
      saveSession(activeSession);
    }
    return {ok:true,user:{
      email:String(saved.user?.email||current.email||payload.email||"").toLowerCase(),
      nombre:String(saved.user?.user_metadata?.nombre||nombre),
      rol:current.rol||current.role||"USUARIO",
      area:String(sessionStorage.getItem("dm_area")||current.area||""),
      proyecto:current.proyecto||current.project||"TODO"
    },authToken:activeSession?.access_token||current.authToken||"",mustChangePassword:false};
  }catch(error){
    const authError=String(error?.code||error?.message||"");
    if(authError==="V9_INVALID_CREDENTIALS")
      return {ok:false,error:{code:"V9_INVALID_CREDENTIALS",message:"La contraseña actual no es correcta."}};
    if(authError==="V9_SESSION_EXPIRED")
      return {ok:false,error:{code:"V9_SESSION_EXPIRED",message:"La sesión venció. Volvé a iniciar sesión e intentá nuevamente."}};
    if(Number(error?.status)>=400&&Number(error?.status)<500){
      return {ok:false,error:{code:error.code||"V9_PROFILE_UPDATE_REJECTED",message:error.message||"No se pudo actualizar el perfil."}};
    }
    throw error;
  }
}
export async function requestAppsScript(url,payload,{timeoutMs=60000}={}){
  if(payload?.action==="update_user_profile")return updateV9Profile(payload);
  if(payload?.action==="authenticate_user"){
    const s=await loginV9(payload.email,payload.password);
    const result=await requestV9({action:"status"},s); // la API verifica token y rol en el servidor
    const p=result.profile||{};
    saveSession(s);
    const email=String(p.email||s.email||payload.email||"").toLowerCase();
    const user={
      email,
      rol:p.rol||"USUARIO",
      area:p.area||"OFICINA TECNICA",
      proyecto:p.proyecto||"TODO",
      nombre:p.nombre||email.split("@")[0]||"Usuario",
      authToken:s.access_token,
      token:s.access_token
    };
    return {ok:true,user,authToken:s.access_token,capabilities:{passwordHashProfile:"supabase-v9"},mustChangePassword:false};
  }

  let session=currentSession();
  if(!session?.access_token)throw new Error("V9_SESSION_REQUIRED");
  if(session.refresh_token&&Number(session.expires_at||0)*1000<Date.now()+60000)
    session=await refreshV9(session);

  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),timeoutMs);
  const endpoint=String(url||"/api/v9-write");
  const send=token=>fetch(endpoint,{
    method:"POST",
    cache:"no-store",
    signal:controller.signal,
    headers:{
      "Content-Type":"application/x-www-form-urlencoded;charset=UTF-8",
      "Authorization":"Bearer "+token
    },
    body:new URLSearchParams({payload:JSON.stringify(payload)})
  });

  try{
    let response=await send(session.access_token);
    // Retry only after an explicit 401, before the relay accepts the operation.
    if(response.status===401&&session.refresh_token){
      session=await refreshV9(session);
      response=await send(session.access_token);
    }
    const result=await response.json().catch(()=>null);
    if(!result||typeof result.ok!=="boolean")
      throw new Error("Respuesta de confirmación inválida");
    if(!response.ok){
      const message=typeof result.error==="string"?result.error:result.error?.message;
      const error=new Error(message||"HTTP "+response.status);
      error.httpStatus=response.status;
      error.code=typeof result.error==="string"?result.error:(result.error?.code||"V9_WRITE_HTTP_"+response.status);
      throw error;
    }
    return result;
  }finally{
    clearTimeout(timer);
  }
}
