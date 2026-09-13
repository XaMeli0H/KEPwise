/* <kepwise-logo> — логотип KEPwise.
   Атрибуты: size="40" (высота надписи, px) · theme="dark|light" · animate="none|once|loop" · mark="true|false"
   Шрифт: Geist (подключите <link> на Google Fonts или self-host). */
(function(){
const B='#2563eb',NAVY_INK='#0f172a',W='#ffffff',MD='#94a3b8',ML='#64748b';
const CSS=`
:host{display:inline-flex;align-items:center;gap:.5em;font-family:Geist,"Geist Sans",system-ui,sans-serif;line-height:1;--kw-size:40px;font-size:var(--kw-size);letter-spacing:-.03em;white-space:nowrap}
.mark{width:1.4em;height:1.4em;overflow:visible;flex:none}
.wm{display:inline-flex;align-items:baseline}
.kep{font-weight:800;color:var(--kep)}.wise{font-weight:600;color:var(--wise)}
.l{display:inline-block}
.wdot{display:inline-block;width:.25em;height:.25em;margin-left:.14em;background:${B};border-radius:50%}
:host([theme=dark]),:host(:not([theme])){--kep:${W};--wise:${MD};--k:${W}}
:host([theme=light]){--kep:${NAVY_INK};--wise:${ML};--k:${NAVY_INK}}
.stem,.arms{fill:var(--k)}.mdot{fill:${B}}
.arms{transform-origin:170px 256px}.mdot{transform-origin:392px 144px}
:host([animate=once]) .arms{animation:arms 2.2s cubic-bezier(.3,0,.2,1) both}
:host([animate=once]) .mdot{animation:mdot 2.2s cubic-bezier(.3,0,.2,1) both}
:host([animate=once]) .l{animation:letter 2.2s cubic-bezier(.2,.8,.2,1) both;animation-delay:calc(.62s + var(--i)*.05s)}
:host([animate=once]) .wdot{animation:wdot 2.2s cubic-bezier(.3,0,.2,1) both}
:host([mark=false][animate=once]) .l{animation-delay:calc(var(--i)*.06s)}
:host([mark=false][animate=once]) .wdot{animation:wdotW 1.4s cubic-bezier(.3,0,.2,1) both}
:host([mark=false][animate=loop]) .l{animation-delay:calc(var(--i)*.07s)}
:host([mark=false][animate=loop]) .wdot{animation:wdotWL 3.2s cubic-bezier(.3,0,.2,1) infinite both}
:host([animate=loop]) .arms{animation:armsL 3.2s cubic-bezier(.3,0,.2,1) infinite both}
:host([animate=loop]) .mdot{animation:mdotL 3.2s cubic-bezier(.3,0,.2,1) infinite both}
:host([animate=loop]) .l{animation:letterL 3.2s cubic-bezier(.2,.8,.2,1) infinite both;animation-delay:calc(.9s + var(--i)*.07s)}
:host([animate=loop]) .wdot{animation:wdotL 3.2s cubic-bezier(.3,0,.2,1) infinite both}
@media (prefers-reduced-motion:reduce){.arms,.mdot,.l,.wdot{animation:none!important}}
@keyframes arms{0%{transform:translateX(70px);opacity:0}32%,100%{transform:none;opacity:1}}
@keyframes mdot{0%,28%{transform:scale(0)}42%{transform:scale(1.18)}50%,100%{transform:scale(1)}}
@keyframes letter{0%{opacity:0;transform:translateY(.25em)}18%,100%{opacity:1;transform:none}}
@keyframes wdot{0%,60%{transform:scale(0)}72%{transform:scale(1.4)}80%,100%{transform:scale(1)}}
@keyframes wdotW{0%,40%{transform:scale(0)}60%{transform:scale(1.4)}72%,100%{transform:scale(1)}}
@keyframes wdotWL{0%,18%{transform:scale(0)}27%{transform:scale(1.4)}34%,80%{transform:scale(1)}88%,100%{transform:scale(0)}}
@keyframes armsL{0%{transform:translateX(70px);opacity:0}22%,88%{transform:none;opacity:1}100%{transform:translateX(70px);opacity:0}}
@keyframes mdotL{0%,20%{transform:scale(0)}30%{transform:scale(1.18)}36%,88%{transform:scale(1)}100%{transform:scale(0)}}
@keyframes letterL{0%{opacity:0;transform:translateY(.25em)}9%,78%{opacity:1;transform:none}88%,100%{opacity:0;transform:translateY(-.15em)}}
@keyframes wdotL{0%,44%{transform:scale(0)}52%{transform:scale(1.4)}58%,80%{transform:scale(1)}88%,100%{transform:scale(0)}}
`;
const MARK='<svg class="mark" viewBox="0 0 512 512" aria-hidden="true"><rect class="stem" x="126" y="140" width="44" height="236"/><polygon class="arms" points="170,235 256,140 310,140 212,256 314,376 256,376 170,278"/><circle class="mdot" cx="392" cy="144" r="48"/></svg>';
const L=(s,cls,from)=>s.split('').map((ch,i)=>'<span class="l '+cls+'" style="--i:'+(from+i)+'">'+ch+'</span>').join('');
class KepwiseLogo extends HTMLElement{
  static get observedAttributes(){return['size','mark']}
  connectedCallback(){if(!this.shadowRoot){this.attachShadow({mode:'open'}).innerHTML='<style>'+CSS+'</style>'+MARK+'<span class="wm" role="img" aria-label="KEPwise">'+L('KEP','kep',0)+L('wise','wise',3)+'<span class="wdot"></span></span>';}this.update();}
  attributeChangedCallback(){if(this.shadowRoot)this.update();}
  update(){const s=this.getAttribute('size');if(s)this.style.setProperty('--kw-size',s+'px');const m=this.shadowRoot.querySelector('.mark');if(m)m.style.display=this.getAttribute('mark')==='false'?'none':'';}
  replay(){const a=this.getAttribute('animate');this.setAttribute('animate','none');void this.offsetWidth;this.setAttribute('animate',a||'once');}
}
if(!customElements.get('kepwise-logo'))customElements.define('kepwise-logo',KepwiseLogo);
/* <kepwise-wordmark> — только надпись KEPwise с точкой (без знака). Те же атрибуты: size, theme, animate. */
class KepwiseWordmark extends KepwiseLogo{connectedCallback(){super.connectedCallback();this.setAttribute('mark','false');}}
if(!customElements.get('kepwise-wordmark'))customElements.define('kepwise-wordmark',KepwiseWordmark);
})();