(function(){
'use strict';
// KissedByEvie storefront display. Checkout prices live in checkout-catalog.js.
const FACE_TIME_RULE='FaceTimes are reserved for those who have purchased a bundle or got VIP. VIP members only Friday-Sunday.';
const sections=[
  {id:'Bundles',title:'Bundles',jump:'Bundles'},
  {id:'Customs',title:'Customs',jump:'Customs'},
  {id:'FaceTime',title:'FaceTime',jump:'FaceTime'},
  {id:'VIP',title:'VIP',jump:'VIP'}
];
const products=[
  {section:'Bundles',name:'10 pics/vids',price:10,tier:'light',image:'/assets/photos/evie-gallery-04.jpg',
   description:'Ten pics and vids. Just a taste.'},
  {section:'Bundles',name:'20 pics/vids',price:20,tier:'mid',image:'/assets/photos/evie-menu-03.jpg',
   description:'a little more.'},
  {section:'Bundles',name:'50 pics/vids',price:50,tier:'mid',image:'/assets/photos/evie-menu-02.jpg',
   lock:'/assets/photos/evie-bundle-lock-2.webp',
   description:'Fifty pics and vids — full videos, mostly videos.'},
  {section:'Bundles',name:'B/G Dropbox',price:35,tier:'light',image:'/assets/photos/evie-gallery-06.jpg',
   description:'B/G Dropbox with 17+ files.'},
  {section:'Bundles',name:'Deluxe Dropbox (900+ vault)',price:75,salePrice:55,wasPrice:75,group:'vault',todayOnly:true,tier:'hero',mark:'Best value',image:'/assets/photos/evie-lace-1.webp',alt:'Evie in a white lace top on a leopard blanket',lock:'/assets/photos/evie-bundle-lock.webp',
   description:'The whole vault. 900+ pics and videos. One payment, lifetime access. Live pics/videos thrown in if you pay today.',
   note:'One Dropbox per order.',bagName:'Deluxe Dropbox Today Promo'},
  {section:'Bundles',name:'Deluxe Dropbox Today Promo',price:55,group:'vault',promoOnly:true,
   description:'Same 900+ vault, today’s price + live pics/videos if you pay today.'},
  {section:'Bundles',name:'EVIE’s Picks',price:35,tier:'light',image:'/assets/photos/evie-gallery-08.jpg',
   description:'EVIE’s Picks — 20+ files.'},
  {section:'Bundles',name:'Video Dick Rate',price:35,tier:'light',image:'/assets/photos/evie-gallery-10.jpg',
   description:'Video dick rate, 30 secs + teasers.'},
  {section:'Customs',name:'Custom 1-min Video',price:75,priceDisplay:'from $75',tier:'mid',image:'/assets/photos/evie-gallery-13.jpg',
   description:'Starting at $75. One minute, your idea. Subject to discount or extra charges.'},
  {section:'FaceTime',name:'FaceTimes',price:85,priceDisplay:'$85',tier:'hero',mark:'Clients only',image:'/assets/photos/evie-gallery-21.webp',
   description:'FaceTime, $85 for 10 minutes. Clients only.',
   rule:FACE_TIME_RULE},
  {section:'FaceTime',name:'Live Snap sessions',price:40,priceDisplay:'from $40',tier:'mid',image:'/assets/photos/evie-menu-04.jpg',
   description:'Live Snap sessions from $40.'},
  {section:'FaceTime',name:'Sexting · 10 Minutes',price:55,unit:'text only',tier:'mid',image:'/assets/photos/evie-menu-05.jpg',
   description:'Sexting starting at $55 for 10 mins.'},
  {section:'VIP',name:'VIP 1 Month',price:150,group:'membership',tier:'hero',mark:'Membership',image:'/assets/photos/evie-lace-2.webp',alt:'Evie lying down in pink lace',
   description:'One month. Priority messages, casual FaceTimes, and me actually replying. Renews at $60/month.',
   features:['One month of VIP','The 900+ vault','Priority messages and calls','Renews at $60/month'],
   rule:FACE_TIME_RULE},
  {section:'VIP',name:'VIP 3 Months',price:300,group:'membership',tier:'hero',mark:'Best value',image:'/assets/photos/evie-featured-02.jpg',
   description:'Three months for $300, then $60/month.',
   features:['Three months of VIP','The 900+ vault','Priority messages and calls','Then $60/month'],
   rule:FACE_TIME_RULE},
  {section:'VIP',name:'1 Month GFE',price:70,group:'membership',tier:'hero',image:'/assets/photos/evie-gallery-18.webp',
   description:'1 Month GFE. Priority replies, daily content, casual calls.',
   features:['Daily Snaps and clips','Priority replies','Casual calls only'],
   note:'This is not full VIP and does not include the vault.'}
];
const notes={
  Bundles:['Every delivery also comes with your free OnlyFans link.'],
  Customs:['Customs starting at $75, subject to discount or extra charges. Give me a real idea and I’ll get into it. Nothing starts until I agree.'],
  FaceTime:[FACE_TIME_RULE,'Live things get scheduled with me. I confirm the time before you pay. Don’t send money for a live without a confirmed time.'],
  VIP:['1 Month is $150. Renews at $60/month.',FACE_TIME_RULE]
};
const root=document.getElementById('boutiqueCatalog');
if(!root)return;

function el(tag,cls,value){
  const node=document.createElement(tag);
  if(cls)node.className=cls;
  if(value!=null)node.textContent=value;
  return node;
}
function iconFile(name){
  const pack={
    '10 pics/vids':'ten-pics-vids',
    '20 pics/vids':'twenty-pics-vids',
    '50 pics/vids':'fifty-pics-vids',
    'Deluxe Dropbox (900+ vault)':'deluxe-vault',
    'Deluxe Dropbox Today Promo':'deluxe-vault',
    'B/G Dropbox':'bg-folder',
    'Video Dick Rate':'dick-rating',
    'Custom 1-min Video':'custom-one-minute',
    'VIP 1 Month':'vip-one-month'
  };
  if(pack[name])return {src:'/assets/evie/product-tiles/svg/'+pack[name]+'.svg',pack:true};
  const map={
    'EVIE’s Picks':'spark',
    'FaceTimes':'phone',
    'Live Snap sessions':'phone',
    'Sexting · 10 Minutes':'chat',
    'VIP 3 Months':'crown-platinum',
    '1 Month GFE':'heart'
  };
  return {src:'/assets/icons/'+(map[name]||'spark')+'.svg',pack:false};
}
function menuAction(p){
  const quote=window.EVIE_SALE&&window.EVIE_SALE.quote(p.name);
  const price=quote?quote.price:(Number.isFinite(p.salePrice)?p.salePrice:p.price);
  const display=p.priceDisplay||('$'+price);
  const request=p.section==='Customs'||(p.name&&/custom/i.test(p.name));
  return {label:(request?'Request · ':'Add · ')+display,variant:'btn-primary'};
}
function appendTeaser(card, p){
  if(!p.image)return;
  const wrap=el('div','card-teaser');
  const img=el('img','card-teaser-img');
  img.src=p.image;img.alt=p.alt||'';img.loading='lazy';img.decoding='async';
  img.width=800;img.height=1000;
  wrap.append(img);
  if(p.tier==='hero'&&p.mark)wrap.append(el('span','tier-badge',p.mark));
  card.append(wrap);
}
function appendLock(card, src){
  const wrap=el('div','card-lock');
  const img=el('img','card-lock-img');
  img.src=src;
  img.alt='Blurred locked preview. Unlock in my bundles.';
  img.width=960;img.height=540;img.loading='lazy';img.decoding='async';
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  svg.classList.add('card-lock-icon');
  const shackle=document.createElementNS('http://www.w3.org/2000/svg','path');
  shackle.setAttribute('d','M8 11V8a4 4 0 0 1 8 0v3');
  shackle.setAttribute('fill','none');
  shackle.setAttribute('stroke','currentColor');
  shackle.setAttribute('stroke-width','1.8');
  const box=document.createElementNS('http://www.w3.org/2000/svg','rect');
  box.setAttribute('x','5');box.setAttribute('y','11');
  box.setAttribute('width','14');box.setAttribute('height','9');box.setAttribute('rx','1.5');
  box.setAttribute('fill','none');box.setAttribute('stroke','currentColor');box.setAttribute('stroke-width','1.8');
  const hole=document.createElementNS('http://www.w3.org/2000/svg','circle');
  hole.setAttribute('cx','12');hole.setAttribute('cy','15.5');hole.setAttribute('r','1.2');
  hole.setAttribute('fill','currentColor');
  svg.append(shackle,box,hole);
  const line=el('p','card-lock-line');
  line.append(svg,document.createTextNode('Unlock in my bundles'));
  wrap.append(img,line);
  card.append(wrap);
}
function buildCard(p, section){
  const card=el('article','product-card menu-v2-card card-calm tier-'+(p.tier||'mid'));
  appendTeaser(card,p);
  if(p.lock)appendLock(card,p.lock);
  if(p.todayOnly||p.salePrice===55){
    card.append(el('p','today-only-banner','Today only: $55 (was $75) + live pics/videos if you pay today'));
  }
  const art=iconFile(p.name);
  const top=el('div','menu-card-top');
  const icon=el('div','menu-card-icon'+(art.pack?' is-pack-tile':''));
  const iconImg=el('img');
  iconImg.src=art.src;
  iconImg.alt='';
  iconImg.width=art.pack?96:36;
  iconImg.height=art.pack?96:36;
  iconImg.decoding='async';
  iconImg.loading='lazy';
  icon.append(iconImg);
  const info=el('div','menu-v2-info');
  info.append(el('h3','card-label',p.name));
  if(p.unit)info.append(el('p','menu-v2-unit',p.unit));
  info.append(el('p','menu-v2-desc',p.description));
  if(p.features&&p.features.length){
    const list=el('ul','menu-v2-features');
    p.features.forEach(item=>list.append(el('li','',item)));
    info.append(list);
  }
  if(p.note)info.append(el('p','menu-v2-fine',p.note));
  if(p.rule)info.append(el('p','menu-v2-rule',p.rule));

  const quote=window.EVIE_SALE&&window.EVIE_SALE.quote(p.name);
  const onSale=quote?quote.onSale:Number.isFinite(p.salePrice);
  const effectivePrice=quote?quote.price:(onSale?p.salePrice:p.price);
  const wasPrice=quote&&quote.onSale?quote.list:p.wasPrice;
  const cta=menuAction(p);
  const action=el('button','offer-btn add-product btn '+cta.variant);
  action.type='button';
  action.dataset.name=p.bagName||p.name;
  action.dataset.price=String(effectivePrice);
  action.dataset.cta=cta.label;
  if(p.group)action.dataset.exclusive=p.group;
  if(wasPrice)action.dataset.listPrice=String(wasPrice);
  action.append(el('span','menu-v2-add-label',cta.label));
  action.setAttribute('aria-label',cta.label+': '+(p.bagName||p.name)+'. Adds to your bag for review.');

  const checkoutItemIds={
    '10 pics/vids':'bundle10','20 pics/vids':'bundle20','50 pics/vids':'bundle50',
    'Deluxe Dropbox (900+ vault)':'deluxe55','Deluxe Dropbox Today Promo':'deluxe55',
    'B/G Dropbox':'bg','EVIE’s Picks':'picks','Video Dick Rate':'dickrate',
    'Custom 1-min Video':'custom1',
    'VIP 1 Month':'vip1','VIP 3 Months':'vip3'
  };
  const sku=checkoutItemIds[p.bagName||p.name]||checkoutItemIds[p.name];
  if(sku)action.dataset.sku=sku;

  const actions=el('div','menu-actions');
  actions.append(action);
  const buy=el('div','menu-v2-buy');
  const priceRow=el('div','price-stack');
  if(onSale&&wasPrice){
    const was=el('s','offer-was','$'+wasPrice);
    priceRow.append(was);
  }
  priceRow.append(el('strong','offer-price',p.priceDisplay||('$'+effectivePrice)));
  buy.append(priceRow,actions);
  top.append(icon,info);
  card.append(top,buy);
  return card;
}

const jump=el('nav','menu-category-controls');
const jumpList=el('div','menu-jump');
jumpList.setAttribute('role','navigation');
jumpList.setAttribute('aria-label','Menu sections');
sections.forEach(function(sec){
  const a=el('a','menu-jump-chip',sec.jump);
  a.href='#menu-'+sec.id.toLowerCase();
  jumpList.append(a);
});
jump.append(jumpList);
const onlyfans=el('a','onlyfans-quiet');
onlyfans.href='https://onlyfans.com/kissedbyevie';
onlyfans.target='_blank';onlyfans.rel='noopener noreferrer';
onlyfans.setAttribute('aria-label','Open the OnlyFans free trial for Kissed by Evie in a new tab');
const onlyfansIcon=el('img','onlyfans-brand-icon');
onlyfansIcon.src='/assets/brand/onlyfans-mark.webp';onlyfansIcon.alt='';onlyfansIcon.width=26;onlyfansIcon.height=26;
onlyfans.append(onlyfansIcon,el('span','','Free OnlyFans trial'));
jump.append(onlyfans);
root.append(jump);

sections.forEach(function(sec){
  const panel=el('section','menu-section');
  panel.id='menu-'+sec.id.toLowerCase();
  panel.append(el('h3','menu-section-title',sec.title));
  const list=notes[sec.id]||[];
  if(list.length){
    const note=el('div','menu-section-notes');
    list.forEach(s=>note.append(el('p','',s)));
    panel.append(note);
  }
  const grid=el('div','menu-calm-grid');
  if(sec.id==='Bundles'&&window.EVIE_SALE&&window.EVIE_SALE.active()){
    panel.append(el('p','bundle-sale-line',window.EVIE_SALE.LABEL));
  }
  const rank={hero:0,mid:1,light:2};
  products.filter(p=>p.section===sec.id && !p.promoOnly).slice().sort(function(a,b){
    const ar=Object.prototype.hasOwnProperty.call(rank,a.tier)?rank[a.tier]:1;
    const br=Object.prototype.hasOwnProperty.call(rank,b.tier)?rank[b.tier]:1;
    return ar-br;
  }).forEach(p=>grid.append(buildCard(p,sec.id)));
  panel.append(grid);
  root.append(panel);
});
})();
