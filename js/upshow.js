import{esc as l,icon as z}from"./ui.js";import{haptic as q,calm as G}from"./feel.js";const F={new:"New",better:"Better",fix:"Fixed",gone:"Trimmed"},J=8,Q=220,V=2400,Z=3200,tt=5600,j=1600,et={float:()=>`
    <div class="ups-phone">
      <i class="m-sky"></i>
      <div class="m-top"><i class="m-logo"></i><i class="m-ic"></i><i class="m-ic"></i></div>
      <div class="m-hello"><b></b><i></i></div>
      <div class="m-card m-c1"><i class="m-av" style="--c:#3f9cff"></i><span class="m-ln"><b></b><i></i><i class="m-chip"></i></span></div>
      <div class="m-card m-c2"><i class="m-av" style="--c:#b45fe0"></i><span class="m-ln"><b></b><i></i><i class="m-mine"></i></span></div>
      <i class="m-hub"></i>
      <div class="m-dock">${["#19b9a8","#ff8a5c","","#3f9cff","add"].map(i=>i===""?'<span class="m-gap"></span>':`<span class="m-f${i==="add"?" m-add":""}"><i style="--c:${i==="add"?"transparent":i}"></i><b></b></span>`).join("")}</div>
    </div>`},st=i=>Math.min(5200,Math.max(2800,1300+240*`${i.title||""} ${i.text||""}`.trim().split(/\s+/).length));let f=null;const it=()=>!!f,lt=()=>f?.end();function ct({entries:i,version:c,from:$,onList:I,onEnd:U,stopIf:X}){if(f)return!1;const n=i.flatMap(t=>(t.items||[]).map(a=>({...a,v:t.name}))).slice(0,J);if(!n.length)return!1;const M=i.find(t=>t.motto)?.motto||"",S=G(),T=document.activeElement,h=et[i.find(t=>t.scene)?.scene]||null,o=$&&$!==c?String($):"",e=document.createElement("div");e.className=`ups${S?" calm":""}${o?" has-old":""}`,e.tabIndex=-1,e.setAttribute("role","dialog"),e.setAttribute("aria-modal","true"),e.setAttribute("aria-label",`harmonie ${c}: what’s new`),e.innerHTML=`
    <div class="ups-sky" aria-hidden="true"><i></i><i></i><i></i></div>
    <div class="ups-floor" aria-hidden="true"><div class="ups-grid"></div></div>
    <div class="ups-top">
      <div class="ups-bars" aria-hidden="true">${n.map(()=>"<i><b></b></i>").join("")}</div>
      <button type="button" class="ups-skip" data-u="skip">Skip</button>
    </div>
    <div class="ups-stage">
      <div class="ups-intro">
        <p class="ups-kick">harmonie</p>
        <p class="ups-ver">${o?`<span class="ups-old">${l(o)}</span>`:""}<span class="ups-new">${[...String(c)].map((t,a)=>`<span class="ups-d" style="--i:${a}">${l(t)}</span>`).join("")}</span></p>
        ${M?`<p class="ups-motto">${l(M)}</p>`:""}
      </div>
      ${h?`<div class="ups-scene" aria-hidden="true">
        <p class="ups-cap"><span class="c-old">${o?`harmonie ${l(o)}`:"Before"}</span><span class="c-new">harmonie ${l(c)}</span></p>
        ${h()}
      </div>`:""}
      <div class="ups-cards">${n.map((t,a)=>`
        <article class="ups-card" data-i="${a}" aria-hidden="true">
          <span class="ups-ic">${z(t.icon||"sparkle")}</span>
          <p class="ups-chips"><span class="ups-v">${l(t.v)}</span>${F[t.tag]?`<span class="ups-k k-${t.tag}">${F[t.tag]}</span>`:""}</p>
          <h2>${l(t.title||"")}</h2>
          ${t.text?`<p class="ups-tx">${l(t.text)}</p>`:""}
        </article>`).join("")}</div>
      <div class="ups-end" hidden>
        <svg class="ups-tick" viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="23"/><path d="M15 27l7 7 15-16"/></svg>
        <h2>You’re on harmonie ${l(c)}</h2>
        <div class="ups-acts">
          <button type="button" class="btn primary" data-u="done">Let’s go</button>
          <button type="button" class="btn ups-all" data-u="list">See everything</button>
        </div>
      </div>
    </div>
    <p class="ups-hint" aria-hidden="true">Tap for the next one · hold to pause</p>
    <p class="ups-say" aria-live="polite"></p>`,document.body.append(e),e.focus({preventScroll:!0});const r=t=>e.querySelector(t),Y=[...e.querySelectorAll(".ups-card")],x=[...e.querySelectorAll(".ups-bars b")],L=h?-2:-1;let s=L,v=0,k=performance.now(),u=!1,E=0,b=0,d=null,A=!1,w=0;const g=()=>!!h&&s===-1,D=()=>s===L?o?Z:V:g()?tt:st(n[s]),C=()=>{e.classList.toggle("at-num",s===L),e.classList.toggle("at-scene",g()),e.classList.toggle("cards",s>=0&&s<n.length),g()&&!w&&(w=setTimeout(()=>r(".ups-scene")?.classList.add("new"),S?j/2:j)),g()&&(r(".ups-say").textContent=`harmonie ${o||"as it was"}, melting into harmonie ${c}.`),Y.forEach((t,a)=>{const p=Math.max(-3,Math.min(3,a-s));t.style.setProperty("--d",p),t.style.setProperty("--a",Math.abs(p)),t.classList.toggle("on",a===s),t.setAttribute("aria-hidden",String(a!==s))}),x.forEach((t,a)=>t.style.setProperty("--p",a<s?1:0)),s>=0&&s<n.length&&(r(".ups-say").textContent=`${n[s].title}. ${n[s].text||""}`),s>=n.length&&B()},m=t=>{s>=n.length||(s=t<0&&s<=0?s:s+t,v=0,C())},B=()=>{e.classList.add("at-end"),r(".ups-end").hidden=!1,r(".ups-say").textContent=`You’re on harmonie ${c}.`,r('[data-u="done"]').focus({preventScroll:!0})},P=t=>{if(E=requestAnimationFrame(P),X?.())return y();const a=Math.min(100,t-k);k=t,!(u||document.hidden||s>=n.length)&&(v+=a,s>=0&&x[s]&&x[s].style.setProperty("--p",Math.min(1,v/D()).toFixed(4)),v>=D()&&m(1))},K=t=>{t.button>0||t.target.closest("button")||s>=n.length||(d={x:t.clientX,y:t.clientY},e.setPointerCapture?.(t.pointerId),b=setTimeout(()=>{u=!0,e.classList.add("held")},Q))},O=t=>{if(clearTimeout(b),!d)return;const a=t.clientX-d.x,p=t.clientY-d.y;if(d=null,e.classList.add("touched"),u){u=!1,e.classList.remove("held");return}Math.abs(a)>40&&Math.abs(a)>Math.abs(p)?m(a<0?1:-1):m(t.clientX<innerWidth/3&&s>0?-1:1),q("tap")},H=()=>{clearTimeout(b),d=null,u=!1,e.classList.remove("held")},R=t=>{const a=t.target.closest("[data-u]")?.dataset.u;a&&(q("tap"),y(),a==="list"&&I?.())},N=t=>{if(t.key==="Escape")return t.preventDefault(),t.stopImmediatePropagation(),y();if(t.key==="Tab"){const a=[...e.querySelectorAll("button:not([hidden])")].filter(_=>_.offsetParent);if(!a.includes(document.activeElement)){t.preventDefault(),a[0]?.focus();return}const p=a.indexOf(document.activeElement),W=(p+(t.shiftKey?-1:1)+a.length)%a.length;t.preventDefault(),a[W].focus();return}s>=n.length||t.target.closest?.("button")||(["ArrowRight","PageDown"," ","Enter"].includes(t.key)?(t.preventDefault(),m(1)):["ArrowLeft","PageUp"].includes(t.key)&&(t.preventDefault(),m(-1)))};function y(){A||(A=!0,f=null,cancelAnimationFrame(E),clearTimeout(b),clearTimeout(w),removeEventListener("keydown",N,!0),e.classList.add("out"),setTimeout(()=>e.remove(),320),T?.isConnected&&T.focus?.({preventScroll:!0}),U?.())}return e.addEventListener("pointerdown",K),e.addEventListener("pointerup",O),e.addEventListener("pointercancel",H),e.addEventListener("click",R),e.addEventListener("contextmenu",t=>t.preventDefault()),addEventListener("keydown",N,!0),C(),E=requestAnimationFrame(t=>{k=t,P(t)}),f={end:y},!0}export{ct as play,it as playing,lt as stop};
