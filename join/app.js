(function () {
'use strict';
const $ = id => document.getElementById(id);
const core = window.NSJoinCore, sdk = window.supabase;
const sb = sdk && window.EVIE_SUPABASE_URL && window.EVIE_SUPABASE_PUBLISHABLE_KEY
 ? sdk.createClient(window.EVIE_SUPABASE_URL,window.EVIE_SUPABASE_PUBLISHABLE_KEY,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true,storageKey:'evie-member-auth'}})
 : null;
let role = 'client', working = false;
function show(id) { ['choosePanel','signupPanel','loginPanel'].forEach(x => $(x).hidden = x !== id); $('status').hidden = true; }
function feedback(value,bad) { const e=$('status'); e.textContent=value;e.hidden=false;e.style.borderColor=bad?'#ff719b':'#5eaa9c'; }
function message(error) {const v=String(error?.message||'Please try again.');return v.length>180?'Unable to continue. Please try again.':v;}
function choose(value) {
 role=core.signupRole(value);
 if(role==='guest') { location.href='/menu#boutique';return; }
 $('signupTitle').textContent=role==='model'?'Start your model profile.':'Keep it simple.';
 $('signupDescription').textContent=role==='model'?'Create your login first. Make your page yours right after.':'A free account and a private space. That’s it.';
 show('signupPanel');
}
function fallbackName(user) {return 'user_'+user.id.replace(/-/g,'').slice(0,12);}
async function createProfile(user,requested,type) {
 const {data:existing,error:readError}=await sb.from('ns_profiles').select('user_id').eq('user_id',user.id).maybeSingle();
 if(readError) throw readError;
 if(existing) return;
 let username;try{username=core.normalizeUsername(requested)}catch{username=fallbackName(user);}
 const record={user_id:user.id,username,account_type:type,display_name:username,is_public:false,moderation_status:'pending'};
 let {error}=await sb.from('ns_profiles').insert(record);
 if(error?.code==='23505') {
  username=fallbackName(user); record.username=username;record.display_name=username;
  ({error}=await sb.from('ns_profiles').insert(record));
 }
 if(error)throw error;
 if(type==='model') {
  const result=await sb.from('ns_creator_applications').insert({user_id:user.id,review_status:'pending'});
  if(result.error&&result.error.code!=='23505')console.warn('Creator review request has not been submitted.');
 }
}
document.querySelectorAll('[data-role]').forEach(button=>button.addEventListener('click',()=>choose(button.dataset.role)));
$('backToRoles').addEventListener('click',()=>show('choosePanel'));
$('backFromLogin').addEventListener('click',()=>show('choosePanel'));
$('showLogin').addEventListener('click',()=>show('loginPanel'));
$('signupForm').addEventListener('submit',async e=>{
 e.preventDefault();
 if(working)return;
 if(!sb)return feedback('Account setup is temporarily unavailable.',true);
 const values=new FormData(e.currentTarget);
 if(!values.get('adult'))return feedback('Please confirm you are 18 or older.',true);
 let username,password;
 try {username=core.normalizeUsername(values.get('username'));password=String(values.get('password'));core.validatePassword(password);}
 catch(error){return feedback(message(error),true);}
 const email=String(values.get('email')||'').trim().toLowerCase();
 working=true;$('signupButton').disabled=true;feedback('Creating your account…');
 try {
  const {data,error}=await sb.auth.signUp({email,password,options:{emailRedirectTo:location.origin+'/join/',data:{ns_requested_username:username,ns_requested_role:role}}});
  if(error)throw error;
  if(data.session && data.user){await createProfile(data.user,username,role);location.assign('/profile/');return;}
  feedback('Check your inbox for an email confirmation if required, then sign in. Your profile can be finished afterward.');
  e.currentTarget.reset();
 } catch(error){feedback(message(error),true);}
 finally{working=false;$('signupButton').disabled=false;}
});
$('loginForm').addEventListener('submit',async e=>{
 e.preventDefault();if(working||!sb)return;working=true;
 const button=e.currentTarget.querySelector('button[type=submit]');button.disabled=true;
 const form=new FormData(e.currentTarget);
 try {
  const {error}=await sb.auth.signInWithPassword({email:String(form.get('email')||'').trim(),password:String(form.get('password')||'')});
  if(error)throw error;
  location.assign('/profile/');
 }catch(error){feedback(message(error),true);}
 finally{working=false;button.disabled=false;}
});
async function bootstrap() {
 if(!sb){feedback('Account setup is temporarily unavailable.',true);return;}
 const {data}=await sb.auth.getUser();
 if(data?.user)location.replace('/profile/');
}
bootstrap();
})();