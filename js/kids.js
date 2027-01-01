import{esc as r,icon as i}from"./ui.js";const m=/^h[a-z2-7]{25}$/,y=/^[a-z2-7]{20}$/;async function $(e,a,s){const t=await crypto.subtle.importKey("raw",new TextEncoder().encode(e),{name:"HMAC",hash:"SHA-256"},!1,["sign"]),n=new Uint8Array(await crypto.subtle.sign("HMAC",t,new TextEncoder().encode(`harmonie-kid-knock|${a}|${s}`)));return btoa(String.fromCharCode(...n.subarray(0,16))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"")}const w=(e,a,s,t)=>`${e}#kid=${a}&s=${s}&n=${encodeURIComponent(String(t||"").slice(0,40))}`;function v(e){const a=/#(?:[^\s#]*&)?kid=(h[a-z2-7]{25})&s=([a-z2-7]{20})(?:&n=([^\s&#]*))?/.exec(String(e||""));if(!a)return null;let s="";try{s=decodeURIComponent(a[3]||"")}catch{}return s=s.replace(/[\u0000-\u001f\u007f]/g,"").trim().slice(0,40),{id:a[1],s:a[2],n:s}}const _=(e,a)=>m.test(e||"")&&y.test(a||""),f=e=>e.slice(1,9).toUpperCase().replace(/^(.{4})/,"$1-"),u={pw:"asked for a password or a code",threat:"sent a threat",sexual:"sent sexual words or images",photos:"asked for photos",secret:"asked them to keep a secret",alone:"asked if they’re alone",meet:"asked to meet up",groom:"said things people say to win a child’s trust",personal:"asked for personal details",age:"asked how old they are",move:"asked to talk in another app",gifts:"offered gifts or money"},b={code:"shared a sign-in code",phone:"shared a phone number",email:"shared an email address",address:"shared an address",location:"shared a location",school:"said which school they go to",alone:"said they’re alone",age:"said how old they are"},x=(e,a)=>!!(a?b[e]:u[e]);function g(e,a){const s=e.name||"Someone";return e.out?`${a||"Your child"} ${b[e.k]||"shared something personal"} with ${s}`:`${s} ${u[e.k]||"sent something worrying"}`}function T({name:e,avatar:a,qr:s}){return`<div class="hello kidwait">
    <div class="logo big">harmonie<i>.</i></div>
    <div class="kw-me">${a}<b>${r(e)}</b><span class="kw-tag">Kids account</span></div>
    <h1 class="auth-t">Ask a parent to say yes</h1>
    <p class="lede">Before you can use harmonie, a parent or guardian needs to say yes. They open this code with harmonie on <b>their own</b> phone. When they’ve finished, harmonie opens here by itself.</p>
    <div class="kw-qr" aria-label="Code for your parent">${s}</div>
    <div class="row2"><button type="button" class="btn" data-k="copy">${i("copy")}Copy link</button><button type="button" class="btn" data-k="share">${i("send")}Send to them</button></div>
    <p class="kw-st fine" role="status"></p>
    <p class="fine">Keep harmonie open on this screen while they finish, or open it again later.</p>
    <p class="alt"><button type="button" class="link" data-legal="privacy">Privacy for kids</button> · <button type="button" class="link" data-legal="safety">Safety and help</button></p></div>`}function C(e){const a=r(e.name||"your child");return`<div class="kid-notice">
    <p><b>${a}</b> wants to use harmonie, and says they’re under 13. A kids account needs your OK first. Here’s what it is:</p>
    <ul>
      <li><b>Messages and calls only</b>, with friends you say yes to. No posts, no feeds, no web search, nothing public.</li>
      <li><b>You approve every new friend</b> before ${a} can talk to them, and you can remove friends.</li>
      <li><b>You get an alert</b> when harmonie warns ${a} about a message: someone asking for photos, to meet, to keep a secret, and the like. You see what kind of warning and who it was from, not the messages.</li>
      <li><b>You can pause</b> ${a}’s harmonie, or <b>delete</b> the account, any time.</li>
      <li><b>When ${a} is 13 or older</b>, you can graduate them: their account becomes a regular harmonie account, which they look after themselves. You decide when.</li>
      <li><b>What’s kept:</b> ${a}’s name, picture, messages, photos and voice stay on their device and their friends’ devices. harmonie has no server that stores chats. harmonie’s owner never sees ${a}’s messages.</li>
    </ul>
    <p>To be sure you’re ${a}’s parent or guardian, harmonie’s owner checks once: by a short video call, or a form you sign. The call isn’t recorded. The form is sealed so only harmonie’s owner can open it, and is deleted 90 days after the answer. Read the <button type="button" class="link" data-legal="privacy">Privacy Policy</button> (the part for kids) and the <button type="button" class="link" data-legal="terms">Terms</button>.</p>
  </div>`}function S(e){const a=r(e.name||"(your child’s first name)");return`<div class="kid-form" aria-label="The form">
    <p><b>harmonie kids account: a parent’s permission</b></p>
    <p>I am the parent or legal guardian of <b>${a}</b>, who is under 13.</p>
    <p>I have read harmonie’s notice to parents and its Privacy Policy, and I agree to ${a} using a harmonie kids account, with me as their parent on harmonie.</p>
    <p>Code: <b class="mono">${r(f(e.id))}</b></p>
    <p>My full name: ______________<br>Signature: ______________<br>Date: ______________</p>
  </div>`}function Y(e,{avatar:a,knows:s,when:t}){const n=r(e.name||"your child"),c=(e.asks||[]).map(o=>`<div class="kid-row">${a(o)}<span class="tx"><b>${r(o.name||"Someone")}</b>
      <small>${o.in?`Asked to be friends with ${n}`:`${n} wants to be friends with them`} · ${s(o.id)?"also your friend":"not one of your friends"}</small><small class="mono">${r(o.id)}</small></span>
      <span class="kid-acts"><button type="button" class="btn sm" data-kid="no" data-id="${r(o.id)}">No</button><button type="button" class="btn sm primary" data-kid="yes" data-id="${r(o.id)}">Yes</button></span></div>`).join(""),d=(e.friends||[]).map(o=>`<div class="kid-row">${a(o)}<span class="tx"><b>${r(o.name||"Friend")}</b><small class="mono">${r(o.id)}</small></span>
      <span class="kid-acts"><button type="button" class="btn sm" data-kid="remove" data-id="${r(o.id)}">Remove</button></span></div>`).join(""),l=(e.alerts||[]).slice().sort((o,p)=>p.at-o.at).slice(0,30).map(o=>`<li>${i("shield")}<span>${r(g(o,e.name))}<small>${r(t(o.at))}</small></span></li>`).join(""),h=e.acct?`<div class="kid-row"><span class="tx"><b>Another account</b><small>${n} asks to add another account on their device. It will be a kids account too, and you say yes to it the same way.</small></span>
      <span class="kid-acts"><button type="button" class="btn sm" data-kid="acctno">No</button><button type="button" class="btn sm primary" data-kid="acctyes">Yes</button></span></div>`:"";return`${e.paused?`<p class="warnbox">${i("shield")}<span><b>${n}’s harmonie is paused.</b> They can’t send or get messages or calls until you turn it back on.</span></p>`:""}
    <h3>Waiting for your OK</h3>${h}${c||h?c:`<p class="fine">Nobody right now. When ${n} wants a new friend, it shows here.</p>`}
    <h3>Friends</h3>${d||'<p class="fine">None yet, apart from you.</p>'}
    <h3>Safety alerts</h3>${l?`<ul class="kid-alerts">${l}</ul>`:`<p class="fine">None. When harmonie warns ${n} about a message, you hear about it here.</p>`}
    <p class="fine">${n}’s chats stay private: you see who they talk to, not what they say.</p>
    <div class="list">
      <button type="button" data-kid="${e.paused?"resume":"pause"}">${i(e.paused?"check":"block")}<span>${e.paused?`Turn ${n}’s harmonie back on`:`Pause ${n}’s harmonie`}</span></button>
      <button type="button" data-kid="grad">${i("sparkle")}<span>${n} is 13 or older: graduate them</span></button>
      <button type="button" class="danger" data-kid="erase">${i("trash")}<span>Delete ${n}’s account</span></button>
    </div>`}function A(e,{ready:a,name:s}){const t=r(e.name||"your child");return a?`<p>When ${t} is old enough, you can graduate them from their kids account. Here’s what changes:</p>
    <ul class="kid-grad">
      <li><b>${t} gets a regular harmonie account</b>, with the extra protections harmonie has for 13 to 17.</li>
      <li><b>${t} chooses their own friends.</b> Friend requests waiting for your OK become theirs to answer.</li>
      <li><b>Chorus opens up</b>: ask anything, with answers from the web.</li>
      <li><b>Your part ends:</b> no more approving friends, safety alerts, pausing or deleting. ${t} looks after their account, and agrees to harmonie’s Terms themselves.</li>
      <li><b>You stay friends</b> on harmonie: ${r(s)} and ${t} can still message and call.</li>
      <li><b>An account ${t} had before</b> can come back, with its friends and chats.</li>
    </ul>
    <p class="fine">It can’t be undone. Under 13, a child needs a kids account: graduate ${t} only once they’re 13 or older.</p>
    <label class="check"><input type="checkbox" id="kidGradOld"><span>${t} is 13 or older, and I’m their parent or guardian.</span></label>
    <p class="err" id="kidGradErr" role="alert" hidden></p>
    <div class="actions"><button class="btn" data-kid="back">Back</button><button class="btn primary" data-kid="gradgo">${i("sparkle")}Graduate ${t}</button></div>`:`<p class="warnbox">${i("shield")}<span><b>${t}’s harmonie needs updating first.</b> Have ${t} close harmonie fully and open it again, or tap <b>Update</b> when harmonie offers it. Then come back here.</span></p>
    <div class="actions"><button class="btn" data-kid="back">Back</button></div>`}async function H(e,a=7e5){const s=await createImageBitmap(e);let t=s.width,n=s.height,c=.85;const d=Math.max(t,n);d>2e3&&(t=Math.round(t*2e3/d),n=Math.round(n*2e3/d));const l=document.createElement("canvas");for(let h=0;h<8;h++){l.width=t,l.height=n;const o=l.getContext("2d");o.fillStyle="#fff",o.fillRect(0,0,t,n),o.drawImage(s,0,0,t,n);const p=l.toDataURL("image/jpeg",c);if(p.length<=a)return s.close?.(),p;c>.6?c-=.12:(t=Math.round(t*.8),n=Math.round(n*.8))}throw s.close?.(),new Error("too big")}export{m as ID_RE,x as alertKinds,g as alertText,f as formCode,S as formHtml,A as gradHtml,$ as knockProof,w as linkFor,_ as linkOk,C as noticeHtml,Y as pageHtml,v as parseLink,H as shrink,T as waitHtml};
