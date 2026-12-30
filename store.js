// 排行榜和留言的儲存介面。換地方存只要改 STORE.use，遊戲本體不用動。
// use：'auto' 自動選、'claude' Claude 內建雲端、'supabase'、'local' 只存這支手機
// 注意：放在 claude.ai 上的網頁不能連外部網站，所以 'supabase' 要把遊戲放到自己的網站才有用。
const STORE={use:'supabase',site:'',supabase:{url:'https://nigaalpctepsyxmpswef.supabase.co',key:'sb_publishable_zRL7nosnyMveLQEVzjTweg_uoy8aio4'}}; // key 只能放 publishable（公開）金鑰，不能放 service_role

// 每個儲存方式都給同一組功能，連不上就回傳 null：
//   submit(score)  score={tier,t,k,hero,won,at}
//   rename(nickname)、post({id,text,createdAt})、remove(id)、refresh()
//   progress(f)  讀出雲端進度交給 f，f 回傳要存的新內容，回傳 null 就不寫
//   有新資料就呼叫 emit({scores:[...],msgs:[...]})；每筆帶 ownerId、nickname，self 表示是不是本人的資料
const TIERS=['norm','hard','hell'];
const better=(a,b)=>!b||a.t>b.t||a.t==b.t&&a.k>b.k;

const ADAPTERS={
async claude(me,emit,fail){
 if(!self.claude?.use)return null;
 const[db,user]=await Promise.all([claude.use('db'),claude.use('user')]);if(!db)return null;
 const uid=await user?.id(),S=db.collection('scores'),N=db.collection('notes');let sc=null,no=null,line=Promise.resolve();
 // 每個人一份文件，規則只讓本人寫自己的那份
 const push=()=>{if(!sc||!no)return;const scores=[],msgs=[];
  for(const d of sc.docs){const v=d.data();for(const tier of TIERS)if(v[tier])scores.push({...v[tier],tier,ownerId:v.ownerId,nickname:v.nickname,self:d.id===uid})}
  for(const d of no.docs){const v=d.data();for(const m of Array.isArray(v.list)?v.list:[])msgs.push({...m,ownerId:v.ownerId,nickname:v.nickname,self:d.id===uid})}
  emit({scores,msgs})};
 const mine=async ref=>{const s=await ref.get();if(s.metadata?.fromCache)throw{code:'unavailable'};return s.exists?structuredClone(s.data()):null};
 const write=(C,f)=>line=line.catch(()=>{}).then(async()=>{if(!uid)throw{code:'readonly'};const ref=C.doc(uid),old=await mine(ref),v=f(old);if(v)await ref.set({...v,ownerId:me().ownerId,nickname:me().nickname})});
 let known=null;if(uid)try{known=await mine(S.doc(uid))||await mine(N.doc(uid))}catch{}
 S.onSnapshot(q=>{sc=q;push()},fail);N.onSnapshot(q=>{no=q;push()},fail);
 return{name:'claude',shared:true,known,
  submit:s=>write(S,o=>{const{tier,...v}=s;return better(v,o?.[tier])?{...o,[tier]:v}:null}),
  rename:async()=>{await write(S,o=>o);await write(N,o=>o)},
  post:m=>write(N,o=>({list:[...(o?.list||[]).filter(x=>x.id!==m.id),m].slice(-30)})),
  remove:id=>write(N,o=>o&&{list:(o.list||[]).filter(x=>x.id!==id)}),refresh(){},
  // data/users/ 底下只有本人讀得到
  progress:f=>line=line.catch(()=>{}).then(async()=>{if(!uid)throw{code:'readonly'};const ref=db.collection('data/users/'+uid).doc('progress'),v=f(await mine(ref));if(v)await ref.set(v)})}
},
async supabase(me,emit,fail){
 const{url,key}=STORE.supabase;if(!url||!key)return null;
 const api=async(path,body)=>{const r=await fetch(url+'/rest/v1/'+path,{method:body?'POST':'GET',headers:{apikey:key,'Content-Type':'application/json'},body:body&&JSON.stringify(body)});if(!r.ok)throw{code:(await r.json().catch(()=>({}))).message||'unavailable'};return r.status==204?null:r.json().catch(()=>null)};
 const id=()=>({p_owner:me().ownerId,p_key:me().key}),own=x=>x.owner_id===me().ownerId;
 const refresh=async()=>{const[a,b]=await Promise.all([api('ask_scores?select=owner_id,tier,t,k,hero,won,at,ask_players(nickname)&order=t.desc,k.desc&limit=300'),api('ask_messages?select=id,owner_id,body,created_at,ask_players(nickname)&order=created_at.desc&limit=100')]);
  emit({scores:a.map(x=>({tier:x.tier,t:x.t,k:x.k,hero:x.hero,won:x.won,at:Date.parse(x.at),ownerId:x.owner_id,nickname:x.ask_players.nickname,self:own(x)})),msgs:b.map(x=>({id:x.id,text:x.body,createdAt:Date.parse(x.created_at),ownerId:x.owner_id,nickname:x.ask_players.nickname,self:own(x)}))})};
 try{await refresh()}catch{return null}
 const then=async p=>{await p;await refresh()},save=()=>api('rpc/ask_save_player',{...id(),p_nickname:me().nickname}).then(()=>{known=me().ownerId});let known='';const reg=()=>known===me().ownerId?null:save();// 同一次開啟只登記一次
 return{name:'supabase',shared:true,known:null,refresh:()=>refresh().catch(fail),
  submit:async s=>{await reg();await then(api('rpc/ask_submit_score',{...id(),p_tier:s.tier,p_t:s.t,p_k:s.k,p_hero:s.hero,p_won:!!s.won}))},
  rename:()=>then(save()),
  post:async m=>{await reg();await then(api('rpc/ask_add_message',{...id(),p_id:m.id,p_body:m.text}))},
  remove:m=>then(api('rpc/ask_delete_message',{...id(),p_id:m})),
  progress:async f=>{const v=f(await api('rpc/ask_load_progress',id()));if(v){await reg();const{key,...d}=v;await api('rpc/ask_save_progress',{...id(),p_data:d})}}}
},
async local(me,emit){
 const K='ask-to-the-end-v1-wall';let list=[];try{const v=JSON.parse(localStorage.getItem(K));if(Array.isArray(v))list=v}catch{}
 const out=()=>emit({scores:[],msgs:list.map(m=>({...m,ownerId:me().ownerId,nickname:me().nickname,self:true}))}),save=()=>{localStorage.setItem(K,JSON.stringify(list));out()};out();
 return{name:'local',shared:false,known:null,submit:async()=>{},rename:async()=>out(),refresh:out,
  post:async m=>{list=[...list,m].slice(-30);save()},remove:async id=>{list=list.filter(m=>m.id!==id);save()},
  drain(){const l=list;list=[];try{localStorage.removeItem(K)}catch{}return l}}
}};
// 先用手機裡的，接上雲端後自動換過去
self.openStore=async({me,emit,fail,change})=>{
 let live=null;const local=await ADAPTERS.local(me,d=>{if(!live)emit(d)});change(local,true);
 const order=STORE.use=='auto'?['supabase','claude']:STORE.use=='local'?[]:[STORE.use];
 for(const k of order){let first=null;const a=await ADAPTERS[k](me,d=>{if(live)emit(d);else first=d},fail).catch(()=>null);if(a){live=a;await change(a,false,local);if(first)emit(first);return}}
 change(local,false)};
self.better=better;
