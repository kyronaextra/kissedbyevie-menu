(function(){
'use strict';
const $=id=>document.getElementById(id),url=window.EVIE_SUPABASE_URL,key=window.EVIE_SUPABASE_PUBLISHABLE_KEY,sdk=window.supabase;
const sb=sdk&&url&&key?sdk.createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,storageKey:'ns-admin-invites'}}):null;
let invite='',busy=false;
function feedback(text,bad=false){$('status').textContent=text;$('status').hidden=false;$('status').style.borderColor=bad?'#f17692':'#5eaa9c';}
function message(error){const value=String(error?.message||'Please try again.');return value.length>200?'Unable to complete this action.':value;}
function loggedIn(value){$('loginPanel').hidden=value;$('studioPanel').hidden=!value;}
async function ownerSession(){
 if(!sb)throw Error('Authentication is unavailable.');
 const {data,error}=await sb.auth.getUser();
 if(error||!data?.user||data.user.app_metadata?.evie_admin!==true)throw Error('This studio requires an approved administrator account.');
 return data.user;
}
async function issue(handle,chatId){
 await ownerSession();
 const {data,error}=await sb.auth.getSession();
 if(error||!data?.session?.access_token)throw Error('Please sign in again.');
 const response=await fetch(url+'/functions/v1/ns-model-invite',{
  method:'POST',cache:'no-store',
  headers:{'content-type':'application/json',apikey:key,'authorization':'Bearer '+data.session.access_token},
  body:JSON.stringify({action:'issue',workspace_slug:'kissedbyevie',telegram_handle:handle,telegram_chat_id:chatId||null})
 });
 const payload=await response.json().catch(()=>({}));
 if(!response.ok)throw Error(payload?.error||'Could not create an invitation.');
 if(payload.status!=='issued'||typeof payload.invite_url!=='string')throw Error('Unexpected response.');
 return payload;
}
$('adminLogin').addEventListener('submit',async event=>{
 event.preventDefault();if(!sb||busy)return;busy=true;$('adminLoginButton').disabled=true;
 try{
  const f=new FormData(event.currentTarget),email=String(f.get('email')||'').trim(),password=String(f.get('password')||'');
  const {error}=await sb.auth.signInWithPassword({email,password});if(error)throw error;
  await ownerSession();loggedIn(true);feedback('Signed in. Review the Telegram applicant before approving.');
 }catch(error){feedback(message(error),true);await sb?.auth.signOut().catch(()=>{});}
 finally{busy=false;$('adminLoginButton').disabled=false;}
});
$('inviteForm').addEventListener('submit',async event=>{
 event.preventDefault();if(busy)return;busy=true;$('approveButton').disabled=true;
 try{
  const f=new FormData(event.currentTarget),handle=String(f.get('handle')||'').trim().replace(/^@/,''),
   chatId=String(f.get('chatId')||'').trim();
  const result=await issue(handle,chatId);
  invite=result.invite_url;$('inviteLink').textContent=invite;$('inviteResult').hidden=false;
  $('deliveryStatus').textContent=result.delivery_status==='sent'
   ? 'Link sent by the connected Telegram bot.'
   : result.delivery_status==='failed'
    ? 'Automatic Telegram delivery failed. Send the link manually in your chat.'
    : 'Send this link in the applicant’s Telegram chat. A linked bot is not configured for automatic delivery.';
  const share=new URL('https://t.me/share/url');
  share.searchParams.set('url',invite);
  share.searchParams.set('text','Approved! Here is your private model signup link. Please don’t share it.');
  $('sendInvite').href=share.toString();
  feedback('Private invitation created. Send it only to the applicant you approved.');
 }catch(error){feedback(message(error),true);}
 finally{busy=false;$('approveButton').disabled=false;}
});
$('copyInvite').addEventListener('click',async ()=>{
 if(!invite)return;
 try{await navigator.clipboard.writeText(invite);feedback('Private link copied. Paste it into your Telegram conversation.');}
 catch{feedback('Copy is unavailable here. Select the displayed link and copy it.',true);}
});
$('signOut').addEventListener('click',async()=>{
 invite='';$('inviteLink').textContent='';$('inviteResult').hidden=true;
 await sb?.auth.signOut().catch(()=>{});loggedIn(false);feedback('Signed out.');
});
(async ()=>{
 if(!sb){feedback('Supabase is unavailable.',true);return;}
 try{await ownerSession();loggedIn(true);}
 catch{loggedIn(false);}
})();
})();