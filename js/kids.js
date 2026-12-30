import{esc as n,icon as d}from"./ui.js";const b=/^h[a-z2-7]{25}$/,y=/^[a-z2-7]{20}$/,k=(e,t,s,i)=>`${e}#kid=${t}&s=${s}&n=${encodeURIComponent(String(i||"").slice(0,40))}`;function g(e){const t=/#(?:[^\s#]*&)?kid=(h[a-z2-7]{25})&s=([a-z2-7]{20})(?:&n=([^\s&#]*))?/.exec(String(e||""));if(!t)return null;let s="";try{s=decodeURIComponent(t[3]||"")}catch{}return s=s.replace(/[\u0000-\u001f\u007f]/g,"").trim().slice(0,40),{id:t[1],s:t[2],n:s}}const _=(e,t)=>b.test(e||"")&&y.test(t||""),f=e=>e.slice(1,9).toUpperCase().replace(/^(.{4})/,"$1-"),u={pw:"asked for a password or a code",threat:"sent a threat",sexual:"sent sexual words or images",photos:"asked for photos",secret:"asked them to keep a secret",alone:"asked if they’re alone",meet:"asked to meet up",groom:"said things people say to win a child’s trust",personal:"asked for personal details",age:"asked how old they are",move:"asked to talk in another app",gifts:"offered gifts or money"},m={code:"shared a sign-in code",phone:"shared a phone number",email:"shared an email address",address:"shared an address",location:"shared a location",school:"said which school they go to",alone:"said they’re alone",age:"said how old they are"},v=(e,t)=>!!(t?m[e]:u[e]);function $(e,t){const s=e.name||"Someone";return e.out?`${t||"Your child"} ${m[e.k]||"shared something personal"} with ${s}`:`${s} ${u[e.k]||"sent something worrying"}`}function x({name:e,avatar:t,qr:s}){return`<div class="hello kidwait">
    <div class="logo big">harmonie<i>.</i></div>
    <div class="kw-me">${t}<b>${n(e)}</b><span class="kw-tag">Kids account</span></div>
    <h1 class="auth-t">Ask a parent to say yes</h1>
    <p class="lede">Before you can use harmonie, a parent or guardian needs to say yes. They open this code with harmonie on <b>their own</b> phone. When they’ve finished, harmonie opens here by itself.</p>
    <div class="kw-qr" aria-label="Code for your parent">${s}</div>
    <div class="row2"><button type="button" class="btn" data-k="copy">${d("copy")}Copy link</button><button type="button" class="btn" data-k="share">${d("send")}Send to them</button></div>
    <p class="kw-st fine" role="status"></p>
    <p class="fine">Keep harmonie open on this screen while they finish, or open it again later.</p>
    <p class="alt"><button type="button" class="link" data-legal="privacy">Privacy for kids</button> · <button type="button" class="link" data-legal="safety">Safety and help</button></p></div>`}function S(e){const t=n(e.name||"your child");return`<div class="kid-notice">
    <p><b>${t}</b> wants to use harmonie, and says they’re under 13. A kids account needs your OK first. Here’s what it is:</p>
    <ul>
      <li><b>Messages and calls only</b>, with friends you say yes to. No posts, no feeds, no web search, nothing public.</li>
      <li><b>You approve every new friend</b> before ${t} can talk to them, and you can remove friends.</li>
      <li><b>You get an alert</b> when harmonie warns ${t} about a message: someone asking for photos, to meet, to keep a secret, and the like. You see what kind of warning and who it was from, not the messages.</li>
      <li><b>You can pause</b> ${t}’s harmonie, or <b>delete</b> the account, any time.</li>
      <li><b>What’s kept:</b> ${t}’s name, picture, messages, photos and voice stay on their device and their friends’ devices. harmonie has no server that stores chats. harmonie’s owner never sees ${t}’s messages.</li>
    </ul>
    <p>To be sure you’re ${t}’s parent or guardian, harmonie’s owner checks once: by a short video call, or a form you sign. The call isn’t recorded. The form is sealed so only harmonie’s owner can open it, and is deleted 90 days after the answer. Read the <button type="button" class="link" data-legal="privacy">Privacy Policy</button> (the part for kids) and the <button type="button" class="link" data-legal="terms">Terms</button>.</p>
  </div>`}function T(e){const t=n(e.name||"(your child’s first name)");return`<div class="kid-form" aria-label="The form">
    <p><b>harmonie kids account: a parent’s permission</b></p>
    <p>I am the parent or legal guardian of <b>${t}</b>, who is under 13.</p>
    <p>I have read harmonie’s notice to parents and its Privacy Policy, and I agree to ${t} using a harmonie kids account, with me as their parent on harmonie.</p>
    <p>Code: <b class="mono">${n(f(e.id))}</b></p>
    <p>My full name: ______________<br>Signature: ______________<br>Date: ______________</p>
  </div>`}function C(e,{avatar:t,knows:s,when:i}){const o=n(e.name||"your child"),l=(e.asks||[]).map(a=>`<div class="kid-row">${t(a)}<span class="tx"><b>${n(a.name||"Someone")}</b>
      <small>${a.in?`Asked to be friends with ${o}`:`${o} wants to be friends with them`} · ${s(a.id)?"also your friend":"not one of your friends"}</small><small class="mono">${n(a.id)}</small></span>
      <span class="kid-acts"><button type="button" class="btn sm" data-kid="no" data-id="${n(a.id)}">No</button><button type="button" class="btn sm primary" data-kid="yes" data-id="${n(a.id)}">Yes</button></span></div>`).join(""),c=(e.friends||[]).map(a=>`<div class="kid-row">${t(a)}<span class="tx"><b>${n(a.name||"Friend")}</b><small class="mono">${n(a.id)}</small></span>
      <span class="kid-acts"><button type="button" class="btn sm" data-kid="remove" data-id="${n(a.id)}">Remove</button></span></div>`).join(""),r=(e.alerts||[]).slice().sort((a,p)=>p.at-a.at).slice(0,30).map(a=>`<li>${d("shield")}<span>${n($(a,e.name))}<small>${n(i(a.at))}</small></span></li>`).join(""),h=e.acct?`<div class="kid-row"><span class="tx"><b>Another account</b><small>${o} asks to add another account on their device. It will be a kids account too, and you say yes to it the same way.</small></span>
      <span class="kid-acts"><button type="button" class="btn sm" data-kid="acctno">No</button><button type="button" class="btn sm primary" data-kid="acctyes">Yes</button></span></div>`:"";return`${e.paused?`<p class="warnbox">${d("shield")}<span><b>${o}’s harmonie is paused.</b> They can’t send or get messages or calls until you turn it back on.</span></p>`:""}
    <h3>Waiting for your OK</h3>${h}${l||h?l:`<p class="fine">Nobody right now. When ${o} wants a new friend, it shows here.</p>`}
    <h3>Friends</h3>${c||'<p class="fine">None yet, apart from you.</p>'}
    <h3>Safety alerts</h3>${r?`<ul class="kid-alerts">${r}</ul>`:`<p class="fine">None. When harmonie warns ${o} about a message, you hear about it here.</p>`}
    <p class="fine">${o}’s chats stay private: you see who they talk to, not what they say.</p>
    <div class="list">
      <button type="button" data-kid="${e.paused?"resume":"pause"}">${d(e.paused?"check":"block")}<span>${e.paused?`Turn ${o}’s harmonie back on`:`Pause ${o}’s harmonie`}</span></button>
      <button type="button" class="danger" data-kid="erase">${d("trash")}<span>Delete ${o}’s account</span></button>
    </div>`}async function I(e,t=7e5){const s=await createImageBitmap(e);let i=s.width,o=s.height,l=.85;const c=Math.max(i,o);c>2e3&&(i=Math.round(i*2e3/c),o=Math.round(o*2e3/c));const r=document.createElement("canvas");for(let h=0;h<8;h++){r.width=i,r.height=o;const a=r.getContext("2d");a.fillStyle="#fff",a.fillRect(0,0,i,o),a.drawImage(s,0,0,i,o);const p=r.toDataURL("image/jpeg",l);if(p.length<=t)return s.close?.(),p;l>.6?l-=.12:(i=Math.round(i*.8),o=Math.round(o*.8))}throw s.close?.(),new Error("too big")}export{b as ID_RE,v as alertKinds,$ as alertText,f as formCode,T as formHtml,k as linkFor,_ as linkOk,S as noticeHtml,C as pageHtml,g as parseLink,I as shrink,x as waitHtml};
