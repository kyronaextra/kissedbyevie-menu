import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.95.0";
const allowed = new Set(["https://kissedbyevie-menu.onrender.com","https://kissedbyevie.com","https://www.kissedbyevie.com"]);
function headers(req: Request) {
 const origin = req.headers.get("origin") ?? "";
 const configured = (Deno.env.get("NS_ALLOWED_ORIGINS") ?? "").split(",").map(x=>x.trim());
 const ok = allowed.has(origin) || configured.includes(origin);
 return { "content-type":"application/json","cache-control":"no-store", ...(ok ? {"access-control-allow-origin":origin,"vary":"Origin"}:{}), "access-control-allow-headers":"authorization, apikey, content-type","access-control-allow-methods":"POST, OPTIONS" };
}
const reply=(req:Request,status:number,data:unknown)=>new Response(JSON.stringify(data),{status,headers:headers(req)});
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS") return new Response(null,{status:204,headers:headers(req)});
 if(req.method!=="POST") return reply(req,405,{error:"method_not_allowed"});
 if(Number(req.headers.get("content-length")||"0")>2048) return reply(req,413,{error:"too_large"});
 const token=req.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
 if(!token) return reply(req,401,{error:"authentication_required"});
 const url=Deno.env.get("SUPABASE_URL"),key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!url||!key) return reply(req,503,{error:"not_configured"});
 const db=createClient(url,key,{auth:{persistSession:false}});
 const {data:{user},error:userError}=await db.auth.getUser(token);
 if(userError||!user) return reply(req,401,{error:"invalid_session"});
 let body:any;try {body=await req.json()}catch{return reply(req,400,{error:"invalid_json"})}
 if(typeof body?.pack_id!=="string"|| !/^[a-f\d-]{36}$/i.test(body.pack_id)) return reply(req,400,{error:"invalid_pack"});
 const {data:age}=await db.from("ns_age_verifications").select("status").eq("user_id",user.id).maybeSingle();
 if(age?.status!=="verified") return reply(req,403,{error:"age_verification_required"});
 const {data:pack,error:packError}=await db.from("ns_resource_packs").select("id,workspace_id,amount_cents,currency,active").eq("id",body.pack_id).eq("active",true).maybeSingle();
 if(packError||!pack) return reply(req,404,{error:"pack_unavailable"});
 const {data:order,error:orderError}=await db.from("ns_payment_orders")
 .insert({workspace_id:pack.workspace_id,pack_id:pack.id,user_id:user.id,amount_cents:pack.amount_cents,currency:pack.currency})
 .select("id,reference,amount_cents,currency,expires_at").single();
 if(orderError||!order){console.error("order_create",orderError?.code);return reply(req,500,{error:"order_failed"})}
 return reply(req,201,{order,checkout_instructions:"Paste your order reference into the Ko-fi payment message. Payment amount and currency must match."});
});
