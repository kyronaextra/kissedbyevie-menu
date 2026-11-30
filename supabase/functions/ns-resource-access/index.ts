import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.95.0";
const baseOrigins=new Set(["https://kissedbyevie-menu.onrender.com","https://kissedbyevie.com","https://www.kissedbyevie.com"]);
function head(r:Request){
 const origin=r.headers.get("origin")??"";
 const extras=(Deno.env.get("NS_ALLOWED_ORIGINS")??"").split(",").map(x=>x.trim());
 const valid=baseOrigins.has(origin)||extras.includes(origin);
 return {"content-type":"application/json","cache-control":"private, no-store","access-control-allow-headers":"authorization, apikey, content-type","access-control-allow-methods":"POST, OPTIONS",...(valid?{"access-control-allow-origin":origin,"vary":"Origin"}:{})};
}
const respond=(r:Request,code:number,body:unknown)=>new Response(JSON.stringify(body),{status:code,headers:head(r)});
Deno.serve(async(r:Request)=>{
 if(r.method==="OPTIONS")return new Response(null,{status:204,headers:head(r)});
 if(r.method!=="POST")return respond(r,405,{error:"method_not_allowed"});
 const jwt=r.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
 if(!jwt)return respond(r,401,{error:"authentication_required"});
 const apiUrl=Deno.env.get("SUPABASE_URL"),secret=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!apiUrl||!secret)return respond(r,503,{error:"not_configured"});
 const client=createClient(apiUrl,secret,{auth:{persistSession:false}});
 const {data:{user},error:authError}=await client.auth.getUser(jwt);
 if(authError||!user)return respond(r,401,{error:"invalid_session"});
 const {data:age}=await client.from("ns_age_verifications").select("status").eq("user_id",user.id).maybeSingle();
 if(age?.status!=="verified")return respond(r,403,{error:"age_verification_required"});
 let body:any;try{body=await r.json()}catch{return respond(r,400,{error:"invalid_json"})}
 if(!["pack","delivery"].includes(body?.kind)||typeof body?.id!=="string"||!/^[a-f0-9-]{36}$/i.test(body.id))return respond(r,400,{error:"invalid_request"});
 if(body.kind==="pack"){
  const {data:ent,error:entErr}=await client.from("ns_entitlements").select("pack_id,revoked_at").eq("id",body.id).eq("user_id",user.id).maybeSingle();
  if(entErr||!ent||ent.revoked_at)return respond(r,404,{error:"not_available"});
  const {data:resource,error:resErr}=await client.from("ns_pack_secrets").select("dropbox_url").eq("pack_id",ent.pack_id).maybeSingle();
  if(resErr||!resource)return respond(r,404,{error:"not_available"});
  return respond(r,200,{kind:"pack",url:resource.dropbox_url});
 }
 const {data:delivery,error:deliveryErr}=await client.from("ns_deliveries").select("id,revoked_at").eq("id",body.id).eq("recipient_user_id",user.id).maybeSingle();
 if(deliveryErr||!delivery||delivery.revoked_at)return respond(r,404,{error:"not_available"});
 const {data:asset,error:assetErr}=await client.from("ns_delivery_assets").select("storage_path,external_url").eq("delivery_id",delivery.id).maybeSingle();
 if(assetErr||!asset)return respond(r,404,{error:"not_available"});
 if(asset.external_url)return respond(r,200,{kind:"delivery",url:asset.external_url});
 if(typeof asset.storage_path!=="string")return respond(r,404,{error:"not_available"});
 const {data:signed,error:signedErr}=await client.storage.from("ns-private-deliveries").createSignedUrl(asset.storage_path,120);
 if(signedErr||!signed?.signedUrl)return respond(r,500,{error:"file_unavailable"});
 return respond(r,200,{kind:"delivery",url:signed.signedUrl,expires_in:120});
});
