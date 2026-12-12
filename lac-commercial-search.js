/* OPTYKER_LAC_COMMERCIAL_SEARCH_20261212
   Scheda LAC › Prodotto, marchio «Commerciale»: sopra il menu del prodotto di ciascun occhio (OD e OS) compare la
   barra «Cerca la lente». Si scrive una parte del nome (anche più parole, in qualsiasi ordine; maiuscole, accenti
   e segni non contano, «1day» trova anche «1 Day» e «torica» anche «Toric») e si tocca la lente trovata, oppure
   si sceglie con ↑ ↓ e Invio.
   La lente va nel menu come se fosse stata scelta a mano: prezzo, costo definito e totale si aggiornano con il
   codice di sempre (evento change → lacProductRecalc) e il menu, sotto la barra, mostra la lente scelta.
   Le lenti si leggono dalle voci del menu (catalogo del sito o copia interna): nessuna chiamata di rete in più.
   La barra non ha id: la scheda salva solo i campi con un id dentro #lacPanel, quindi il testo cercato non entra
   mai nei dati della scheda. Con Esoform, Wave e TS la barra non compare e il menu resta com'era. */
(function(root){
'use strict';
var VERSION='20261212-lac-search1',BRAND='Commerciale',MAX=40;

/* ---------- Ricerca: funzioni pure, provate anche con node (tests/lac-commercial-search.test.cjs) ---------- */
// Minuscole, senza accenti, solo lettere e numeri separati da uno spazio.
function fold(v){
  var s=String(v==null?'':v).toLowerCase();
  try{s=s.normalize('NFD').replace(/[̀-ͯ]/g,'');}catch(e){}
  return s.replace(/[^a-z0-9]+/g,' ').replace(/^ +| +$/g,'');
}
// Voce del menu: «Nome lente — da 27,44 €» → nome e prezzo (il trattino lungo lo mette buildOptions).
function splitOption(text){
  var t=String(text==null?'':text).replace(/\s+/g,' ').replace(/^ | $/g,''),cut=t.lastIndexOf(' — ');
  return cut>0?{name:t.slice(0,cut),price:t.slice(cut+3)}:{name:t,price:''};
}
function prepare(list){
  var out=[],i,p,k;
  for(i=0;i<(list||[]).length;i++){
    p=list[i];if(!p||p.value==null||p.value==='')continue;
    k=fold(p.name);
    out.push({value:String(p.value),name:String(p.name==null?'':p.name),price:String(p.price==null?'':p.price),key:k,flat:k.replace(/ /g,''),order:out.length});
  }
  return out;
}
// I nomi del listino sono quasi tutti in inglese: le parole italiane più usate trovano anche la forma inglese
// («torica» trova «Toric», «mensili» anche «Monthly»). Le parole che finiscono per vocale provano anche senza
// l'ultima lettera («fusione» → «fusion»). La parola scritta così com'è vale sempre di più.
var ALIASES={
  torica:['toric'],toriche:['toric'],torico:['toric'],torici:['toric'],
  multifocale:['multifocal','multi focal'],multifocali:['multifocal','multi focal'],
  astigmatismo:['astigm'],astigmatica:['astigm'],astigmatiche:['astigm'],astigmatico:['astigm'],astigmatici:['astigm'],
  mensile:['mensil','month'],mensili:['mensil','month'],
  giornaliera:['day','dail'],giornaliere:['day','dail'],giornaliero:['day','dail'],giornalieri:['day','dail'],
  colorata:['color'],colorate:['color'],colorato:['color'],colorati:['color'],colore:['color'],colori:['color'],
  sferica:['spher'],sferiche:['spher'],sferico:['spher'],sferici:['spher'],
  presbiopia:['presb'],presbite:['presb'],presbiti:['presb']
};
function alternatives(w){
  var a=[w],extra=Object.prototype.hasOwnProperty.call(ALIASES,w)?ALIASES[w]:[],i;
  for(i=0;i<extra.length;i++)a.push(extra[i]);
  if(w.length>=5&&/[aeio]$/.test(w))a.push(w.slice(0,-1));
  return a;
}
// Inizio del nome 0, inizio di una parola 1, dentro una parola 2, solo togliendo gli spazi del nome 3
// («1day» in «1 Day»); -1 se manca.
function wordScore(item,w){
  var at=item.key.indexOf(w);
  if(at===0)return 0;
  if(at>0)return item.key.indexOf(' '+w)>=0?1:2;
  return item.flat.indexOf(w.replace(/ /g,''))>=0?3:-1;
}
// Ogni parola cercata deve esserci; punteggio più basso = più in alto nell'elenco dei risultati.
function rank(item,words){
  var total=0,i,j,alts,best,s;
  for(i=0;i<words.length;i++){
    alts=alternatives(words[i]);best=-1;
    for(j=0;j<alts.length;j++){s=wordScore(item,alts[j]);if(s>=0){s+=j?1:0;if(best<0||s<best)best=s;}}
    if(best<0)return -1;
    total+=best;
  }
  return total;
}
function match(list,query){
  var q=fold(query),words,hits=[],i,s;
  if(!q)return [];
  words=q.split(' ');
  for(i=0;i<list.length;i++){s=rank(list[i],words);if(s>=0)hits.push({item:list[i],score:s});}
  hits.sort(function(a,b){return a.score-b.score||a.item.key.length-b.item.key.length||a.item.order-b.item.order;});
  return hits.map(function(h){return h.item;});
}
// Tratti del nome originale da evidenziare: [inizio, fine) per ogni parola cercata, uniti se si sovrappongono.
function marks(name,query){
  var q=fold(query),chars='',ranges=[],out=[],i,j,c,w,at,words,alts;
  if(!q)return out;
  name=String(name==null?'':name);
  for(i=0;i<name.length;i++){c=fold(name.charAt(i));chars+=c.length===1?c:' ';}
  words=q.split(' ');
  for(i=0;i<words.length;i++){
    alts=alternatives(words[i]);
    for(j=0;j<alts.length;j++){
      w=alts[j];at=chars.indexOf(w);
      while(at>=0){ranges.push([at,at+w.length]);at=chars.indexOf(w,at+w.length);}
    }
  }
  ranges.sort(function(a,b){return a[0]-b[0]||a[1]-b[1];});
  for(i=0;i<ranges.length;i++){
    if(out.length&&ranges[i][0]<=out[out.length-1][1])out[out.length-1][1]=Math.max(out[out.length-1][1],ranges[i][1]);
    else out.push([ranges[i][0],ranges[i][1]]);
  }
  return out;
}

var API={version:VERSION,fold:fold,splitOption:splitOption,prepare:prepare,match:match,marks:marks};
if(typeof module==='object'&&module&&module.exports){module.exports=API;return;}
if(!root||!root.document||root.__optykerLacCommercialSearch)return;
root.__optykerLacCommercialSearch=VERSION;
root.OPTYKER_LAC_COMMERCIAL_SEARCH=API;

/* ---------- Barra nella scheda LAC ---------- */
var doc=root.document,UI={},timer=0,rebuilt={},
    EYES=[{key:'Od',tag:'OD',label:'occhio destro'},{key:'Os',tag:'OS',label:'occhio sinistro'}],
    ICON='<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" focusable="false"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M15.4 15.4 21 21" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
    // Gli stili generali dei campi della scheda (bordo, sfondo, altezza, testo 13px) valgono anche qui con
    // !important e due id: le regole della barra hanno quindi tre id (#mainApp #lacPanel #lacProductForm),
    // più la stessa regola con il solo #lacProductForm se la scheda fosse fuori da #mainApp.
    RULES=[
      ['.lacComSearch','margin:0 0 9px'],
      ['.lacComSearch[hidden],.lacComResults[hidden],.lacComSearchClear[hidden]','display:none!important'],
      ['.lacComSearchAnchor','position:relative'],
      ['.lacComSearchField','display:flex;align-items:center;gap:8px;min-height:42px;box-sizing:border-box;border:1px solid #9fc3e2;border-radius:10px;background:#f5f9fd;padding:0 5px 0 11px;transition:border-color .15s,box-shadow .15s,background .15s'],
      ['.lacComSearchField:focus-within','border-color:#479ae8;background:#fff;box-shadow:0 0 0 3px rgba(25,136,239,.13)'],
      ['.lacComSearchIcon','flex:none;display:flex;color:#1769aa'],
      ['input.lacComSearchInput,input.lacComSearchInput:focus','flex:1 1 auto!important;min-width:0!important;width:auto!important;height:40px!important;min-height:0!important;margin:0!important;border:0!important;border-radius:0!important;outline:0!important;background:transparent!important;box-shadow:none!important;padding:0!important;font-family:inherit!important;font-size:14px!important;font-weight:650!important;line-height:normal!important;color:#153c65!important;-webkit-appearance:none!important;appearance:none!important'],
      // :focus-visible in una regola a parte: dove non esiste (Safari vecchi) annullerebbe tutta la regola.
      ['input.lacComSearchInput:focus-visible','border:0!important;outline:0!important;box-shadow:none!important'],
      ['input.lacComSearchInput::placeholder','color:#7a90a5;font-weight:500;opacity:1'],
      ['input.lacComSearchInput::-webkit-search-cancel-button,input.lacComSearchInput::-webkit-search-decoration','-webkit-appearance:none;appearance:none'],
      ['button.lacComSearchClear','flex:none!important;display:flex!important;align-items:center;justify-content:center;width:32px!important;height:32px!important;min-width:0!important;min-height:0!important;margin:0!important;padding:0!important;border:0!important;border-radius:8px!important;background:transparent!important;box-shadow:none!important;color:#5d7690!important;font:inherit;font-size:20px!important;font-weight:500!important;line-height:1!important;cursor:pointer'],
      ['button.lacComSearchClear:hover','background:#e5eef6!important;color:#153c65!important'],
      ['button.lacComSearchClear:focus-visible','background:#e5eef6!important;color:#153c65!important'],
      ['.lacComResults','position:absolute;z-index:60;left:0;right:0;top:calc(100% + 5px);max-height:min(344px,52vh);overflow:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;box-sizing:border-box;background:#fff;border:1px solid #cfdce8;border-radius:12px;box-shadow:0 16px 38px rgba(16,45,72,.18);padding:5px'],
      ['button.lacComResult','display:flex!important;align-items:center;justify-content:space-between;gap:12px;width:100%!important;min-height:42px!important;height:auto!important;box-sizing:border-box;margin:0!important;padding:8px 10px!important;border:0!important;border-radius:8px!important;background:transparent!important;box-shadow:none!important;text-align:left;cursor:pointer;font:inherit;color:#1f3a52!important;outline:0!important'],
      ['button.lacComResult:hover,button.lacComResult.isActive','background:#e9f2fb!important'],
      ['button.lacComResult.isActive','box-shadow:inset 3px 0 0 #1769aa!important'],
      ['.lacComResultName','min-width:0;font-size:13px;font-weight:650;line-height:1.3;overflow-wrap:anywhere'],
      ['.lacComResultName mark','background:#ffe9a8;color:inherit;border-radius:3px;padding:0 1px'],
      ['.lacComResultNow','display:inline-block;margin-left:7px;padding:1px 6px;border-radius:999px;background:#e3f3ea;color:#1f6840;font-size:10px;font-weight:800;letter-spacing:.2px;vertical-align:1px'],
      ['.lacComResultPrice','flex:none;font-size:12px;font-weight:850;color:#1769aa;white-space:nowrap'],
      ['.lacComEmpty','padding:11px 10px;font-size:12.5px;line-height:1.45;color:#4f6880'],
      ['.lacComMore','margin-top:4px;padding:8px 10px 6px;border-top:1px solid #edf1f5;font-size:11.5px;color:#6b7f90'],
      ['.lacComSearchStatus','margin-top:5px;font-size:11.5px;line-height:1.35;color:#5d7690'],
      ['.lacComSearchStatus:empty','display:none'],
      ['.lacComSearchStatus.isDone','color:#1f6840;font-weight:750'],
      // Con i risultati aperti il conteggio resta solo per i lettori di schermo (sotto l'elenco si vedrebbe a metà).
      ['.lacComSearchStatus.isUnder','position:absolute!important;width:1px!important;height:1px!important;margin:0!important;overflow:hidden!important;clip:rect(0 0 0 0)!important;white-space:nowrap!important'],
      // I bordi del menu sono !important: l'evidenza della lente appena scelta usa il contorno.
      ['select.lacComPicked','animation:lacComPicked 1.6s ease;outline-offset:2px']
    ],
    CSS=css(RULES)
      +'@keyframes lacComPicked{0%{outline:3px solid rgba(47,138,87,0)}18%{outline:3px solid rgba(47,138,87,.5)}100%{outline:3px solid rgba(47,138,87,0)}}'
      +'@media (pointer:coarse){'+css([['input.lacComSearchInput,input.lacComSearchInput:focus','font-size:16px!important'],['button.lacComResult','min-height:48px!important']])+'}'
      +'@media (prefers-reduced-motion:reduce){'+css([['select.lacComPicked','animation:none'],['.lacComSearchField','transition:none']])+'}';
function css(rules){
  var out='',i,j,parts,sel;
  for(i=0;i<rules.length;i++){
    parts=rules[i][0].split(',');sel=[];
    for(j=0;j<parts.length;j++){parts[j]=parts[j].replace(/^\s+|\s+$/g,'');sel.push('#lacProductForm '+parts[j],'#mainApp #lacPanel #lacProductForm '+parts[j]);}
    out+=sel.join(',')+'{'+rules[i][1]+'}';
  }
  return out;
}

function E(id){return doc.getElementById(id);}
function txt(v){return String(v==null?'':v).replace(/\s+/g,' ').replace(/^ | $/g,'');}
function el(tag,cls,text){var n=doc.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;}
function selectOf(eye){return E('lac'+eye.key+'Product');}
function isCommercial(){
  var b=E('lacSelectedBrand'),btn;
  if(b)return txt(b.textContent)===BRAND;
  btn=E('lacBrandCommerciale');return !!btn&&/(^|\s)active(\s|$)/.test(btn.className);
}
function lenses(eye){
  var s=selectOf(eye),a=[],i,o,p;
  if(!s)return a;
  for(i=0;i<s.options.length;i++){o=s.options[i];if(!o.value)continue;p=splitOption(o.textContent);a.push({value:o.value,name:p.name,price:p.price});}
  return prepare(a);
}
function style(){
  if(E('optykerLacComSearchCss'))return;
  var st=el('style');st.id='optykerLacComSearchCss';st.textContent=CSS;(doc.head||doc.documentElement).appendChild(st);
}
function setStatus(ui,msg,done){ui.status.textContent=msg||'';ui.status.className='lacComSearchStatus'+(done?' isDone':'')+(ui.list.hidden?'':' isUnder');}
function paint(node,name,query){
  var parts=marks(name,query),pos=0,i,m;
  for(i=0;i<parts.length;i++){
    if(parts[i][0]>pos)node.appendChild(doc.createTextNode(name.slice(pos,parts[i][0])));
    m=el('mark',null,name.slice(parts[i][0],parts[i][1]));node.appendChild(m);pos=parts[i][1];
  }
  if(pos<name.length)node.appendChild(doc.createTextNode(name.slice(pos)));
}
function close(ui){
  ui.list.hidden=true;ui.list.textContent='';ui.hits=[];ui.active=-1;ui.status.className=ui.status.className.replace(/ isUnder\b/g,'');
  ui.input.setAttribute('aria-expanded','false');ui.input.removeAttribute('aria-activedescendant');
}
function reset(ui){ui.input.value='';ui.clear.hidden=true;close(ui);setStatus(ui,'');}
function highlight(ui){
  var rows=ui.list.querySelectorAll('.lacComResult'),i,on;
  for(i=0;i<rows.length;i++){
    on=i===ui.active;rows[i].className='lacComResult'+(on?' isActive':'');rows[i].setAttribute('aria-selected',on?'true':'false');
    if(on){ui.input.setAttribute('aria-activedescendant',rows[i].id);try{rows[i].scrollIntoView({block:'nearest'});}catch(e){}}
  }
  if(ui.active<0)ui.input.removeAttribute('aria-activedescendant');
}
function render(ui,query){
  var s=selectOf(ui.eye),current=s?s.value:'',n=Math.min(ui.hits.length,MAX),i,b,name,count;
  ui.list.textContent='';
  if(!ui.hits.length)ui.list.appendChild(el('div','lacComEmpty','Nessuna lente trovata per «'+txt(query)+'». Prova con una parte del nome, per esempio la marca.'));
  for(i=0;i<n;i++){
    b=el('button','lacComResult');b.type='button';b.tabIndex=-1;b.id='lacComOption'+ui.eye.key+i;
    b.setAttribute('role','option');b.setAttribute('aria-selected','false');b.setAttribute('data-lac-com-index',String(i));
    name=el('span','lacComResultName');paint(name,ui.hits[i].name,query);
    if(ui.hits[i].value===current)name.appendChild(el('span','lacComResultNow','già scelta'));
    b.appendChild(name);b.appendChild(el('span','lacComResultPrice',ui.hits[i].price));
    ui.list.appendChild(b);
  }
  if(ui.hits.length>n)ui.list.appendChild(el('div','lacComMore','Altre '+(ui.hits.length-n)+' lenti: continua a scrivere per restringere.'));
  ui.list.hidden=false;ui.list.scrollTop=0;ui.input.setAttribute('aria-expanded','true');
  highlight(ui);
  count=ui.hits.length;
  setStatus(ui,count?(count===1?'1 lente trovata':count+' lenti trovate'):'',false);
}
function run(ui){
  var q=ui.input.value;
  ui.clear.hidden=!q;
  if(!txt(q)){close(ui);setStatus(ui,'');return;}
  ui.hits=match(lenses(ui.eye),q);ui.active=-1;
  render(ui,q);
}
function flash(s){
  s.classList.remove('lacComPicked');void s.offsetWidth;s.classList.add('lacComPicked');
  setTimeout(function(){s.classList.remove('lacComPicked');},1700);
}
function choose(ui,item){
  var s=selectOf(ui.eye),found=false,i,ev;
  if(!s||!item)return;
  for(i=0;i<s.options.length;i++)if(s.options[i].value===item.value){found=true;break;}
  if(!found){close(ui);setStatus(ui,'Questa lente non è più nel listino: cerca di nuovo.',false);return;}
  s.value=item.value;
  // Come una scelta fatta a mano nel menu: onchange="lacProductRecalc()" e gli altri moduli che ascoltano change.
  ui.picking=true;
  try{s.dispatchEvent(new Event('change',{bubbles:true}));}
  catch(e){try{ev=doc.createEvent('HTMLEvents');ev.initEvent('change',true,false);s.dispatchEvent(ev);}catch(e2){if(typeof root.lacProductRecalc==='function')root.lacProductRecalc();}}
  ui.picking=false;
  ui.input.value='';ui.clear.hidden=true;close(ui);
  setStatus(ui,'Lente inserita per '+ui.eye.tag+': '+item.name,true);
  flash(s);
  try{ui.input.blur();}catch(e3){}
}
function key(ui,ev){
  var k=ev.key,last=Math.min(ui.hits.length,MAX)-1;
  if(k==='ArrowDown'||k==='Down'){
    ev.preventDefault();if(ui.list.hidden)run(ui);
    if(ui.hits.length){ui.active=Math.min(ui.active+1,Math.min(ui.hits.length,MAX)-1);highlight(ui);}
  }else if(k==='ArrowUp'||k==='Up'){
    if(ui.hits.length&&!ui.list.hidden){ev.preventDefault();ui.active=ui.active<=0?0:ui.active-1;highlight(ui);}
  }else if(k==='Enter'){
    ev.preventDefault();
    if(ui.list.hidden){run(ui);return;}
    if(ui.hits.length)choose(ui,ui.hits[ui.active>=0&&ui.active<=last?ui.active:0]);
  }else if(k==='Escape'||k==='Esc'){
    if(!ui.list.hidden){ev.preventDefault();ev.stopPropagation();close(ui);}
    else if(ui.input.value){ev.preventDefault();ev.stopPropagation();reset(ui);}
  }
}
function bind(ui){
  ui.input.addEventListener('input',function(){run(ui);});
  ui.input.addEventListener('focus',function(){if(txt(ui.input.value)&&ui.list.hidden)run(ui);});
  ui.input.addEventListener('keydown',function(ev){key(ui,ev);});
  ui.input.addEventListener('blur',function(){setTimeout(function(){if(doc.activeElement!==ui.input)close(ui);},220);});
  ui.clear.addEventListener('click',function(){reset(ui);try{ui.input.focus();}catch(e){}});
  // Il tocco su una lente non deve togliere il fuoco alla barra prima del click.
  ui.list.addEventListener('mousedown',function(ev){ev.preventDefault();});
  ui.list.addEventListener('click',function(ev){
    var b=ev.target&&ev.target.closest?ev.target.closest('.lacComResult'):null;
    if(!b||!ui.list.contains(b))return;
    choose(ui,ui.hits[Number(b.getAttribute('data-lac-com-index'))]);
  });
  // Scelta fatta a mano nel menu: il messaggio «Lente inserita» non vale più.
  ui.select.addEventListener('change',function(){if(!ui.picking)setStatus(ui,'');});
}
function build(eye){
  var s=selectOf(eye),ui=UI[eye.key],wrap,anchor,field,icon,input,clear,list,status;
  if(!s||!s.parentNode)return null;
  if(ui&&ui.select===s&&doc.documentElement.contains(ui.root))return ui;
  if(ui&&ui.root.parentNode)ui.root.parentNode.removeChild(ui.root);
  wrap=el('div','lacComSearch');wrap.setAttribute('data-lac-com-search',eye.key);wrap.hidden=true;
  anchor=el('div','lacComSearchAnchor');field=el('div','lacComSearchField');
  icon=el('span','lacComSearchIcon');icon.innerHTML=ICON;
  // Nessun id: la scheda salva solo i campi con un id, quindi il testo cercato resta fuori dai dati.
  input=el('input','lacComSearchInput');input.type='search';
  input.placeholder='Cerca la lente: es. oasys, biofinity toric';
  input.setAttribute('aria-label','Cerca lente commerciale per '+eye.tag+' ('+eye.label+')');
  input.setAttribute('role','combobox');input.setAttribute('aria-autocomplete','list');input.setAttribute('aria-expanded','false');
  input.setAttribute('aria-controls','lacComResults'+eye.key);input.setAttribute('autocomplete','off');input.setAttribute('autocorrect','off');
  input.setAttribute('autocapitalize','none');input.setAttribute('spellcheck','false');input.setAttribute('enterkeyhint','search');
  input.setAttribute('data-lac-com-input',eye.key);
  clear=el('button','lacComSearchClear','×');clear.type='button';clear.hidden=true;clear.setAttribute('aria-label','Cancella la ricerca '+eye.tag);
  list=el('div','lacComResults');list.id='lacComResults'+eye.key;list.hidden=true;
  list.setAttribute('role','listbox');list.setAttribute('aria-label','Lenti trovate per '+eye.tag);
  status=el('div','lacComSearchStatus');status.setAttribute('aria-live','polite');
  field.appendChild(icon);field.appendChild(input);field.appendChild(clear);
  anchor.appendChild(field);anchor.appendChild(list);wrap.appendChild(anchor);wrap.appendChild(status);
  s.parentNode.insertBefore(wrap,s);
  ui={eye:eye,select:s,root:wrap,input:input,clear:clear,list:list,status:status,hits:[],active:-1,picking:false};
  UI[eye.key]=ui;bind(ui);
  return ui;
}
function sync(){
  var on=isCommercial(),i,ui;
  timer=0;
  for(i=0;i<EYES.length;i++){
    ui=build(EYES[i]);if(!ui)continue;
    if(ui.root.hidden===on){ui.root.hidden=!on;reset(ui);}
    else if(rebuilt[EYES[i].key])reset(ui); // listino ricaricato: nuova scheda, nuovo marchio o catalogo del sito
    rebuilt[EYES[i].key]=false;
  }
}
function later(){if(!timer)timer=setTimeout(sync,0);}
function start(){
  var form=E('lacProductForm');
  if(!form||!root.MutationObserver)return false;
  style();
  new root.MutationObserver(function(recs){
    var relevant=false,i,j,t;
    for(i=0;i<recs.length;i++){
      t=recs[i].target;if(t&&t.nodeType!==1)t=t.parentNode;
      if(!t||(t.closest&&t.closest('.lacComSearch')))continue;
      for(j=0;j<EYES.length;j++)if(t===selectOf(EYES[j]))rebuilt[EYES[j].key]=true;
      relevant=true;
    }
    if(relevant)later();
  }).observe(form,{childList:true,subtree:true,characterData:true});
  doc.addEventListener(root.PointerEvent?'pointerdown':'mousedown',function(ev){
    var t=ev.target,i,ui;
    for(i=0;i<EYES.length;i++){ui=UI[EYES[i].key];if(ui&&!ui.list.hidden&&!(t&&ui.root.contains(t)))close(ui);}
  },true);
  sync();
  return true;
}
function boot(){
  if(start())return;
  var tries=0,t=setInterval(function(){if(start()||++tries>=60)clearInterval(t);},500);
}
if(doc.readyState==='loading')doc.addEventListener('DOMContentLoaded',boot);else boot();
})(typeof window!=='undefined'?window:this);
