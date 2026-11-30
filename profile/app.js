(function () {
'use strict';
const $=id=>document.getElementById(id), core=window.NSJoinCore, sdk=window.supabase;
const sb=(sdk&&window.EVIE_SUPABASE_URL&&window.EVIE_SUPABASE_PUBLISHABLE_KEY)
 ? sdk.createClient(window.EVIE_SUPABASE_URL,window.EVIE_SUPABASE_PUBLISHABLE_KEY,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true,storageKey:'evie-member-auth'}}):null;
let user=null,profile=null,saving=false;
const temporaryUrls=[];
const themes=['afterdark','subzero','velvet','chrome'];
function feedback(value,bad){$('status').textContent=value;$('status').hidden=false;$('status').style.borderColor=bad?'#f17692':'#5eaa9c';}
function errorText(error){const v=String(error?.message||'Could not save changes.');return v.length>200?'Unable to complete that request.':v;}
function randomName(user){return 'user_'+user.id.replace(/-/g,'').slice(0,12);}
function websiteValue(raw){
 const value=String(raw||'').trim();
 if(!value)return null;
 let url;
 try{url=new URL(value);}catch{throw Error('Enter a full website link starting with https://.');}
 if(url.protocol!=='https:'||!url.hostname.includes('.')||url.username||url.password||url.hostname==='localhost'||value.length>300)throw Error('Enter an https:// link to a public website.');
 return url.toString();
}
function preview(){
 $('namePreview').textContent=$('displayName').value.trim()||$('username').value.trim()||'Your name';
 $('usernamePreview').textContent='@'+($('username').value.trim()||'username');
 $('bioPreview').textContent=$('bio').value.trim()||'Your space. Your words.';
 $('previewCard').className='preview-card theme-'+(themes.includes($('theme').value)?$('theme').value:'afterdark');
 let validUrl=null;try{validUrl=websiteValue($('website').value);}catch{}
 $('websitePreview').hidden=!validUrl;
 if(validUrl)$('websitePreview').href=validUrl;
}
async function ensureProfile(user){
 const {data,error}=await sb.from('ns_profiles').select('*').eq('user_id',user.id).maybeSingle();
 if(error)throw error;
 if(data)return data;
 // Public signup cannot self-declare a model role. Only server-approved invites can upgrade it.
 const role='client';
 let name;try{name=core.normalizeUsername(user.user_metadata?.ns_requested_username);}catch{name=randomName(user);}
 const item={user_id:user.id,username:name,account_type:role,display_name:name,is_public:false,moderation_status:'pending'};
 let {data:created,error:insertError}=await sb.from('ns_profiles').insert(item).select('*').single();
 if(insertError?.code==='23505'){
  item.username=randomName(user);item.display_name=item.username;
  ({data:created,error:insertError}=await sb.from('ns_profiles').insert(item).select('*').single());
 }
 if(insertError)throw insertError;
 if(role==='model'){
  const {error:applicationError}=await sb.from('ns_creator_applications').insert({user_id:user.id,review_status:'pending'});
  if(applicationError&&applicationError.code!=='23505')console.warn('Creator review request not submitted.');
 }
 return created;
}
async function signedImage(path,target){
 if(!path)return;
 const {data,error}=await sb.storage.from('ns-profile-media').createSignedUrl(path,180);
 if(error||!data?.signedUrl)return;
 target.style.backgroundImage='url('+JSON.stringify(data.signedUrl)+')';
 if(target.id==='avatarPreview')target.textContent='';
}
async function start(){
 if(!sb){$('loading').textContent='Account service is temporarily unavailable.';return;}
 const {data:{user:currentUser},error}=await sb.auth.getUser();
 if(error||!currentUser){location.replace('/join/');return;}
 user=currentUser;
 try{profile=await ensureProfile(user);}catch(e){$('loading').textContent=errorText(e);return;}
 $('profileShell').hidden=false;$('loading').hidden=true;
 $('username').value=profile.username;
 $('displayName').value=profile.display_name||'';
 $('bio').value=profile.bio||'';
 $('website').value=profile.website_url||'';
 $('theme').value=themes.includes(profile.theme_key)?profile.theme_key:'afterdark';
 const isModel=profile.account_type==='model';
 $('greeting').textContent=isModel?'Your model page':'Your account';
 $('roleNote').textContent=isModel?'Style your page now. Creator tools need approval.':'You’re in. Customize anytime, or just browse.';
 $('profileStatus').textContent=profile.moderation_status==='approved'&&profile.is_public?'Public profile':'Private / awaiting review';
 preview();
 await Promise.all([signedImage(profile.avatar_path,$('avatarPreview')),signedImage(profile.cover_path,$('coverPreview'))]);
}
for(const id of ['username','displayName','bio','website','theme'])$(id).addEventListener('input',preview);
async function uploadPhoto(file,kind){
 if(!core.allowedImage(file))throw Error('Choose a JPG, PNG or WebP image under 5MB.');
 const image=await createImageBitmap(file);
 const limit=kind==='avatar'?512:1280,scale=Math.min(1,limit/Math.max(image.width,image.height));
 const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(image.width*scale));canvas.height=Math.max(1,Math.round(image.height*scale));
 const ctx=canvas.getContext('2d',{alpha:false});if(!ctx)throw Error('Image editing unavailable.');
 ctx.drawImage(image,0,0,canvas.width,canvas.height);image.close();
 const data=await new Promise(resolve=>canvas.toBlob(resolve,'image/webp',0.82));
 canvas.width=0;canvas.height=0;
 if(!data||data.size>5*1024*1024)throw Error('Could not compress that photo.');
 const column=kind==='avatar'?'avatar_path':'cover_path';
 const path=user.id+'/'+kind+'/'+crypto.randomUUID()+'.webp';
 const {error}=await sb.storage.from('ns-profile-media').upload(path,data,{contentType:'image/webp',upsert:false,cacheControl:'3600'});
 if(error)throw error;
 const {error:saveError}=await sb.from('ns_profiles').update({[column]:path,is_public:false,moderation_status:'pending'}).eq('user_id',user.id);
 if(saveError)throw saveError;
 profile[column]=path;
 const target=$(kind==='avatar'?'avatarPreview':'coverPreview'),blobUrl=URL.createObjectURL(data);temporaryUrls.push(blobUrl);
 target.style.backgroundImage='url('+JSON.stringify(blobUrl)+')';if(kind==='avatar')target.textContent='';
 $('profileStatus').textContent='Private / awaiting review';feedback('Photo saved to your private profile.');
}
for(const kind of ['avatar','cover'])$(kind+'File').addEventListener('change',async e=>{
 const file=e.target.files?.[0];if(!file||!user)return;
 e.target.disabled=true;feedback('Uploading your image…');
 try{await uploadPhoto(file,kind);}catch(error){feedback(errorText(error),true);}
 finally{e.target.disabled=false;e.target.value='';}
});
$('profileForm').addEventListener('submit',async event=>{
 event.preventDefault();if(!user||saving)return;
 saving=true;$('saveProfile').disabled=true;
 try{
  const username=core.normalizeUsername($('username').value),bio=core.validateBio($('bio').value),website=websiteValue($('website').value);
  const values={username,display_name:$('displayName').value.trim().slice(0,80),bio,website_url:website,theme_key:themes.includes($('theme').value)?$('theme').value:'afterdark',is_public:false,moderation_status:'pending'};
  const {error}=await sb.from('ns_profiles').update(values).eq('user_id',user.id);
  if(error){if(error.code==='23505')throw Error('That username is taken.');throw error;}
  $('profileStatus').textContent='Private / awaiting review';feedback('Saved. Your profile stays private until approved.');
 }catch(error){feedback(errorText(error),true);}
 finally{saving=false;$('saveProfile').disabled=false;}
});
$('logout').addEventListener('click',async()=>{if(sb)await sb.auth.signOut();location.assign('/join/');});
window.addEventListener('pagehide',()=>temporaryUrls.forEach(URL.revokeObjectURL));
start();
})();