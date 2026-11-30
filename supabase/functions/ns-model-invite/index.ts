import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.95.0";

const site = "https://kissedbyevie-menu.onrender.com";
const trustedOrigins = new Set([site,"https://kissedbyevie.com","https://www.kissedbyevie.com"]);
function headers(request: Request) {
 const origin = request.headers.get("origin") ?? "";
 const allowed = trustedOrigins.has(origin) || (Deno.env.get("NS_ALLOWED_ORIGINS") ?? "").split(",").map(s=>s.trim()).includes(origin);
 return {"content-type":"application/json","cache-control":"no-store","access-control-allow-methods":"POST,OPTIONS",
  "access-control-allow-headers":"authorization, apikey, content-type", ...(allowed ? {"access-control-allow-origin":origin,"vary":"Origin"} : {})};
}
function output(request:Request,status:number,data:Record<string,unknown>) {
 return new Response(JSON.stringify(data),{status,headers:headers(request)});
}
function makeToken() {
 const b = crypto.getRandomValues(new Uint8Array(32));
 return [...b].map(x=>x.toString(16).padStart(2,"0")).join("");
}
async function hash(token:string) {
 const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
 return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("");
}
Deno.serve(async request => {
 if(request.method==="OPTIONS")return new Response(null,{status:204,headers:headers(request)});
 if(request.method!=="POST")return output(request,405,{error:"method_not_allowed"});
 if(Number(request.headers.get("content-length")??0)>2048)return output(request,413,{error:"too_large"});
 const jwt = request.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
 if(!jwt)return output(request,401,{error:"authentication_required"});
 const url=Deno.env.get("SUPABASE_URL"),key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!url||!key)return output(request,503,{error:"not_configured"});
 const sb=createClient(url,key,{auth:{persistSession:false}});
 const {data:{user},error:authError}=await sb.auth.getUser(jwt);
 if(authError||!user)return output(request,401,{error:"invalid_session"});
 let body: Record<string,unknown>;
 try {
  const raw=await request.text();
  if(raw.length>2048)throw Error("too_large");
  const parsed=JSON.parse(raw);
  if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))throw Error("invalid");
  body=parsed;
 } catch{return output(request,400,{error:"invalid_request"});}
 const action=body.action;
 if(action==="redeem") {
  const token=body.token;
  if(typeof token!=="string"||!/^[0-9a-f]{64}$/.test(token))return output(request,400,{error:"invalid_invite"});
  const {data,error}=await sb.rpc("ns_redeem_model_invite",{p_token_hash:await hash(token),p_user_id:user.id});
  if(error){console.error("model invite redemption failed",error.code??"unknown");return output(request,500,{error:"temporary_failure"});}
  const status=String(data?.status??"invalid");
  return output(request,status==="redeemed"||status==="already_redeemed"?200:403,{status});
 }
 if(action!=="issue")return output(request,400,{error:"invalid_action"});
 if(user.app_metadata?.evie_admin!==true)return output(request,403,{error:"owner_only"});
 const slug=typeof body.workspace_slug==="string"?body.workspace_slug:"kissedbyevie";
 if(slug!=="kissedbyevie")return output(request,400,{error:"unsupported_workspace"});
 const {data:workspace,error:workspaceError}=await sb.from("ns_workspaces").select("id").eq("slug",slug).eq("status","active").maybeSingle();
 if(workspaceError||!workspace)return output(request,404,{error:"workspace_not_found"});
 const handle=typeof body.telegram_handle==="string"?body.telegram_handle.replace(/^@/,"").trim():"";
 if(handle&&!/^[A-Za-z0-9_]{5,32}$/.test(handle))return output(request,400,{error:"invalid_telegram_handle"});
 let chatId: string|null=null;
 if(body.telegram_chat_id!==undefined && body.telegram_chat_id!==null && body.telegram_chat_id!=="") {
  if(typeof body.telegram_chat_id!=="string" || !/^[1-9][0-9]{4,17}$/.test(body.telegram_chat_id))return output(request,400,{error:"invalid_telegram_chat_id"});
  chatId=body.telegram_chat_id;
 }
 const token=makeToken(), tokenHash=await hash(token);
 const {data:invite,error:insertError}=await sb.from("ns_model_invites")
  .insert({token_hash:tokenHash,workspace_id:workspace.id,approved_by:user.id,approved_telegram_handle:handle||null,telegram_user_id:chatId})
  .select("id,expires_at").single();
 if(insertError||!invite){console.error("invite issue failed",insertError?.code??"unknown");return output(request,500,{error:"issue_failed"});}
 const inviteUrl=site+"/model-invite/#"+token;
 let deliveryStatus:"manual_required"|"sent"|"failed"="manual_required";
 // Telegram bots cannot initiate a chat. This only works after an applicant
 // opens an existing connected bot conversation, yielding a verified chat ID.
 const botToken=Deno.env.get("NS_TELEGRAM_BOT_TOKEN");
 if(chatId&&botToken) {
  try {
   const response=await fetch("https://api.telegram.org/bot"+botToken+"/sendMessage",{
    method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({chat_id:chatId,text:"Your model signup has been approved. Here's your private signup link (valid for 7 days):\n"+inviteUrl+"\nPlease don't share it.",disable_web_page_preview:true}),
    signal:AbortSignal.timeout(7000)
   });
   const payload=await response.json();
   deliveryStatus=response.ok&&payload?.ok===true?"sent":"failed";
  } catch { deliveryStatus="failed"; }
  await sb.from("ns_model_invites").update({delivery_status:deliveryStatus==="sent"?"sent":"failed",sent_at:deliveryStatus==="sent"?new Date().toISOString():null}).eq("id",invite.id);
 }
 return output(request,201,{status:"issued",invite_url:inviteUrl,expires_at:invite.expires_at,delivery_status:deliveryStatus,
  note:deliveryStatus==="manual_required"?"Send the link to the approved applicant in their Telegram chat. Automatic sending requires a linked Telegram bot and an applicant-initiated bot conversation.":undefined});
});
