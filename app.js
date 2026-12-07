"use strict";
{
/* ===================== フェーズ定義 ===================== */
const PH=[
 {key:"plan",name:"企画",desc:"狙い・切り口・フック",
  prompt:"あなたはInstagram運用のプロの企画担当です。以下の条件で1投稿分の企画を作ってください。\n\n出力する項目：\n■ 投稿の狙い（保存・シェア・フォローのどれを主に狙うか、その理由）\n■ ターゲットの悩み・状況（2〜3行）\n■ 切り口（類似アカウントと差がつく視点）\n■ 1枚目（冒頭）のフック案を3案、推奨案とその理由\n■ この投稿で伝える要点（3〜5個）",
  rule:()=>"見出しは「■」で始め、各項目は簡潔に。前置きや締めの挨拶は書かない。"},
 {key:"structure",name:"構成",desc:"スライド・シーンの割り振り",
  prompt:"あなたはInstagramの構成作家です。承認済みの企画をもとに、投稿の構成を作ってください。\n\n・企画の推奨フックを冒頭に使う\n・1枚（1シーン）に1メッセージ\n・専門用語は言い換えるか短く補足する\n・最後は保存・フォロー・コメントのいずれかにつなげる",
  rule:n=>n.format==="reel"?"【シーン1】【シーン2】…の行で各シーンを始め、その下に「秒数：」「映像：」「テロップ：」「ナレーション：」の4行を書く。合計30〜60秒。前置きは書かない。"
   :n.format==="single"?"【1枚目】の1ブロックのみ。その下に「見出し：」「本文：」の2行を書く。本文は80字以内。前置きは書かない。"
   :`${n.slides}枚構成。各枚を【1枚目】【2枚目】…の行で始め、その下に「見出し：」「本文：」の2行を書く。1枚目はフック、最終枚はまとめと行動の呼びかけ。本文は1枚60字以内。前置きは書かない。`},
 {key:"caption",name:"キャプション",desc:"投稿本文",
  prompt:"あなたはInstagramのコピーライターです。承認済みの企画と構成をもとに、投稿キャプションを書いてください。\n\n・冒頭2行（125字以内）で続きを読みたくなるフックにする\n・読みやすいよう適度に改行し、絵文字は0〜5個に抑える\n・画像にない補足や体験談的な一言を入れる\n・最後に保存やコメントを促す一文を入れる\n・誇大表現や効果を断定する表現は避ける",
  rule:()=>"キャプション本文のみを出力。2,200字以内。ハッシュタグ・前置き・解説は書かない。"},
 {key:"hashtags",name:"ハッシュタグ",desc:"15〜20個",
  prompt:"あなたはInstagramのハッシュタグ選定担当です。承認済みの内容に合うハッシュタグを選んでください。\n\n・投稿内容に直接関係するものだけ\n・投稿数の多いビッグタグ、中規模のミドルタグ、ニッチなスモールタグを混ぜる\n・補足に独自タグがあれば必ず含める",
  rule:()=>"ハッシュタグのみを半角スペース区切りで出力。15〜20個、すべて#で始める。説明は書かない。"},
 {key:"visual",name:"画像指示",desc:"デザイナー・Canva向け指示書",
  prompt:"あなたはInstagram投稿のアートディレクターです。承認済みの構成に合わせて、デザイナーやCanvaで制作するための画像指示書を作ってください。\n\n・全体のトーン（配色・書体の雰囲気・余白）\n・各枚のレイアウト、文字の配置と強弱、使う写真やイラストの内容\n・1枚目はフィードで指が止まる工夫を具体的に",
  rule:n=>`最初に「■ 全体トーン」として配色3色を#RRGGBB形式（背景色→文字色→強調色の順）で、続けて書体の雰囲気と余白を書く。その後、構成と同じ【…】の見出しごとに指示を書く。画像サイズは${n.format==="reel"?"1080×1920px":"1080×1350px"}。前置きは書かない。`}
];
const FORMAT={carousel:"カルーセル",single:"単体画像",reel:"リール"};
const ENG={claude:"Claude",gemini:"Gemini"};
const TONES=["親しみやすく、やさしい","専門的で信頼感がある","エモーショナルで共感重視","ポップで明るい","落ち着いて上品"];
const ST={locked:["待機中","mut"],empty:["未生成","mut"],generating:["生成中","run"],review:["確認待ち","acc"],approved:["承認済み","ok"],stale:["要再確認","warn"]};
const CHIPS=["もっと短く","具体例を増やして","語り口をやわらかく","専門性を上げて","ターゲットにもっと寄せて"];
const SAMPLE={theme:"朝5分でできる自己肯定感の上げ方",account:"@kokoro_lab／心理学",target:"仕事で自信をなくしがちな20代後半の会社員",format:"carousel",slides:"8",tone:TONES[0],notes:"断定的な表現は避ける。独自タグ #ココロラボ を入れる"};
const GAS_RE=/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/;
const CID_RE=/^[\w-]+\.apps\.googleusercontent\.com$/;
const BRIDGE_RE=/^http:\/\/(127\.0\.0\.1|localhost):\d{2,5}$/;

/* ===================== 小道具 ===================== */
const $=s=>document.querySelector(s);
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const now=()=>Date.now();
const pad=n=>String(n).padStart(2,"0");
const fmt=t=>{if(!t)return"";const d=new Date(t);return `${d.getMonth()+1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`};
const LS={get(k){try{return JSON.parse(localStorage.getItem(k))}catch(e){return null}},set(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}},del(k){try{localStorage.removeItem(k)}catch(e){}}};
const clone=o=>JSON.parse(JSON.stringify(o));

/* ===================== 接続設定 ===================== */
function conf(){const c=window.APP_CONFIG||{},l=LS.get("igp-config")||{};const b=String(l.bridgeUrl||c.bridgeUrl||"http://127.0.0.1:8787").trim().replace(/\/$/,"");return{gasUrl:String(l.gasUrl||c.gasUrl||"").trim(),clientId:String(l.clientId||c.googleClientId||"").trim(),bridgeUrl:BRIDGE_RE.test(b)?b:"http://127.0.0.1:8787"}}
const CONF=conf();
const configured=GAS_RE.test(CONF.gasUrl)&&CID_RE.test(CONF.clientId);

/* ===================== 認証（IDトークンはメモリにだけ保持） ===================== */
let idToken=null,me=null,waiters=[],booted=false;
function decodeJwt(t){try{const b=t.split(".")[1].replace(/-/g,"+").replace(/_/g,"/");const bin=atob(b+"===".slice((b.length+3)%4));return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin,c=>c.charCodeAt(0))))}catch(e){return null}}
function showLogin(msg){$("#login").hidden=false;const e=$("#login-err");e.hidden=!msg;e.textContent=msg||"";try{window.google.accounts.id.prompt()}catch(x){}}
function hideLogin(){$("#login").hidden=true}
function needLogin(msg){idToken=null;showLogin(msg);return new Promise(r=>waiters.push(r))}
async function onCredential(r){const p=decodeJwt(r.credential);if(!p){showLogin("ログインに失敗しました。もう一度お試しください。");return}
 idToken=r.credential;me={email:String(p.email||""),exp:Number(p.exp)||0};
 try{const d=await call("ping");me.email=d.email;$("#me").textContent=d.email;$("#logout").hidden=false;hideLogin();const w=waiters;waiters=[];w.forEach(f=>f());if(!booted){booted=true;boot()}}
 catch(e){idToken=null;showLogin(e.message||"ログインを確認できませんでした。")}}
function initGoogle(){let tries=0;const t=setInterval(()=>{tries++;const g=window.google&&window.google.accounts&&window.google.accounts.id;
 if(g){clearInterval(t);g.initialize({client_id:CONF.clientId,callback:onCredential,auto_select:true,cancel_on_tap_outside:false,use_fedcm_for_prompt:true});g.renderButton($("#gbtn"),{theme:"outline",size:"large",text:"signin_with",shape:"rectangular",locale:"ja",width:260});g.prompt()}
 else if(tries>50){clearInterval(t);showLogin("Googleログインを読み込めませんでした。通信環境や広告ブロッカーの設定をご確認ください。")}},200)}
$("#logout").addEventListener("click",()=>{idToken=null;me=null;try{window.google.accounts.id.disableAutoSelect()}catch(e){}$("#me").textContent="";$("#logout").hidden=true;showLogin("ログアウトしました。")});

/* ===================== GAS 呼び出し ===================== */
async function call(action,payload,opt){
 const res=await fetch(CONF.gasUrl,{method:"POST",headers:{"Content-Type":"text/plain;charset=utf-8"},body:JSON.stringify(Object.assign({action,idToken},payload||{})),signal:opt&&opt.signal,redirect:"follow",credentials:"omit"}).catch(e=>{if(e&&e.name==="AbortError")throw e;throw{code:"network",message:"サーバーに接続できませんでした。通信環境と接続設定をご確認ください。"}});
 let j=null;try{j=await res.json()}catch(e){}
 if(!j||typeof j!=="object")throw{code:"network",message:"サーバーの応答を読み取れませんでした。GASのデプロイ設定をご確認ください。"};
 if(!j.ok)throw j.error||{code:"internal",message:"エラーが発生しました。"};
 return j.data}
async function api(action,payload,opt){
 if(!idToken||!me||me.exp*1000<now()+60000)await needLogin("ログインの有効期限が切れました。もう一度ログインしてください。");
 try{return await call(action,payload,opt)}
 catch(e){if(e&&e.code==="auth"){await needLogin(e.message);return call(action,payload,opt)}throw e}}


/* ===================== PCの中継（Claude Code）呼び出し ===================== */
let bridgeOk=null,engines={claude:false,gemini:false};
function setBridge(ok,eng){bridgeOk=ok;if(eng)engines={claude:!!eng.claude,gemini:!!eng.gemini};const e=$("#bridge-st");const names=Object.keys(ENG).filter(k=>engines[k]).map(k=>ENG[k]).join("・");e.textContent=ok?`PC接続中（${names||"CLIなし"}）`:"PC未接続";e.className="st "+(ok?"ok":"warn");renderEngineNote()}
async function checkBridge(){try{const r=await fetch(CONF.bridgeUrl+"/health",{cache:"no-store",credentials:"omit",signal:AbortSignal.timeout(3000)});const j=await r.json();setBridge(!!(j&&j.ok),j&&j.data&&j.data.engines)}catch(e){setBridge(false)}return bridgeOk}
function renderEngineNote(){const n=$("#eng-note");if(!n||!post)return;const k=post.input.engine;n.className="note";if(bridgeOk&&!engines[k]){n.className="note err";n.textContent=k==="gemini"?"このPCに Antigravity CLI（agy）が見つかりません。READMEの手順でインストールしてください。":"このPCに Claude Code（claude）が見つかりません。READMEの手順でインストールしてください。"}else n.textContent=k==="gemini"?"Google AI Pro の利用枠で、PCの Antigravity CLI が生成します。":"Claude Pro の利用枠で、PCの Claude Code が生成します。"}
async function bridge(input,signal,engine){
 let res;
 try{res=await fetch(CONF.bridgeUrl+"/generate",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({input,engine}),signal,credentials:"omit",cache:"no-store"})}
 catch(e){if(e&&e.name==="AbortError")throw e;setBridge(false);throw{code:"bridge",message:"PCの中継に接続できません。PCで start-bridge.cmd を起動してから、もう一度お試しください。"}}
 let j=null;try{j=await res.json()}catch(e){}
 setBridge(true);
 if(!j||!j.ok)throw (j&&j.error)||{code:"bridge",message:"中継から不正な応答が返りました。"};
 return j.data}

/* ===================== 状態 ===================== */
let loaded=false,dirty=false,busy=null,ctrl=null,timer=null;
let summaries=[],settings={prompts:{}},post=null;
const fb={},openSet=new Set();

function defaultEngine(){const e=LS.get("igp-engine");return ENG[e]?e:"claude"}
function newPost(sample){const p={id:"p-"+now().toString(36)+Math.random().toString(36).slice(2,8),createdAt:now(),updatedAt:now(),input:Object.assign(sample?{...SAMPLE}:{theme:"",account:"",target:"",format:"carousel",slides:"8",tone:TONES[0],notes:""},{engine:defaultEngine()}),phases:{},prompts:{}};PH.forEach(f=>p.phases[f.key]={status:"empty",text:"",versions:[]});return p}
function norm(p){p.input=Object.assign({theme:"",account:"",target:"",format:"carousel",slides:"8",tone:TONES[0],notes:"",engine:"claude"},p.input||{});if(!ENG[p.input.engine])p.input.engine="claude";p.phases=p.phases||{};
 PH.forEach(f=>{const x=p.phases[f.key]||{};const okS=["empty","review","approved","stale"].includes(x.status);p.phases[f.key]={status:okS?x.status:(x.text?"review":"empty"),text:String(x.text||""),versions:Array.isArray(x.versions)?x.versions:[]}});p.prompts=p.prompts||{};return p}

/* ===================== 保存 ===================== */
let saveTimer=null,saving=false,again=false;
function setSave(s){const e=$("#save-st");const m={ok:["保存済み · "+fmt(now()),"ok"],saving:["保存中…","run"],err:["保存できませんでした","err"],none:["未保存","mut"]}[s];e.textContent=m[0];e.className="st "+m[1]}
function touch(){dirty=true;post.updatedAt=now();const s={id:post.id,title:post.input.theme||"無題の投稿",format:post.input.format,approved:PH.filter((f,i)=>P(i).status==="approved").length,updatedAt:post.updatedAt};
 const i=summaries.findIndex(x=>x.id===post.id);if(i<0)summaries.unshift(s);else summaries[i]=s;
 LS.set("igp-draft",post);clearTimeout(saveTimer);setSave("saving");saveTimer=setTimeout(flush,1500);renderCrumb()}
async function flush(){if(!loaded){saveTimer=setTimeout(flush,1500);return}if(saving){again=true;return}saving=true;
 try{await api("save",{post:clone(post)});LS.set("igp-last",post.id);LS.del("igp-draft");setSave("ok")}
 catch(e){setSave("err");toast(e&&e.message?e.message:"保存できませんでした。")}
 saving=false;if(again){again=false;flush()}}
async function saveSettings(){try{settings=await api("saveSettings",{settings:clone(settings)});toast("次回以降の既定プロンプトとして保存しました")}catch(e){toast(e.message||"既定プロンプトを保存できませんでした")}}
async function loadAll(){try{const [l,s]=await Promise.all([api("list"),api("getSettings")]);summaries=Array.isArray(l)?l:[];settings=s&&s.prompts?s:{prompts:{}}}catch(e){toast(e.message||"一覧を読み込めませんでした。")}loaded=true}
async function openPost(id){if(busy!==null)return toast("生成中です。停止してから開いてください。");
 try{const p=await api("get",{id});post=norm(p);dirty=true;capOpen=false;Object.keys(fb).forEach(k=>delete fb[k]);LS.set("igp-last",id);location.hash="editor";renderAll();setSave("ok")}
 catch(e){toast(e.message||"投稿を開けませんでした。")}}

/* ===================== フェーズ制御 ===================== */
const P=i=>post.phases[PH[i].key];
const unlocked=i=>PH.slice(0,i).every(f=>post.phases[f.key].status==="approved");
const statusOf=i=>{const s=P(i).status;return s==="empty"&&!unlocked(i)?"locked":s};
const activeIdx=()=>PH.findIndex((f,i)=>P(i).status!=="approved");
const promptOf=k=>post.prompts[k]??settings.prompts?.[k]??PH.find(f=>f.key===k).prompt;
function markStaleFrom(j){let ch=false;for(let k=j;k<PH.length;k++){const x=P(k);if(x.text&&x.status!=="generating"&&x.status!=="stale"){x.status="stale";ch=true}}return ch}
function pushVersion(ph,text,src,fbk,engine){const last=ph.versions[ph.versions.length-1];const v={n:last?last.n+1:1,text,src,fb:fbk||"",at:now()};if(engine)v.engine=engine;ph.versions.push(v);if(ph.versions.length>10)ph.versions.shift()}
function ctx(i){const n=post.input;let s=`## 投稿の条件\nテーマ: ${n.theme}\nアカウント・ジャンル: ${n.account||"指定なし"}\nターゲット: ${n.target||"指定なし"}\n投稿形式: ${FORMAT[n.format]}${n.format==="carousel"?`（${n.slides}枚）`:""}\nトーン: ${n.tone}\n補足: ${n.notes||"なし"}`;
 const prev=PH.slice(0,i).filter(f=>post.phases[f.key].text);if(prev.length){s+="\n\n## 承認済みの前フェーズ";prev.forEach(f=>s+=`\n\n### ${f.name}\n${post.phases[f.key].text}`)}return s}
const buildPrompt=i=>`${promptOf(PH[i].key)}\n\n## 出力ルール（必ず守る）\n${PH[i].rule(post.input)}\n\n${ctx(i)}`;

async function generate(i,feedback,auto){
 const f=PH[i],ph=P(i);
 if(busy!==null){toast(`「${PH[busy].name}」を生成中です。終わってからお試しください。`);return false}
 if(!post.input.theme.trim()){showSetupErr();return false}
 if(!unlocked(i)){toast("前のフェーズを承認してから生成してください");return false}
 const base=buildPrompt(i);
 const input=feedback?[{role:"user",content:base},{role:"assistant",content:ph.text},{role:"user",content:`差し戻し：次の指示に沿って修正し、修正後の全文を同じ出力ルールで出してください。修正点の説明は不要です。\n\n${feedback}`}]:base;
 const prevStatus=ph.status;busy=i;ctrl=new AbortController();ph.status="generating";const t0=now();renderPhases();renderSteps();
 timer=setInterval(()=>{const el=document.getElementById("el-"+f.key);if(el)el.textContent=Math.round((now()-t0)/1000)},1000);
 document.getElementById("ph-"+f.key)?.scrollIntoView({behavior:"smooth",block:"start"});
 const engine=post.input.engine;let ok=false;
 try{const r=await bridge(input,ctrl.signal,engine);
  const text=String(r&&r.text||"").trim();if(!text)throw{code:"empty",message:"空の応答が返りました。もう一度お試しください。"};
  ph.text=text;pushVersion(ph,text,auto?"自動作成":feedback?"差し戻し":(ph.versions.length?"作り直し":"生成"),feedback,engine);ph.status=auto?"approved":"review";markStaleFrom(i+1);fb[f.key]="";ok=true;
  if(r.truncated)toast("出力が長すぎて途中で切れました。差し戻しで「短く」と指示してください。");
 }catch(e){ph.status=prevStatus;
  if(ctrl.signal.aborted)toast("生成を停止しました");
  else toast(e&&e.message?e.message:"生成に失敗しました。もう一度お試しください。")}
 clearInterval(timer);busy=null;ctrl=null;renderPhases();renderSteps();renderPreview();touch();return ok}

/* 承認すると、それ以降の未作成・要再確認のフェーズを順に自動作成して承認する */
const needsAfter=i=>PH.some((f,k)=>k>i&&P(k).status!=="approved");
let chain=null;
async function runChain(from){
 chain={stop:false,from,cur:from};let done=true;
 for(let k=from;k<PH.length;k++){
  if(chain.stop){done=false;break}
  if(P(k).status==="approved")continue;
  chain.cur=k;
  const ok=await generate(k,"",true);
  if(!ok){done=false;toast(`「${PH[k].name}」で止まりました。このフェーズから続きを操作してください。`);break}
 }
 chain=null;renderPhases();renderSteps();
 if(done){toast("すべての工程が完了しました。各フェーズで個別に修正できます。");document.getElementById("ph-"+PH[0].key)?.scrollIntoView({behavior:"smooth",block:"start"})}}
function approve(i,cascade){const ph=P(i);if(!ph.text.trim()){toast("出力が空のため承認できません");return}if(busy!==null)return toast("生成中です。終わってからお試しください。");ph.status="approved";touch();renderPhases();renderSteps();
 if(cascade!==false&&needsAfter(i))runChain(i+1);
 else{const nx=PH.findIndex((f,k)=>k>i&&P(k).status!=="approved");if(nx>0)document.getElementById("ph-"+PH[nx].key)?.scrollIntoView({behavior:"smooth",block:"start"})}}
function manualEdit(i,val){const ph=P(i);if(val===ph.text)return;ph.text=val;pushVersion(ph,val,"手動編集");ph.status=val.trim()?"review":"empty";markStaleFrom(i+1);touch();renderPhases();renderSteps();renderPreview()}
function restore(i,n){const ph=P(i),v=ph.versions.find(x=>x.n===n);if(!v)return;ph.text=v.text;pushVersion(ph,v.text,`v${n}に戻す`);ph.status="review";markStaleFrom(i+1);touch();renderPhases();renderSteps();renderPreview();toast(`v${n}の内容に戻しました`)}

/* ===================== 描画 ===================== */
function renderCrumb(){const c=$("#crumb");c.textContent="投稿作成 / ";const b=document.createElement("b");b.textContent=post.input.theme||"無題の投稿";c.append(b)}
function fillSetup(){const n=post.input;document.querySelectorAll("#setup [data-k]").forEach(el=>{el.value=n[el.dataset.k]??""});
 document.querySelectorAll("#fmt button").forEach(b=>b.setAttribute("aria-checked",String(b.dataset.v===n.format)));
 document.querySelectorAll("#eng button").forEach(b=>b.setAttribute("aria-checked",String(b.dataset.v===n.engine)));renderEngineNote();
 $("#slides-f").hidden=n.format!=="carousel";$("#sample-note").hidden=!(n.theme===SAMPLE.theme&&!P(0).text);
 const g=$("#gen0");g.textContent=P(0).text?"企画を作り直す":"企画を生成";g.className="btn"+(P(0).text?"":" pri");$("#setup-note").className="note";$("#setup-note").textContent="条件を変えると、生成済みのフェーズは「要再確認」になります。"}
function showSetupErr(){const n=$("#setup-note");n.textContent="テーマを入力してください。";n.className="note err";$("#in-theme").focus();$("#setup").scrollIntoView({behavior:"smooth",block:"start"})}
function renderSteps(){const a=activeIdx();$("#steps").innerHTML=PH.map((f,i)=>{const s=statusOf(i);const cls=s==="approved"?"done":s==="stale"?"stale":i===a?"cur":"";
 return `<button type="button" class="${cls}" data-go="${f.key}"><span class="n">${s==="approved"?"✓":i+1}</span><span class="t">${esc(f.name)}<small>${ST[s][0]}</small></span></button>`}).join("")}
function approveBtns(i,s,isA){const dis=unlocked(i)?"":" disabled",down=needsAfter(i);
 const label=down?(i===0?"承認して全工程を作成":"承認して以降を自動更新"):(s==="stale"?"このまま承認":"承認");
 return (down&&i>0?`<button class="btn ghost" type="button" data-act="approve1" data-i="${i}"${dis}>この段だけ承認</button>`:"")+`<button class="btn ${isA?"pri":""}" type="button" data-act="approve" data-i="${i}"${dis}>${label}</button>`}
function phaseHTML(f,i){const ph=P(i),s=statusOf(i),a=activeIdx(),isA=i===a,last=ph.versions[ph.versions.length-1];
 let h=`<section class="card ph s-${s}" id="ph-${f.key}" aria-labelledby="h-${f.key}"><div class="ch"><span class="num">${pad(i+1)}</span><h2 id="h-${f.key}">${esc(f.name)}</h2><span class="desc">${esc(f.desc)}</span><span class="st ${ST[s][1]}">${ST[s][0]}</span>${last&&ph.text?`<span class="pill">v${last.n}</span>`:""}</div><div class="cb">`;
 if(s==="locked")h+=`<div class="empty">前のフェーズ「${esc(PH[i-1].name)}」を承認すると生成できます。<button class="btn sm ghost" type="button" data-act="manual" data-i="${i}">手入力で始める</button></div>`;
 else if(s==="empty"&&i===0)h+=`<div class="empty">上の条件を入力し「企画を生成」を押してください。<button class="btn sm ghost" type="button" data-act="manual" data-i="${i}">手入力で始める</button></div>`;
 else if(s==="empty")h+=`<div class="empty">生成の準備ができています。<span class="row"><button class="btn ${isA?"pri":""}" type="button" data-act="gen" data-i="${i}">${esc(f.name)}を生成</button><button class="btn ghost" type="button" data-act="manual" data-i="${i}">手入力で始める</button></span></div>`;
 else{
  if(s==="stale")h+=`<div class="banner warn stale-b"><span>前のフェーズか条件が変わりました。この内容は古い可能性があります。</span></div>`;
  h+=`<label class="lbl" for="out-${f.key}">出力 <span class="muted sm">直接編集できます（欄の外に出ると履歴に残ります）</span></label><textarea class="out" id="out-${f.key}" data-out="${i}" rows="${Math.min(22,Math.max(6,ph.text.split("\n").length+1))}" ${s==="generating"?"readonly":""}>${esc(ph.text)}</textarea>`;
  if(s==="generating")h+=`<div class="row" style="margin-top:10px"><span class="st run">${ENG[post.input.engine]}が書いています… <span class="mono" id="el-${f.key}">0</span>秒</span><span class="sp"></span><button class="btn sm" type="button" data-act="stop">停止</button></div><p class="note">PCの${post.input.engine==="gemini"?"Antigravity CLI":"Claude Code"}で生成しています。完了まで20〜90秒ほどかかります。</p>`;
  else{
   h+=`<div class="fbbox"><label class="lbl" for="fb-${f.key}">差し戻し指示</label><div class="chips">${CHIPS.map(c=>`<button type="button" class="chip" data-chip="${esc(c)}" data-i="${i}">${esc(c)}</button>`).join("")}</div>
   <textarea id="fb-${f.key}" data-fb="${i}" placeholder="例：フック案をもっと意外性のある切り口にしてください。数字を入れてください。">${esc(fb[f.key]||"")}</textarea><p class="note err" id="fbn-${f.key}" hidden>差し戻し指示を入力してください。</p>
   <div class="row"><button class="btn ghost" type="button" data-act="redo" data-i="${i}"${unlocked(i)?"":" disabled"}>指示なしで作り直す</button><span class="sp"></span><button class="btn" type="button" data-act="back" data-i="${i}"${ph.text.trim()&&unlocked(i)?"":" disabled"}>差し戻して再生成</button>${s==="approved"?`<span class="st ok">承認済み</span>`:approveBtns(i,s,isA)}</div>
   ${unlocked(i)?(s!=="approved"&&needsAfter(i)?`<p class="note">${i===0?"承認すると、構成からの残りの工程を自動で作成・承認します。完成後に各フェーズで個別に修正できます。":"承認すると、以降の未作成・要再確認のフェーズを自動で作り直して承認します。以降をそのまま残したい場合は「この段だけ承認」を押してください。"}</p>`:""):`<p class="note">前のフェーズが未承認のため、生成と承認はできません。</p>`}</div>`}
  if(ph.versions.length){const k="h:"+f.key;h+=`<details class="more" data-open="${k}"${openSet.has(k)?" open":""}><summary>変更履歴（${ph.versions.length}）</summary><ol class="hl">${ph.versions.slice().reverse().map((v,j)=>`<li><div class="hv"><span class="mono">v${esc(v.n)}</span><span class="badge ${v.src==="差し戻し"?"fbk":""}">${esc(v.src)}</span>${ENG[v.engine]?`<span class="pill">${ENG[v.engine]}</span>`:""}<span class="mono muted">${fmt(v.at)}</span><span class="sp"></span>${j===0?`<span class="muted sm">現在の版</span>`:`<button class="btn sm ghost" type="button" data-act="restore" data-i="${i}" data-n="${Number(v.n)}"${busy!==null?" disabled":""}>この版に戻す</button>`}</div>${v.fb?`<p class="hfb">差し戻し指示：${esc(v.fb)}</p>`:""}<details><summary>内容を表示</summary><pre>${esc(v.text)}</pre></details></li>`).join("")}</ol></details>`}}
 const k="p:"+f.key,custom=post.prompts[f.key]!=null;
 h+=`<details class="more" data-open="${k}"${openSet.has(k)?" open":""}><summary>このフェーズのプロンプト${custom?"（この投稿用に編集済み）":""}</summary><label class="lbl" for="pr-${f.key}" style="margin-top:8px">指示文</label><textarea class="prt" id="pr-${f.key}" data-pr="${f.key}" rows="8">${esc(promptOf(f.key))}</textarea><p class="rule">固定の出力ルール（プレビュー表示のため自動で付きます）：\n${esc(f.rule(post.input))}</p><div class="row"><button class="btn sm ghost" type="button" data-act="prdef" data-k="${f.key}">初期値に戻す</button><span class="sp"></span><button class="btn sm" type="button" data-act="prsave" data-k="${f.key}">次回以降の既定にする</button></div></details>`;
 return h+`</div></section>`}
function renderPhases(){const all=PH.every((f,i)=>P(i).status==="approved");
 const cb=chain?`<div class="banner chain-b"><span>残りの工程を自動で作成しています（${chain.cur-chain.from+1}/${PH.length-chain.from}：${esc(PH[chain.cur].name)}）</span><span class="sp"></span><button class="btn sm" type="button" data-act="stopall">ここで止める</button></div>`:"";
 $("#phases").innerHTML=cb+PH.map(phaseHTML).join("")+(all?`<div class="done-b">すべての工程が完了しました。右のプレビュー下のボタンからコピーできます。修正したいフェーズは、そのフェーズで差し戻すか直接編集してください。</div>`:"");
 $("#copy-cap").className="btn"+(all?" pri":"");$("#gen0").disabled=busy!==null}

function slidesOf(){const t=P(1).text;if(!t)return[];const parts=t.split(/【([^】\n]{1,12})】/),out=[],reel=post.input.format==="reel";
 for(let i=1;i<parts.length;i+=2){const label=parts[i],body=(parts[i+1]||"").trim();const g=k=>{const m=body.match(new RegExp(k+"[:：]\\s*([\\s\\S]*?)(?=\\n[^\\n]{1,8}[:：]|$)"));return m?m[1].trim():""};
  const h=reel?g("テロップ"):g("見出し"),b=reel?g("ナレーション"):g("本文");out.push({label,h,b:b||(h?"":body)})}return out}
const lum=hx=>{const c=[1,3,5].map(i=>{const v=parseInt(hx.slice(i,i+2),16)/255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4});return .2126*c[0]+.7152*c[1]+.0722*c[2]};
const contrast=(a,b)=>{const x=lum(a),y=lum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)};
function palette(){const cs=(P(4).text.match(/#[0-9A-Fa-f]{6}\b/g)||[]);let bg="#EAF2FC",ink="#1B2A47";if(cs[0]){bg=cs[0];const best=cs.slice(1).sort((a,b)=>contrast(bg,b)-contrast(bg,a))[0];ink=best&&contrast(bg,best)>=4.5?best:(lum(bg)>.35?"#1B2A47":"#FFFFFF")}return{bg,ink}}
let capOpen=false;
function renderPreview(){const n=post.input,reel=n.format==="reel";$("#phone").classList.toggle("reel",reel);$("#pv-acc").textContent=(n.account.match(/@[\w.]+/)||["your_account"])[0].replace(/^@/,"");
 const sl=slidesOf(),{bg,ink}=palette(),tr=$("#track");
 tr.innerHTML=sl.length?sl.map((s,k)=>`<div class="slide" data-bg="${bg}" data-ink="${ink}"><span class="sl">${esc(s.label)}</span><span class="sn">${k+1}/${sl.length}</span>${s.h?`<strong>${esc(s.h)}</strong>`:""}${s.b?`<p>${esc(s.b)}</p>`:""}</div>`).join(""):`<div class="pv-empty">構成を生成すると、ここに${reel?"シーン":"スライド"}が表示されます</div>`;
 tr.querySelectorAll(".slide").forEach(el=>{el.style.background=el.dataset.bg;el.style.color=el.dataset.ink});
 $("#prev").hidden=$("#next").hidden=sl.length<2;$("#dots").innerHTML=sl.length>1?sl.map((_,k)=>`<i class="${k===0?"on":""}"></i>`).join(""):"";
 const cap=P(2).text,acc=$("#pv-acc").textContent,ce=$("#cap");
 if(!cap)ce.innerHTML=`<b>${esc(acc)}</b><span class="cm">キャプションはまだありません</span>`;
 else{const long=cap.length>125;ce.innerHTML=`<b>${esc(acc)}</b>${esc(long&&!capOpen?cap.slice(0,125)+"…":cap)}${long?` <button type="button" id="cap-t">${capOpen?"閉じる":"続きを読む"}</button>`:""}`}
 $("#tags").textContent=P(3).text}
function syncDots(){const tr=$("#track"),i=Math.round(tr.scrollLeft/Math.max(1,tr.clientWidth));document.querySelectorAll("#dots i").forEach((d,k)=>d.classList.toggle("on",k===i))}
function slide(dir){const tr=$("#track");tr.scrollTo({left:tr.scrollLeft+dir*tr.clientWidth,behavior:"smooth"})}

function renderLib(){const lib=$("#lib");$("#lib-count").textContent=loaded?summaries.length+"件":"";$("#lib-note").textContent=loaded?"ログイン中のアカウントの投稿だけが表示されます。":"";
 if(!loaded){lib.innerHTML=`<div class="skel"></div><div class="skel"></div><div class="skel"></div>`;return}
 if(!summaries.length){lib.innerHTML=`<div class="cb"><div class="empty">保存された投稿はまだありません。<button class="btn pri" type="button" data-lib="new">新規投稿を作る</button></div></div>`;return}
 lib.innerHTML=`<table class="stack"><thead><tr><th>テーマ</th><th>形式</th><th class="num">承認</th><th class="num">更新</th><th><span hidden>操作</span></th></tr></thead><tbody>${summaries.map(p=>`<tr><td data-l="テーマ"><button class="tlink" type="button" data-lib="open" data-id="${esc(p.id)}">${esc(p.title||"無題の投稿")}</button></td><td data-l="形式">${esc(FORMAT[p.format]||"")}</td><td class="num" data-l="承認">${Number(p.approved)||0}/${PH.length}</td><td class="num" data-l="更新">${fmt(Number(p.updatedAt))}</td><td style="text-align:right"><button class="icob" type="button" aria-label="「${esc(p.title||"無題の投稿")}」を削除" data-lib="del" data-id="${esc(p.id)}"><svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/></svg></button></td></tr>`).join("")}</tbody></table>`}
function renderAll(){fillSetup();renderCrumb();renderSteps();renderPhases();renderPreview();renderLib()}

/* ===================== UI ===================== */
function toast(m){const t=document.createElement("div");t.className="toast";t.textContent=m;$("#toasts").append(t);setTimeout(()=>t.remove(),6000)}
let dlgCb=null;
function confirmDlg(title,body,cb){$("#dlg-h").textContent=title;$("#dlg-p").textContent=body;dlgCb=cb;$("#ov").hidden=false;$("#dlg-no").focus()}
$("#dlg-no").addEventListener("click",()=>{$("#ov").hidden=true;dlgCb=null});
$("#dlg-yes").addEventListener("click",()=>{$("#ov").hidden=true;const c=dlgCb;dlgCb=null;c&&c()});
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!$("#ov").hidden){$("#ov").hidden=true;dlgCb=null}});
async function copy(text,msg){try{await navigator.clipboard.writeText(text);toast(msg)}catch(e){toast("コピーできませんでした。出力欄から選択してコピーしてください。")}}

document.querySelectorAll("#setup [data-k]").forEach(el=>el.addEventListener("input",()=>{post.input[el.dataset.k]=el.value;if(el.dataset.k==="theme"&&el.value.trim())$("#setup-note").className="note";
 if(markStaleFrom(0)){renderPhases();renderSteps()}touch();renderPreview()}));
function setFormat(v){if(post.input.format===v)return;post.input.format=v;markStaleFrom(0);fillSetup();renderPhases();renderSteps();renderPreview();touch()}
$("#fmt").addEventListener("click",e=>{const b=e.target.closest("button");if(b)setFormat(b.dataset.v)});
$("#fmt").addEventListener("keydown",e=>{if(!["ArrowLeft","ArrowRight"].includes(e.key))return;const v=["carousel","single","reel"],i=v.indexOf(post.input.format),n=v[(i+(e.key==="ArrowRight"?1:2))%3];setFormat(n);$(`#fmt [data-v=${n}]`).focus()});
function setEngine(v){if(!ENG[v]||post.input.engine===v)return;post.input.engine=v;LS.set("igp-engine",v);fillSetup();renderPhases();touch()}
$("#eng").addEventListener("click",e=>{const b=e.target.closest("button");if(b)setEngine(b.dataset.v)});
$("#eng").addEventListener("keydown",e=>{if(!["ArrowLeft","ArrowRight"].includes(e.key))return;const n=post.input.engine==="claude"?"gemini":"claude";setEngine(n);$(`#eng [data-v=${n}]`).focus()});
$("#gen0").addEventListener("click",()=>{if(!post.input.theme.trim())return showSetupErr();generate(0)});
$("#steps").addEventListener("click",e=>{const b=e.target.closest("[data-go]");if(b)document.getElementById("ph-"+b.dataset.go)?.scrollIntoView({behavior:"smooth",block:"start"})});

const ph$=$("#phases");
ph$.addEventListener("click",e=>{const chip=e.target.closest("[data-chip]");if(chip){const k=PH[+chip.dataset.i].key,ta=document.getElementById("fb-"+k);fb[k]=(ta.value.trim()?ta.value.trim()+"\n":"")+chip.dataset.chip;ta.value=fb[k];ta.focus();return}
 const b=e.target.closest("[data-act]");if(!b)return;const i=+b.dataset.i,act=b.dataset.act;
 if(act==="gen"||act==="redo")generate(i);
 else if(act==="manual"){const ph=P(i);ph.status="review";ph.text="";renderPhases();renderSteps();document.getElementById("out-"+PH[i].key)?.focus()}
 else if(act==="stop")ctrl&&ctrl.abort();
 else if(act==="stopall"){if(chain)chain.stop=true;ctrl&&ctrl.abort()}
 else if(act==="approve1")approve(i,false);
 else if(act==="back"){const k=PH[i].key,ta=document.getElementById("fb-"+k),v=ta.value.trim();if(!v){ta.classList.add("bad");document.getElementById("fbn-"+k).hidden=false;ta.focus();return}generate(i,v)}
 else if(act==="approve")approve(i);
 else if(act==="restore")restore(i,+b.dataset.n);
 else if(act==="prdef"){delete post.prompts[b.dataset.k];touch();renderPhases();toast("プロンプトを既定に戻しました")}
 else if(act==="prsave"){settings.prompts=Object.assign({},settings.prompts,{[b.dataset.k]:promptOf(b.dataset.k)});saveSettings()}});
let pvT=0;
ph$.addEventListener("input",e=>{const t=e.target;if(t.dataset.fb!=null){const k=PH[+t.dataset.fb].key;fb[k]=t.value;if(t.value.trim()){t.classList.remove("bad");const n=document.getElementById("fbn-"+k);if(n)n.hidden=true}}
 else if(t.dataset.out!=null){const i=+t.dataset.out,v=t.value;clearTimeout(pvT);pvT=setTimeout(()=>{const ph=P(i),keep=ph.text;ph.text=v;renderPreview();ph.text=keep},250)}});
ph$.addEventListener("change",e=>{const t=e.target;if(t.dataset.out!=null)manualEdit(+t.dataset.out,t.value);else if(t.dataset.pr){const k=t.dataset.pr,def=settings.prompts?.[k]??PH.find(f=>f.key===k).prompt;if(t.value.trim()===def.trim())delete post.prompts[k];else post.prompts[k]=t.value;touch();toast("この投稿のプロンプトを更新しました")}});
document.addEventListener("toggle",e=>{const d=e.target;if(d.dataset&&d.dataset.open){d.open?openSet.add(d.dataset.open):openSet.delete(d.dataset.open)}},true);

$("#prev").addEventListener("click",()=>slide(-1));$("#next").addEventListener("click",()=>slide(1));
$("#track").addEventListener("scroll",()=>requestAnimationFrame(syncDots));
$("#track").addEventListener("keydown",e=>{if(e.key==="ArrowLeft")slide(-1);if(e.key==="ArrowRight")slide(1)});
$("#cap").addEventListener("click",e=>{if(e.target.id==="cap-t"){capOpen=!capOpen;renderPreview()}});
$("#copy-cap").addEventListener("click",()=>{const c=P(2).text,t=P(3).text;if(!c&&!t)return toast("キャプションとハッシュタグがまだありません");copy([c,t].filter(Boolean).join("\n\n"),"キャプションとハッシュタグをコピーしました")});
$("#copy-all").addEventListener("click",()=>{const s=PH.filter((f,i)=>P(i).text).map(f=>`【${f.name}】\n${post.phases[f.key].text}`);if(!s.length)return toast("まだコピーする内容がありません");copy(`テーマ：${post.input.theme}\n形式：${FORMAT[post.input.format]}\n\n`+s.join("\n\n"),"全フェーズの内容をコピーしました")});

function startNew(){if(busy!==null)return toast("生成中です。停止してから新規作成してください。");post=newPost(false);dirty=false;Object.keys(fb).forEach(k=>delete fb[k]);capOpen=false;setSave("none");location.hash="editor";renderAll();$("#in-theme").focus()}
$("#new-btn").addEventListener("click",startNew);$("#new-btn2").addEventListener("click",startNew);
$("#lib").addEventListener("click",e=>{const b=e.target.closest("[data-lib]");if(!b)return;
 if(b.dataset.lib==="new")return startNew();const p=summaries.find(x=>x.id===b.dataset.id);if(!p)return;
 if(b.dataset.lib==="open")openPost(p.id);
 else confirmDlg("投稿を削除しますか？",`「${p.title||"無題の投稿"}」と、その履歴をすべて削除します。元に戻せません。`,async()=>{try{await api("remove",{id:p.id});summaries=summaries.filter(x=>x.id!==p.id);if(post.id===p.id){post=newPost(false);dirty=false;renderAll()}else renderLib();toast("削除しました")}catch(e){toast(e.message||"削除できませんでした。")}})});

function route(){const lib=location.hash==="#library";$("#view-editor").hidden=lib;$("#view-library").hidden=!lib;
 $("#nav-editor").toggleAttribute("aria-current",!lib);$("#nav-library").toggleAttribute("aria-current",lib);(lib?$("#nav-library"):$("#nav-editor")).setAttribute("aria-current","page");if(lib)renderLib()}
window.addEventListener("hashchange",route);

/* ===================== 接続設定画面 ===================== */
function openSetupView(){$("#cf-url").value=CONF.gasUrl;$("#cf-cid").value=CONF.clientId;$("#cf-bridge").value=CONF.bridgeUrl;$("#cf-origin").textContent=location.origin;$("#cf-cancel").hidden=!configured;$("#setupv").hidden=false;$("#cf-url").focus()}
$("#nav-setup").addEventListener("click",openSetupView);$("#open-setup").addEventListener("click",openSetupView);
$("#cf-cancel").addEventListener("click",()=>{$("#setupv").hidden=true});
$("#setup-form").addEventListener("submit",e=>{e.preventDefault();const u=$("#cf-url").value.trim(),c=$("#cf-cid").value.trim(),er=$("#cf-err");
 if(!GAS_RE.test(u)){er.hidden=false;er.textContent="GASのURLは https://script.google.com/macros/s/……/exec の形式で入力してください（/dev のURLは使えません）。";return}
 if(!CID_RE.test(c)){er.hidden=false;er.textContent="クライアントIDは ……apps.googleusercontent.com の形式で入力してください。";return}
 const br=$("#cf-bridge").value.trim().replace(/\/$/,"")||"http://127.0.0.1:8787";if(!BRIDGE_RE.test(br)){er.hidden=false;er.textContent="中継のURLは http://127.0.0.1:8787 の形式で入力してください。";return}
 LS.set("igp-config",{gasUrl:u,clientId:c,bridgeUrl:br});location.reload()});

/* ===================== 起動 ===================== */
async function boot(){await loadAll();
 const draft=LS.get("igp-draft"),last=LS.get("igp-last");
 if(!dirty){if(draft&&draft.id&&draft.phases){post=norm(draft);dirty=true;renderAll();toast("保存前の下書きを復元しました");flush()}
  else if(last&&summaries.some(s=>s.id===last)){await openPost(last)}}
 renderAll();route()}

$("#in-tone").innerHTML=TONES.map(t=>`<option>${esc(t)}</option>`).join("");
post=newPost(true);renderAll();route();
checkBridge();setInterval(()=>{if(busy===null)checkBridge()},20000);
$("#bridge-st").addEventListener("click",()=>{$("#bridgev").hidden=false;checkBridge()});$("#bv-close").addEventListener("click",()=>{$("#bridgev").hidden=true});$("#bv-retry").addEventListener("click",async()=>{toast(await checkBridge()?"PCの中継に接続できました":"まだ接続できません")});
if(!configured)openSetupView();else{showLogin("");initGoogle()}
}
