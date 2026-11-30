(function () {
'use strict';
const $ = id => document.getElementById(id), core=window.NSJoinCore, sdk=window.supabase;
const sb = sdk&&window.EVIE_SUPABASE_URL&&window.EVIE_SUPABASE_PUBLISHABLE_KEY
 ? sdk.createClient(window.EVIE_SUPABASE_URL,window.EVIE_SUPABASE_PUBLISHABLE_KEY,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true,storageKey:'evie-member-auth'}})
 : null;
const cacheKey='ns-model-approval-token';
const fragment=location.hash.replace(/^#(?:invite=)?/,'');
if(/^[0-9a-f]{64}$/.test(fragment)) {
 try{sessionStorage.setItem(cacheKey,fragment);}catch(_){}
 // Keep bearer invitations out of screenshots, copied URLs and third-party redirects.
 history.replaceState(null,'',location.pathname+location.search);
}
let invitation='';
try{invitation=sessionStorage.getItem(cacheKey)||'';}catch(_){}
const validInvite=/^[0-9a-f]{64}$/.test(invitation);
let currentUser=null, working=false;
const panels=['needsInvite','newAccount','existingAccount','returningAccount'];
function show(id){for(const name of panels)$(name).hidden=name!==id;}
function feedback(text,bad=false){const status=$('status');status.textContent=text;status.hidden=false;status.style.borderColor=bad?'#ff719b':'#5eaa9c';}
function safeError(err){const s=String(err?.message||'Please try again.');return s.length>180?'Unable to complete this request.':s;}
function clearInvite(){
 invitation='';
 try{sessionStorage.removeItem(cacheKey);}catch(_){}
}
function disable(button,value){if(button)button.disabled=value;}
async function createAccountProfile(user,username){
 const {data:existing,error:readError}=await sb.from('ns_profiles').select('user_id').eq('user_id',user.id).maybeSingle();
 if(readError)throw readError;
 if(existing)return;
 let name;try{name=core.normalizeUsername(username);}catch(_){name='user_'+user.id.replace(/-/g,'').slice(0,12);}
 const data={user_id:user.id,username:name,account_type:'client',display_name:name,is_public:false,moderation_status:'pending'};
 let {error}=await sb.from('ns_profiles').insert(data);
 if(error?.code==='23505'){
  data.username='user_'+user.id.replace(/-/g,'').slice(0,12);
  data.display_name=data.username;
  ({error}=await sb.from('ns_profiles').insert(data));
 }
 if(error)throw error;
}
async function redeem(){
 if(working||!sb||!currentUser||!validInvite)return;
 working=true;disable($('redeemInvite'),true);feedback('Activating your approved profile…');
 try{
  await createAccountProfile(currentUser,currentUser.user_metadata?.ns_requested_username);
  const {data,error}=await sb.auth.getSession();
  if(error||!data?.session?.access_token)throw Error('Sign in again to finish setup.');
  const response=await fetch(window.EVIE_SUPABASE_URL+'/functions/v1/ns-model-invite',{
   method:'POST',headers:{'content-type':'application/json','apikey':window.EVIE_SUPABASE_PUBLISHABLE_KEY,
    'authorization':'Bearer '+data.session.access_token},
   body:JSON.stringify({action:'redeem',token:invitation}),cache:'no-store'
  });
  const result=await response.json().catch(()=>({}));
  if(!response.ok || !['redeemed','already_redeemed'].includes(result.status)){
   if(result.status==='invalid')throw Error('That invitation is expired, revoked or already used. Contact the Telegram chat for a new link.');
   throw Error('Unable to redeem this invitation. Please contact the Telegram chat.');
  }
  clearInvite();
  location.replace('/profile/');
 }catch(error){feedback(safeError(error),true);}
 finally{working=false;disable($('redeemInvite'),false);}
}
$('switchSignup').addEventListener('click',()=>{if(validInvite)show(currentUser?'existingAccount':'newAccount');});
$('switchLogin').addEventListener('click',()=>{if(validInvite)show(currentUser?'existingAccount':'returningAccount');});
$('redeemInvite').addEventListener('click',redeem);
$('modelSignup').addEventListener('submit',async event=>{
 event.preventDefault();if(working||!sb||!validInvite)return;
 const form=new FormData(event.currentTarget);
 if(!form.get('adult'))return feedback('Please confirm that you are 18 or older.',true);
 let username,password;
 try{username=core.normalizeUsername(form.get('username'));password=String(form.get('password'));core.validatePassword(password);}
 catch(error){return feedback(safeError(error),true);}
 working=true;disable($('modelSignupButton'),true);feedback('Creating your private account…');
 try{
  const {data,error}=await sb.auth.signUp({email:String(form.get('email')||'').trim().toLowerCase(),
   password,options:{emailRedirectTo:location.origin+'/model-invite/',data:{ns_requested_username:username}}});
  if(error)throw error;
  if(data.session&&data.user){
   currentUser=data.user;
   show('existingAccount');
   feedback('Account created. Finish activating your approved profile.');
   working=false;disable($('modelSignupButton'),false);
   await redeem();
   return;
  }
  feedback('Account created. If an email confirmation is required, confirm your email, then reopen your invitation to finish.');
  show('returningAccount');
 }catch(error){feedback(safeError(error),true);}
 finally{working=false;disable($('modelSignupButton'),false);}
});
$('modelLogin').addEventListener('submit',async event=>{
 event.preventDefault();if(working||!sb)return;
 working=true;disable($('modelLoginButton'),true);
 try{
  const form=new FormData(event.currentTarget);
  const {data,error}=await sb.auth.signInWithPassword({email:String(form.get('email')||'').trim(),
   password:String(form.get('password')||'')});
  if(error)throw error;
  currentUser=data.user;
  show('existingAccount');
  feedback('Signed in. Activate your model profile to continue.');
  working=false;disable($('modelLoginButton'),false);
  await redeem();
  return;
 }catch(error){feedback(safeError(error),true);}
 finally{working=false;disable($('modelLoginButton'),false);}
});
async function init(){
 if(!validInvite){show('needsInvite');return;}
 if(!sb){show('needsInvite');feedback('Account service is temporarily unavailable.',true);return;}
 const {data}=await sb.auth.getUser();
 currentUser=data?.user||null;
 show(currentUser?'existingAccount':'newAccount');
}
init();
})();