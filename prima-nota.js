/* Optyker · Amministrazione · Prima nota · 20261203-primanota2
 * OPTYKER_PRIMA_NOTA_20261203
 * Voce «Prima nota» nella barra di Amministrazione (account Amministratore):
 *  - incassi giorno per giorno divisi per metodo (Contanti, POS / Carte, PagoDil, PagoLight, Alma, Bonifico, Altro);
 *  - riporto: in alto i totali dal 1° gennaio al mese precedente, in fondo il progressivo da riportare al mese dopo;
 *  - si passa da un mese all'altro con le frecce o con Anno e Mese, fino al primo giorno registrato (anche in Focus);
 *  - cassa contanti dalle chiusure: fondo, contati, cassaforte, banca e fondo riportato al giorno dopo;
 *  - Excel (.xlsx): «Scarica tutto» (tutti i mesi in un file: riepilogo, un foglio per mese con riporto, movimenti e
 *    cassa), oppure solo l'anno o solo il mese visualizzato.
 * Prima del passaggio a Optyker (12/09/2026) la cassa era su Focus: per quei giorni c'è il totale incassato
 * (colonna «Focus»), perché l'esportazione di Focus non contiene la divisione per metodo.
 * Dati: API optyker-prima-nota-api con il token di Amministrazione (lo stesso di Corrispettivi). */
(function(){
  'use strict';
  if(window.__OPTYKER_PRIMA_NOTA_20261203__)return;
  window.__OPTYKER_PRIMA_NOTA_20261203__=true;

  var VERSION='20261203-primanota2';
  var API='https://whgziwaegjzqsgcntesr.supabase.co/functions/v1/optyker-prima-nota-api';
  var TOKEN_KEY='optyker_billing_admin_token';
  var NAV_ID='optykerPrimaNotaNav',PANEL_ID='optykerPrimaNotaPanel';
  var COMPANY='Ottica Visual Care · Mologni Company S.r.l.';
  var MONTHS=['','Gennaio','Febbraio','Marzo','Aprile','Maggio','Giugno','Luglio','Agosto','Settembre','Ottobre','Novembre','Dicembre'];
  var MONTHS_LOW=['','gennaio','febbraio','marzo','aprile','maggio','giugno','luglio','agosto','settembre','ottobre','novembre','dicembre'];
  var DAYS=['dom','lun','mar','mer','gio','ven','sab'];
  var DAYS_LONG=['domenica','lunedì','martedì','mercoledì','giovedì','venerdì','sabato'];
  var COLS=[
    {k:'cash',h:'Contanti'},
    {k:'card',h:'POS / Carte'},
    {k:'pagodil',h:'PagoDil'},
    {k:'pagolight',h:'PagoLight'},
    {k:'alma',h:'Alma'},
    {k:'bank',h:'Bonifico'},
    {k:'other',h:'Altro'},
    {k:'legacy',h:'Focus',x:'Focus (non diviso)',title:'Incasso del giorno registrato in Focus, senza divisione per metodo'}
  ];
  var ALWAYS={cash:1,card:1,pagodil:1};
  var STAGES={deposit:'Acconto',balance:'Saldo',delivery_balance:'Saldo alla consegna',full:'Pagamento'};
  var METHOD_LABEL={cash:'Contanti',card:'POS / Carte',mixed:'Contanti + carta',pagodil:'PagoDil',pagolight:'PagoLight',alma:'Alma',bank:'Bonifico',transfer:'Bonifico',other:'Altro'};

  var S={active:false,year:0,month:0,data:null,meta:null,error:'',loading:false,seq:0,day:'',exporting:''};

  /* ---------- Utilità ---------- */
  function E(id){return document.getElementById(id)}
  function esc(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
  function num(v){var n=Number(v);return isFinite(n)?n:0}
  function r2(v){return Math.round((num(v)+Number.EPSILON)*100)/100}
  // Sempre col separatore delle migliaia (4.720,00 €), anche dove Intl lo omette per le cifre da quattro.
  function euro(v){var n=r2(v),neg=n<0,s=Math.abs(n).toFixed(2).split('.');return (neg?'-':'')+s[0].replace(/\B(?=(\d{3})+(?!\d))/g,'.')+','+s[1]+' €'}
  function money(v){return Math.abs(num(v))<0.005?'<span class="opnZero">—</span>':esc(euro(v))}
  function pad(n){return (n<10?'0':'')+n}
  function iso(y,m,d){return y+'-'+pad(m)+'-'+pad(d)}
  function parts(s){var m=/^(\d{4})-(\d{2})-(\d{2})/.exec(String(s||''));return m?{y:+m[1],m:+m[2],d:+m[3]}:null}
  function dow(s){var p=parts(s);return p?new Date(Date.UTC(p.y,p.m-1,p.d)).getUTCDay():0}
  function dIt(s){var p=parts(s);return p?pad(p.d)+'/'+pad(p.m)+'/'+p.y:''}
  function dShort(s){var p=parts(s);return p?DAYS[dow(s)]+' '+pad(p.d)+'/'+pad(p.m):''}
  function dLong(s){var p=parts(s);return p?DAYS_LONG[dow(s)]+' '+p.d+' '+MONTHS_LOW[p.m]+' '+p.y:''}
  function lastDay(y,m){return new Date(Date.UTC(y,m,0)).getUTCDate()}
  function monthRange(y,m){return {from:iso(y,m,1),to:iso(y,m,lastDay(y,m))}}
  function prevYm(y,m){return m===1?{y:y-1,m:12}:{y:y,m:m-1}}
  function nextYm(y,m){return m===12?{y:y+1,m:1}:{y:y,m:m+1}}
  function ymKey(y,m){return y*12+m}
  function romeToday(){
    try{var p=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()),v={};p.forEach(function(x){v[x.type]=x.value});return {iso:v.year+'-'+v.month+'-'+v.day,y:+v.year,m:+v.month}}
    catch(e){var d=new Date();return {iso:iso(d.getFullYear(),d.getMonth()+1,d.getDate()),y:d.getFullYear(),m:d.getMonth()+1}}
  }
  function hm(at){try{return new Date(at).toLocaleTimeString('it-IT',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Rome'})}catch(e){return ''}}
  function token(){try{return sessionStorage.getItem(TOKEN_KEY)||''}catch(e){return ''}}
  function zero(){var o={};COLS.forEach(function(c){o[c.k]=0});return o}
  function rowTotal(o){return r2(COLS.reduce(function(s,c){return s+num(o[c.k])},0))}
  function addInto(acc,o){COLS.forEach(function(c){acc[c.k]=r2(num(acc[c.k])+num(o[c.k]))});return acc}
  function methodLabel(mv){
    var m=String(mv&&mv.method||'');
    if(m==='mixed'&&mv.parts&&typeof mv.parts==='object'){var keys=Object.keys(mv.parts);if(keys.length)return keys.map(function(k){return (METHOD_LABEL[k]||k)+' '+euro(mv.parts[k])}).join(' + ')}
    return METHOD_LABEL[m]||m||'—'
  }
  function toast(msg,type){
    var t=E('opnToast');if(!t){t=document.createElement('div');t.id='opnToast';t.className='opnToast';t.setAttribute('role','status');document.body.appendChild(t)}
    t.className='opnToast'+(type==='error'?' opnToastError':type==='ok'?' opnToastOk':'');t.textContent=msg;t.style.display='block';clearTimeout(t.__h);t.__h=setTimeout(function(){t.style.display='none'},4500)
  }

  function api(payload){
    var t=token();
    if(!t){var a=new Error('Sessione di Amministrazione non disponibile: esci e accedi di nuovo.');a.auth=true;return Promise.reject(a)}
    return fetch(API,{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+t},body:JSON.stringify({action:'prima_nota',payload:payload})})
      .then(function(r){return r.json().catch(function(){return null}).then(function(x){
        if(r.status===401){var e=new Error('Sessione di Amministrazione scaduta: esci e accedi di nuovo.');e.auth=true;throw e}
        if(!r.ok||!x||x.ok!==true)throw new Error((x&&x.error)||('Server '+r.status));
        return x.data||{}
      })})
  }

  /* ---------- Calcoli ---------- */
  // Mesi (dal più vecchio) con giorni, totali, riporto e progressivo dell'anno. carry = riporto del primo anno.
  function monthsOf(data){
    var map={},list=[];
    (data.days||[]).forEach(function(d){var p=parts(d.d);if(!p)return;var k=p.y+'-'+pad(p.m);
      if(!map[k]){map[k]={y:p.y,m:p.m,key:k,days:[]};list.push(map[k])}map[k].days.push(d)});
    list.sort(function(a,b){return ymKey(a.y,a.m)-ymKey(b.y,b.m)});
    var c=data.carry||{},first=parts(data.from),running=zero(),year=null;
    list.forEach(function(mo){
      if(mo.y!==year){year=mo.y;running=zero();if(first&&first.y===mo.y)addInto(running,c)}
      mo.carry=addInto(zero(),running);
      mo.totals=zero();mo.n=0;mo.days.forEach(function(d){addInto(mo.totals,d);mo.n+=num(d.n)});
      mo.out=addInto(addInto(zero(),mo.carry),mo.totals);
      running=addInto(zero(),mo.out)
    });
    return list
  }
  function visibleCols(month){
    return COLS.filter(function(c){
      if(ALWAYS[c.k])return true;
      if(Math.abs(num(month.carry[c.k]))>=0.005||Math.abs(num(month.totals[c.k]))>=0.005)return true;
      return false
    })
  }
  function currentMonth(){
    var d=S.data||{};
    var mo={y:S.year,m:S.month,days:(d.days||[]).slice(),carry:addInto(zero(),d.carry||{}),totals:zero(),n:0};
    mo.days.forEach(function(x){addInto(mo.totals,x);mo.n+=num(x.n)});
    mo.out=addInto(addInto(zero(),mo.carry),mo.totals);
    return mo
  }

  /* ---------- Stile ---------- */
  function css(){
    if(E('optykerPrimaNotaCss'))return;
    var s=document.createElement('style');s.id='optykerPrimaNotaCss';s.textContent=
    '.opn{padding:22px 26px;background:#fff;border:1px solid #e4e4e7;border-radius:18px;margin:0 0 18px;color:#18181b}'+
    '.opn h2{margin:2px 0 4px;font-size:26px;line-height:1.15}.opn h3{margin:4px 0 10px;font-size:17px}'+
    '.opnEyebrow{font-size:11px;font-weight:800;letter-spacing:.12em;color:#8C1D33;text-transform:uppercase}'+
    '.opnSub{color:#52525b;font-size:13px;margin:0 0 14px;max-width:980px;line-height:1.45}'+
    '.opnBar{display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;margin:12px 0 16px}'+
    '.opnBar label{display:flex;flex-direction:column;gap:4px;font-size:12px;font-weight:700;color:#52525b}'+
    '.opnBar select{padding:9px 10px;border:1px solid #d4d4d8;border-radius:10px;font:inherit;background:#fff;min-width:110px;color:#18181b}'+
    '.opnBtn{padding:10px 14px;border:1px solid #d4d4d8;border-radius:10px;background:#fff;color:#18181b;font:inherit;font-weight:800;cursor:pointer;line-height:1.1}'+
    '.opnBtn:hover{background:#f4f4f5}.opnBtn:disabled{opacity:.45;cursor:default}.opnBtnDark{background:#18181b;border-color:#18181b;color:#fff}'+
    '.opnBtnPrimary{background:#8C1D33;border-color:#8C1D33;color:#fff}.opnBtnPrimary:hover{background:#7a182c}.opnBtnArrow{min-width:44px;font-size:18px;padding:8px 12px}'+
    '.opnSpacer{flex:1 1 auto}.opnExport{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.opnExportLabel{font-size:12px;font-weight:700;color:#52525b;margin-right:2px}'+
    '.opnKpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(168px,1fr));gap:10px;margin:0 0 16px}'+
    '.opnKpi{border:1px solid #e4e4e7;border-radius:14px;padding:12px 14px;background:#fafaf9;min-width:0}'+
    '.opnKpi span{display:block;font-size:11px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:#71717a}'+
    '.opnKpi b{display:block;font-size:20px;margin-top:4px;white-space:nowrap;font-variant-numeric:tabular-nums}.opnKpi small{display:block;color:#71717a;font-size:12px;margin-top:2px}'+
    '.opnKpiMain{background:#fbf3f5;border-color:#ecd3da}.opnKpiMain b{color:#8C1D33}'+
    '.opnWrap{overflow:auto;border:1px solid #e4e4e7;border-radius:14px;margin:0 0 10px;-webkit-overflow-scrolling:touch}'+
    '.opnTbl{width:100%;border-collapse:separate;border-spacing:0;font-size:12.5px}'+
    '.opnTbl th{background:#f4f4f5;text-align:left;padding:9px 7px;font-size:11px;letter-spacing:.04em;text-transform:uppercase;color:#52525b;border-bottom:1px solid #e4e4e7;vertical-align:bottom;line-height:1.25;white-space:normal}.opnTbl th.opnN{min-width:64px}'+
    '.opnTbl td{padding:9px 7px;border-bottom:1px solid #f0f0f0;vertical-align:top;background:#fff}.opnTbl td.opnNoteCell{min-width:180px}'+
    '.opnTbl th:first-child,.opnTbl td:first-child{position:sticky;left:0;z-index:1}.opnTbl th:first-child{background:#f4f4f5}'+
    '.opnTbl .opnN{text-align:right;font-variant-numeric:tabular-nums}.opnTbl td.opnN{white-space:nowrap}.opnTbl td.opnDay{white-space:nowrap;font-weight:700}.opnTbl td.opnDay small{white-space:normal;max-width:150px;min-width:110px}'+
    '.opnTbl tr.opnDayRow{cursor:pointer}.opnTbl tr.opnDayRow:hover td{background:#fbf7f8}.opnTbl tr.opnDayRow:focus{outline:none}.opnTbl tr.opnDayRow:focus td{background:#f6eaee}'+
    '.opnTbl tr.opnSel td{background:#f6eaee}.opnTbl tr.opnSel td:first-child{box-shadow:inset 3px 0 0 #8C1D33}'+
    '.opnTbl tr.opnCarry td{background:#fbf8f3;font-style:italic;color:#3f3f46}.opnTbl tr.opnCarry td.opnDay{font-style:normal}'+
    '.opnTbl tr.opnTot td{background:#fafaf9;font-weight:800;border-top:2px solid #e4e4e7}'+
    '.opnTbl tr.opnOut td{background:#fbf3f5;font-weight:800;color:#5b1222}.opnTbl tr.opnOut td:first-child{box-shadow:inset 3px 0 0 #8C1D33}'+
    '.opnTbl .opnProg{color:#52525b}.opnTbl small{display:block;font-weight:500;color:#71717a;font-style:normal}'+
    '.opnZero{color:#c4c4c8}.opnFocus{color:#6b5a2e}.opnTag{display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:800;background:#fff4e0;color:#8a5300;margin-left:6px;font-style:normal}'+
    '.opnTagOk{background:#e8f5ec;color:#256b3c}.opnTagInfo{background:#eef2ff;color:#3842a8}'+
    '.opnHint{font-size:12px;color:#71717a;margin:4px 0 0}.opnNote{font-size:12.5px;color:#57534e;background:#fbf8f3;border:1px solid #efe7da;border-radius:12px;padding:10px 12px;margin:10px 0 0;line-height:1.45}'+
    '.opnDetail{margin:14px 0 0;border:1px solid #ecd3da;border-radius:14px;padding:14px 16px;background:#fff}'+
    '.opnDetailHead{display:flex;justify-content:space-between;align-items:flex-start;gap:10px;margin:0 0 10px}.opnDetailHead h3{margin:0}.opnDetailHead small{display:block;color:#71717a;font-size:12.5px;margin-top:3px}'+
    '.opnEmpty{padding:18px;color:#71717a;text-align:center}.opnErr{color:#b42318;padding:12px;font-weight:700}.opnLoading{padding:22px;color:#71717a}'+
    '.opnNeg{color:#b42318}.opnPos{color:#256b3c}'+
    '.opnToast{position:fixed;right:22px;bottom:22px;z-index:100000;max-width:420px;padding:12px 16px;border-radius:12px;background:#18181b;color:#fff;font-weight:700;box-shadow:0 10px 30px rgba(0,0,0,.18);display:none}'+
    '.opnToastError{background:#b42318}.opnToastOk{background:#256b3c}'+
    '@media(max-width:760px){.opn{padding:16px 14px}.opn h2{font-size:22px}.opnKpi b{font-size:18px}.opnSpacer{display:none}}';
    document.head.appendChild(s)
  }

  /* ---------- Barra laterale e pannello ---------- */
  function isAdmin(){return !!window.OPTYKER_BILLING_ADMIN}
  function ensureNav(){
    var g=E('optykerBillingNavGroup');if(!g)return null;
    var b=E(NAV_ID);
    if(!b){
      b=document.createElement('button');b.id=NAV_ID;b.type='button';b.className='moduleBtn';b.textContent='Prima nota';
      b.title='Prima nota · incassi giorno per giorno per metodo di pagamento, con riporto mese per mese ed Excel';
      b.addEventListener('click',function(ev){ev.preventDefault();open()})
    }
    var after=E('otkTurnNav');
    if(after&&after.parentNode===g){if(b.previousSibling!==after)g.insertBefore(b,after.nextSibling)}
    else if(b.parentNode!==g){var before=E('optykerAdminCashNav')||E('optykerOfficeAdminNav')||E('optykerBillingSettingsNav');if(before&&before.parentNode===g)g.insertBefore(b,before);else g.appendChild(b)}
    return b
  }
  function ensurePanel(){
    var p=E(PANEL_ID);if(p)return p;
    var billing=E('optykerBillingPanel');if(!billing||!billing.parentNode)return null;
    p=document.createElement('div');p.id=PANEL_ID;p.className='panel optykerPrimaNotaPanel';p.style.setProperty('display','none','important');
    p.innerHTML='<div class="opn" id="opnMain"></div><div class="opn" id="opnCash" hidden></div>';
    billing.parentNode.insertBefore(p,billing.nextSibling);
    p.addEventListener('click',onPanelClick);
    p.addEventListener('change',onPanelChange);
    p.addEventListener('keydown',function(ev){
      var tr=ev.target&&ev.target.closest?ev.target.closest('tr[data-day]'):null;
      if(tr&&(ev.key==='Enter'||ev.key===' ')){ev.preventDefault();selectDay(tr.getAttribute('data-day'))}
    });
    return p
  }
  function hideOthers(){
    document.querySelectorAll('.panel').forEach(function(x){if(x.id!==PANEL_ID)x.style.setProperty('display','none','important')});
    ['dashboardPanel','analysisPanel','prescriptionPanel','visualExamPanel','indicationsPanel','hearingPanel','clientsPanel','onlineOrdersPanel','lacPanel','analysisTabs','optykerLaboratoryPanel','optykerBillingPanel','optykerSettingsPanel','reportSectionTop'].forEach(function(id){var x=E(id);if(x)x.style.setProperty('display','none','important')})
  }
  function open(){
    if(!isAdmin())return;
    css();var p=ensurePanel();if(!p)return;
    window.OPTYKER_ADMIN_CASH_ACTIVE=false;document.body.classList.remove('optykerAdminCashMode');
    hideOthers();p.style.setProperty('display','block','important');S.active=true;
    document.querySelectorAll('#optykerBillingNavGroup button').forEach(function(b){b.classList.remove('active')});
    var n=ensureNav();if(n)n.classList.add('active');
    try{window.scrollTo(0,0)}catch(e){}
    if(!S.year){var t=romeToday();S.year=t.y;S.month=t.m}
    load()
  }
  function close(){
    if(!S.active)return;S.active=false;
    var n=E(NAV_ID);if(n)n.classList.remove('active');
    var p=E(PANEL_ID);if(p)p.style.setProperty('display','none','important')
  }

  /* ---------- Caricamento ---------- */
  function load(){
    var seq=++S.seq,r=monthRange(S.year,S.month);
    // Un altro mese: niente numeri del mese prima mentre arrivano quelli nuovi.
    if(S.data&&(S.data.from!==r.from||S.data.to!==r.to))S.data=null;
    S.loading=true;S.error='';S.day='';render();
    api({from:r.from,to:r.to,movements:true}).then(function(d){
      if(seq!==S.seq)return;
      S.data=d;S.meta={first_day:d.first_day,last_day:d.last_day,optyker_start:d.optyker_start,focus_end:d.focus_end};
    }).catch(function(e){
      if(seq!==S.seq)return;
      S.data=null;S.error=e&&e.message||'Errore';
    }).finally(function(){if(seq===S.seq){S.loading=false;render()}})
  }
  function go(y,m){S.year=y;S.month=m;load()}
  function bounds(){
    var t=romeToday(),first=S.meta&&parts(S.meta.first_day);
    return {min:first?ymKey(first.y,first.m):ymKey(2023,1),max:ymKey(t.y,t.m),firstY:first?first.y:2023,lastY:t.y}
  }

  /* ---------- Disegno ---------- */
  function yearOptions(){var b=bounds(),h='',y;for(y=b.lastY;y>=b.firstY;y--)h+='<option value="'+y+'"'+(y===S.year?' selected':'')+'>'+y+'</option>';if(S.year<b.firstY||S.year>b.lastY)h+='<option value="'+S.year+'" selected>'+S.year+'</option>';return h}
  function monthOptions(){var h='',m;for(m=1;m<=12;m++)h+='<option value="'+m+'"'+(m===S.month?' selected':'')+'>'+MONTHS[m]+'</option>';return h}
  function exportButton(kind,label,title,primary){
    var busy=S.exporting===kind;
    return '<button type="button" class="opnBtn'+(primary?' opnBtnPrimary':'')+'" data-export="'+kind+'" title="'+esc(title)+'"'+(S.exporting?' disabled':'')+'>'+(busy?'Preparazione…':esc(label))+'</button>'
  }
  function exportButtons(){
    var first=S.meta&&parts(S.meta.first_day),since=first?MONTHS_LOW[first.m]+' '+first.y:'il primo mese registrato';
    return '<div class="opnExport" role="group" aria-label="Scarica in Excel"><span class="opnExportLabel">Scarica in Excel</span>'+
      exportButton('all','Scarica tutto','Tutti i mesi da '+since+' a oggi in un solo file: riepilogo, un foglio per mese, movimenti e cassa contanti',true)+
      exportButton('year','Anno '+S.year,'Solo i mesi del '+S.year+', con riepilogo, movimenti e cassa contanti',false)+
      exportButton('month','Solo '+MONTHS_LOW[S.month]+' '+S.year,'Solo il mese visualizzato, con movimenti e cassa contanti',false)+
    '</div>'
  }
  function head(){
    var b=bounds(),k=ymKey(S.year,S.month),pv=prevYm(S.year,S.month),nx=nextYm(S.year,S.month);
    return '<div class="opnEyebrow">Optyker · Amministrazione</div><h2>Prima nota</h2>'+
      '<p class="opnSub">Gli incassi di ogni giorno, divisi per metodo di pagamento. In alto il <b>riporto</b> (totali dal 1° gennaio fino al mese prima), in fondo il <b>progressivo da riportare</b> al mese successivo. Tocca un giorno per vedere i singoli pagamenti.</p>'+
      '<div class="opnBar">'+
        '<button type="button" class="opnBtn opnBtnArrow" data-go="prev" aria-label="Mese precedente: '+esc(MONTHS[pv.m]+' '+pv.y)+'" title="'+esc(MONTHS[pv.m]+' '+pv.y)+'"'+(k<=b.min?' disabled':'')+'>‹</button>'+
        '<label>Anno<select id="opnYear">'+yearOptions()+'</select></label>'+
        '<label>Mese<select id="opnMonth">'+monthOptions()+'</select></label>'+
        '<button type="button" class="opnBtn opnBtnArrow" data-go="next" aria-label="Mese successivo: '+esc(MONTHS[nx.m]+' '+nx.y)+'" title="'+esc(MONTHS[nx.m]+' '+nx.y)+'"'+(k>=b.max?' disabled':'')+'>›</button>'+
        '<button type="button" class="opnBtn" data-go="today">Mese corrente</button>'+
        '<button type="button" class="opnBtn opnBtnDark" data-act="reload"'+(S.loading?' disabled':'')+'>'+(S.loading?'Caricamento…':'Aggiorna')+'</button>'+
        '<span class="opnSpacer"></span>'+
        exportButtons()+
      '</div>'
  }
  function kpis(mo){
    var tot=rowTotal(mo.totals),others=['pagolight','alma','bank','other'],oth=0,names=[];
    others.forEach(function(k){var v=num(mo.totals[k]);if(Math.abs(v)>=0.005){oth+=v;names.push(COLS.filter(function(c){return c.k===k})[0].h)}});
    var h='<div class="opnKpis">'+
      '<div class="opnKpi opnKpiMain"><span>Incassato '+esc(MONTHS_LOW[S.month])+'</span><b>'+esc(euro(tot))+'</b><small>'+mo.days.length+' giorn'+(mo.days.length===1?'o':'i')+(mo.n?' · '+mo.n+' pagament'+(mo.n===1?'o':'i'):'')+'</small></div>'+
      '<div class="opnKpi"><span>Contanti</span><b>'+esc(euro(mo.totals.cash))+'</b><small>Incassati nel mese</small></div>'+
      '<div class="opnKpi"><span>POS / Carte</span><b>'+esc(euro(mo.totals.card))+'</b><small>Bancomat e carte</small></div>'+
      '<div class="opnKpi"><span>PagoDil</span><b>'+esc(euro(mo.totals.pagodil))+'</b><small>Pagamenti dilazionati</small></div>'+
      '<div class="opnKpi"><span>Altri metodi</span><b>'+esc(euro(oth))+'</b><small>'+esc(names.length?names.join(', '):'Nessuno')+'</small></div>';
    if(Math.abs(num(mo.totals.legacy))>=0.005)h+='<div class="opnKpi"><span>Focus</span><b>'+esc(euro(mo.totals.legacy))+'</b><small>Totale senza metodo</small></div>';
    h+='<div class="opnKpi"><span>Progressivo '+S.year+'</span><b>'+esc(euro(rowTotal(mo.out)))+'</b><small>Dal 1° gennaio a fine '+esc(MONTHS_LOW[S.month])+'</small></div></div>';
    return h
  }
  function table(mo){
    var cols=visibleCols(mo),pv=prevYm(S.year,S.month),today=romeToday().iso;
    var th='<tr><th>Giorno</th>'+cols.map(function(c){return '<th class="opnN"'+(c.title?' title="'+esc(c.title)+'"':'')+'>'+esc(c.h)+'</th>'}).join('')+'<th class="opnN">Totale giorno</th><th class="opnN">Progressivo '+S.year+'</th></tr>';
    var carryLabel=S.month===1?'Riporto<small>Inizio anno '+S.year+'</small>':'Riporto<small>Dal 1° gennaio al '+dIt(iso(pv.y,pv.m,lastDay(pv.y,pv.m)))+'</small>';
    var carryTot=rowTotal(mo.carry);
    var rows='<tr class="opnCarry"><td class="opnDay">'+carryLabel+'</td>'+cols.map(function(c){return '<td class="opnN">'+money(mo.carry[c.k])+'</td>'}).join('')+'<td class="opnN">'+money(carryTot)+'</td><td class="opnN opnProg">'+esc(euro(carryTot))+'</td></tr>';
    var prog=carryTot;
    mo.days.forEach(function(d){
      var t=rowTotal(d);prog=r2(prog+t);
      var tag='';
      if(Math.abs(num(d.legacy))>=0.005&&rowTotal(d)-num(d.legacy)>=0.005)tag='<span class="opnTag opnTagInfo" title="Giorno di passaggio: incassi registrati sia in Focus sia in Optyker">Focus + Optyker</span>';
      else if(d.d===today)tag='<span class="opnTag">oggi</span>';
      rows+='<tr class="opnDayRow'+(S.day===d.d?' opnSel':'')+'" data-day="'+esc(d.d)+'" tabindex="0" aria-label="Pagamenti di '+esc(dLong(d.d))+'"><td class="opnDay">'+esc(dShort(d.d))+tag+'</td>'+
        cols.map(function(c){return '<td class="opnN'+(c.k==='legacy'?' opnFocus':'')+'">'+money(d[c.k])+'</td>'}).join('')+
        '<td class="opnN"><b>'+money(t)+'</b></td><td class="opnN opnProg">'+esc(euro(prog))+'</td></tr>'
    });
    if(!mo.days.length)rows+='<tr><td colspan="'+(cols.length+3)+'" class="opnEmpty">Nessun incasso registrato in '+esc(MONTHS_LOW[S.month]+' '+S.year)+'.</td></tr>';
    var nx=nextYm(S.year,S.month),monthTot=rowTotal(mo.totals),outTot=rowTotal(mo.out);
    rows+='<tr class="opnTot"><td class="opnDay">Totale '+esc(MONTHS_LOW[S.month])+'</td>'+cols.map(function(c){return '<td class="opnN">'+money(mo.totals[c.k])+'</td>'}).join('')+'<td class="opnN">'+esc(euro(monthTot))+'</td><td class="opnN"></td></tr>';
    rows+='<tr class="opnOut"><td class="opnDay">'+(S.month===12?'Totale anno '+S.year:'Da riportare<small>a '+esc(MONTHS_LOW[nx.m]+' '+nx.y)+' · progressivo '+S.year+'</small>')+'</td>'+cols.map(function(c){return '<td class="opnN">'+money(mo.out[c.k])+'</td>'}).join('')+'<td class="opnN">'+esc(euro(outTot))+'</td><td class="opnN">'+esc(euro(outTot))+'</td></tr>';
    return '<div class="opnWrap"><table class="opnTbl" id="opnDays"><thead>'+th+'</thead><tbody>'+rows+'</tbody></table></div>'
  }
  function notes(mo){
    var m=S.meta||{},h='';
    var hasLegacy=mo.days.some(function(d){return Math.abs(num(d.legacy))>=0.005})||Math.abs(num(mo.carry.legacy))>=0.005;
    if(hasLegacy)h+='<div class="opnNote"><b>Focus.</b> Fino al '+esc(dIt(m.focus_end||'2026-09-12'))+' la cassa era su Focus: per quei giorni c\'è il totale incassato (colonna «Focus»), perché l\'esportazione di Focus non contiene la divisione tra contanti, POS e finanziarie. Da '+esc(dIt(m.optyker_start||'2026-09-12'))+' ogni pagamento registrato in Optyker è diviso per metodo.</div>';
    if(mo.days.some(function(d){return d.d===m.focus_end&&d.d===m.optyker_start}))h+='<div class="opnNote"><b>'+esc(dIt(m.focus_end))+'</b> è il giorno del passaggio: il totale comprende sia la sessione di Focus sia i pagamenti registrati in Optyker. Se un pagamento è stato battuto su tutti e due, compare due volte.</div>';
    h+='<p class="opnHint">I pagamenti misti (contanti + carta) sono divisi tra le due colonne; quelli annullati non contano.</p>';
    return h
  }
  function detail(mo){
    if(!S.day)return '';
    var d=mo.days.filter(function(x){return x.d===S.day})[0];if(!d)return '';
    var list=(S.data&&S.data.movements||[]).filter(function(x){return x.d===S.day});
    var h='<div class="opnDetail" id="opnDetail"><div class="opnDetailHead"><div><h3>Pagamenti di '+esc(dLong(S.day))+'</h3><small>'+(list.length?list.length+' pagament'+(list.length===1?'o':'i')+' · ':'')+'Totale del giorno '+esc(euro(rowTotal(d)))+'</small></div><button type="button" class="opnBtn" data-act="closeDay">Chiudi</button></div>';
    if(Math.abs(num(d.legacy))>=0.005)h+='<div class="opnNote" style="margin:0 0 10px">Incasso registrato in Focus: <b>'+esc(euro(d.legacy))+'</b>, senza il dettaglio dei singoli pagamenti.</div>';
    if(list.length){
      h+='<div class="opnWrap"><table class="opnTbl"><thead><tr><th>Ora</th><th>Cliente</th><th>Cosa</th><th>Pagamento</th><th>Metodo</th><th class="opnN">Importo</th><th>Scontrino / fattura</th><th>Operatore</th></tr></thead><tbody>'+
        list.map(function(x){
          var doc=x.receipt?'Scontrino '+x.receipt:'';
          if(x.invoice)doc+=(doc?' · ':'')+(x.invoice==='richiesta'?'Fattura richiesta':'Fattura '+x.invoice);
          return '<tr><td>'+esc(hm(x.at))+'</td><td>'+esc(x.client||'Cliente occasionale')+'</td><td>'+esc(x.items||'—')+(x.note?'<small>'+esc(x.note)+'</small>':'')+'</td><td>'+esc(STAGES[x.stage]||x.stage||'')+'</td><td>'+esc(methodLabel(x))+'</td><td class="opnN"><b>'+esc(euro(x.amount))+'</b></td><td>'+esc(doc||'—')+'</td><td>'+esc(x.operator||'')+'</td></tr>'
        }).join('')+'</tbody></table></div>'
    }else if(!(Math.abs(num(d.legacy))>=0.005))h+='<div class="opnEmpty">Nessun pagamento registrato in questo giorno.</div>';
    return h+'</div>'
  }
  // Cassa contanti: fondo, contanti incassati, chiusura, cassaforte, banca e fondo riportato al giorno dopo.
  function deskRows(days,today){
    return days.filter(function(d){return d.desk||Math.abs(num(d.cash))>=0.005}).map(function(d){
      var k=d.desk||null,cash=num(d.cash),note='',state='';
      if(!k)note='Nessuna apertura né chiusura in Optyker';
      else if(!k.closed)note=d.d===today?'Giornata in corso':'Chiusura non fatta';
      else{
        var closureCash=r2(num(k.expected)-num(k.open)),delta=r2(cash-closureCash);
        if(Math.abs(delta)>=0.005)note=(delta>0?'Registrati dopo la chiusura: +':'In chiusura ma non tra i pagamenti: ')+euro(Math.abs(delta));
        if(Math.abs(num(k.diff))>=0.005)state=num(k.diff)>0?'Eccedenza':'Ammanco'
      }
      return {d:d.d,open:k?num(k.open):null,cash:cash,counted:k&&k.closed?num(k.counted):null,diff:k&&k.closed?num(k.diff):null,safe:k&&k.closed?num(k.safe):null,bank:k&&k.closed?num(k.bank):null,next:k&&k.closed?num(k.next):null,operator:k&&k.operator||'',note:note,state:state,closed:!!(k&&k.closed)}
    })
  }
  function cashDesk(mo){
    var today=romeToday().iso,list=deskRows(mo.days,today),m=S.meta||{};
    var optykerMonth=m.optyker_start&&ymKey(S.year,S.month)>=ymKey(parts(m.optyker_start).y,parts(m.optyker_start).m);
    if(!optykerMonth)return '';
    var fund=S.data&&S.data.fund_in,tot={cash:0,safe:0,bank:0};
    list.forEach(function(r){tot.cash+=r.cash;tot.safe+=num(r.safe);tot.bank+=num(r.bank)});
    var h='<div class="opnEyebrow">Prima nota · contante</div><h3>Cassa contanti</h3>'+
      '<p class="opnSub">Dalle chiusure di cassa: fondo iniziale, contanti incassati, contati alla chiusura, versamenti in cassaforte e in banca. Il fondo riportato passa al giorno dopo, anche da un mese all\'altro.'+
      (fund?' <b>Fondo riportato dal '+esc(dIt(fund.date))+': '+esc(euro(fund.cash))+'.</b>':'')+'</p>';
    h+='<div class="opnWrap"><table class="opnTbl" id="opnCashTbl"><thead><tr><th>Giorno</th><th class="opnN">Fondo iniziale</th><th class="opnN">Contanti incassati</th><th class="opnN">Contati alla chiusura</th><th class="opnN">Differenza</th><th class="opnN">In cassaforte</th><th class="opnN">In banca</th><th class="opnN">Fondo riportato</th><th>Note</th></tr></thead><tbody>';
    h+=list.length?list.map(function(r){
      var diff=r.diff==null?'':(Math.abs(r.diff)<0.005?'<span class="opnZero">0,00 €</span>':'<span class="'+(r.diff<0?'opnNeg':'opnPos')+'">'+esc(euro(r.diff))+'</span>');
      return '<tr><td class="opnDay">'+esc(dShort(r.d))+'</td><td class="opnN">'+(r.open==null?'<span class="opnZero">—</span>':esc(euro(r.open)))+'</td><td class="opnN"><b>'+money(r.cash)+'</b></td><td class="opnN">'+(r.counted==null?'<span class="opnZero">—</span>':esc(euro(r.counted)))+'</td><td class="opnN">'+diff+'</td><td class="opnN">'+(r.safe==null?'<span class="opnZero">—</span>':money(r.safe))+'</td><td class="opnN">'+(r.bank==null?'<span class="opnZero">—</span>':money(r.bank))+'</td><td class="opnN">'+(r.next==null?'<span class="opnZero">—</span>':esc(euro(r.next)))+'</td><td class="opnNoteCell">'+esc(r.note)+(r.state?' <span class="opnTag">'+esc(r.state)+'</span>':'')+'</td></tr>'
    }).join(''):'<tr><td colspan="9" class="opnEmpty">Nessun movimento di cassa in questo mese.</td></tr>';
    if(list.length)h+='<tr class="opnTot"><td class="opnDay">Totale '+esc(MONTHS_LOW[S.month])+'</td><td></td><td class="opnN">'+esc(euro(tot.cash))+'</td><td></td><td></td><td class="opnN">'+esc(euro(tot.safe))+'</td><td class="opnN">'+esc(euro(tot.bank))+'</td><td></td><td></td></tr>';
    return h+'</tbody></table></div>'
  }
  function render(){
    var p=ensurePanel();if(!p)return;
    var main=E('opnMain'),cash=E('opnCash');
    var focused=document.activeElement&&document.activeElement.id;
    var h=head();
    if(S.error){
      h+='<div class="opnErr" role="alert">'+esc(S.error)+'</div>';
      main.innerHTML=h;cash.hidden=true;cash.innerHTML='';return
    }
    if(!S.data){main.innerHTML=h+'<div class="opnLoading">Caricamento della prima nota…</div>';cash.hidden=true;return}
    var mo=currentMonth();
    h+=(S.loading?'<div class="opnLoading" style="padding:0 0 10px">Aggiornamento…</div>':'')+kpis(mo)+table(mo)+notes(mo)+detail(mo);
    main.innerHTML=h;
    var ch=cashDesk(mo);cash.hidden=!ch;cash.innerHTML=ch;
    if(focused&&E(focused))try{E(focused).focus()}catch(e){}
  }
  function selectDay(d){
    S.day=S.day===d?'':d;render();
    if(S.day){var x=E('opnDetail');if(x)try{x.scrollIntoView({behavior:'smooth',block:'nearest'})}catch(e){}}
  }
  function onPanelClick(ev){
    var t=ev.target;if(!t||!t.closest)return;
    var g=t.closest('[data-go]');
    if(g&&!g.disabled){
      var w=g.getAttribute('data-go'),y=S.year,m=S.month;
      if(w==='prev'){var a=prevYm(y,m);go(a.y,a.m)}else if(w==='next'){var b=nextYm(y,m);go(b.y,b.m)}else{var tt=romeToday();go(tt.y,tt.m)}
      return
    }
    var x=t.closest('[data-export]');
    if(x&&!x.disabled){exportExcel(x.getAttribute('data-export'));return}
    var a2=t.closest('[data-act]');
    if(a2&&!a2.disabled){
      var act=a2.getAttribute('data-act');
      if(act==='reload')load();else if(act==='closeDay'){S.day='';render()}
      return
    }
    var tr=t.closest('tr[data-day]');if(tr)selectDay(tr.getAttribute('data-day'))
  }
  function onPanelChange(ev){
    var t=ev.target;if(!t)return;
    if(t.id==='opnYear'){go(Number(t.value),S.month)}
    else if(t.id==='opnMonth'){go(S.year,Number(t.value))}
  }

  /* ---------- Excel (.xlsx) senza librerie esterne ---------- */
  var XL=(function(){
    var enc=new TextEncoder();
    var CRC=(function(){var t=new Uint32Array(256);for(var n=0;n<256;n++){var c=n;for(var k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;t[n]=c>>>0}return t})();
    function crc32(b){var c=0xFFFFFFFF;for(var i=0;i<b.length;i++)c=CRC[(c^b[i])&255]^(c>>>8);return (c^0xFFFFFFFF)>>>0}
    function zip(files){
      var parts=[],central=[],offset=0,d=new Date();
      var time=((d.getHours()<<11)|(d.getMinutes()<<5)|Math.floor(d.getSeconds()/2))&0xFFFF,day=(((d.getFullYear()-1980)<<9)|((d.getMonth()+1)<<5)|d.getDate())&0xFFFF;
      files.forEach(function(f){
        var name=enc.encode(f.name),data=enc.encode(f.text),crc=crc32(data),h=new DataView(new ArrayBuffer(30)),c=new DataView(new ArrayBuffer(46));
        h.setUint32(0,0x04034b50,true);h.setUint16(4,20,true);h.setUint16(6,0x0800,true);h.setUint16(8,0,true);h.setUint16(10,time,true);h.setUint16(12,day,true);
        h.setUint32(14,crc,true);h.setUint32(18,data.length,true);h.setUint32(22,data.length,true);h.setUint16(26,name.length,true);h.setUint16(28,0,true);
        c.setUint32(0,0x02014b50,true);c.setUint16(4,20,true);c.setUint16(6,20,true);c.setUint16(8,0x0800,true);c.setUint16(10,0,true);c.setUint16(12,time,true);c.setUint16(14,day,true);
        c.setUint32(16,crc,true);c.setUint32(20,data.length,true);c.setUint32(24,data.length,true);c.setUint16(28,name.length,true);c.setUint16(30,0,true);c.setUint16(32,0,true);
        c.setUint16(34,0,true);c.setUint16(36,0,true);c.setUint32(38,0,true);c.setUint32(42,offset,true);
        parts.push(new Uint8Array(h.buffer),name,data);central.push(new Uint8Array(c.buffer),name);offset+=30+name.length+data.length
      });
      var size=central.reduce(function(s,a){return s+a.length},0),e=new DataView(new ArrayBuffer(22));
      e.setUint32(0,0x06054b50,true);e.setUint16(4,0,true);e.setUint16(6,0,true);e.setUint16(8,files.length,true);e.setUint16(10,files.length,true);
      e.setUint32(12,size,true);e.setUint32(16,offset,true);e.setUint16(20,0,true);
      return new Blob(parts.concat(central,[new Uint8Array(e.buffer)]),{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'})
    }
    function x(s){return String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g,'').replace(/[&<>"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})}
    function col(i){var s='';i++;while(i>0){var m=(i-1)%26;s=String.fromCharCode(65+m)+s;i=Math.floor((i-1)/26)}return s}
    function serial(v){var p=parts(v);return p?(Date.UTC(p.y,p.m-1,p.d)-Date.UTC(1899,11,30))/86400000:null}
    function numText(v){var n=Math.round(num(v)*100)/100;return String(n)}
    // Stili (cellXfs): 0 normale, 1 intestazione, 2 intero, 3 euro, 4 data, 5 grassetto, 6 grassetto intero, 7 grassetto euro,
    // 8 titolo, 9 nota, 10 totale testo, 11 totale euro, 12 totale intero, 13 riporto testo, 14 riporto euro, 15 totale data,
    // 16 intestazione allineata a destra (colonne di importi)
    var ST={head:1,int:2,eur:3,date:4,bold:5,boldInt:6,boldEur:7,title:8,note:9,totText:10,totEur:11,totInt:12,carryText:13,carryEur:14,totDate:15,headRight:16};
    function styleOf(c,band){
      var t=c.t||'';
      if(band==='head')return c.a==='r'?ST.headRight:ST.head;
      if(band==='title')return ST.title;
      if(band==='note')return ST.note;
      if(band==='tot')return t==='eur'?ST.totEur:t==='int'?ST.totInt:t==='date'?ST.totDate:ST.totText;
      if(band==='carry')return t==='eur'?ST.carryEur:ST.carryText;
      if(band==='bold')return t==='eur'?ST.boldEur:t==='int'?ST.boldInt:ST.bold;
      return t==='eur'?ST.eur:t==='int'?ST.int:t==='date'?ST.date:0
    }
    function cell(ref,c,band){
      if(c==null)c={};
      if(typeof c!=='object')c={v:c};
      var s=styleOf(c,band),sa=s?' s="'+s+'"':'';
      if(c.f)return '<c r="'+ref+'"'+sa+'><f>'+x(c.f)+'</f>'+(c.v!=null&&isFinite(c.v)?'<v>'+numText(c.v)+'</v>':'')+'</c>';
      if(c.t==='date'){var se=serial(c.v);if(se!=null)return '<c r="'+ref+'"'+sa+'><v>'+se+'</v></c>'}
      if(typeof c.v==='number'&&isFinite(c.v))return '<c r="'+ref+'"'+sa+'><v>'+numText(c.v)+'</v></c>';
      if(c.v==null||c.v==='')return band&&band!=='plain'?'<c r="'+ref+'"'+sa+'/>':'';
      return '<c r="'+ref+'" t="inlineStr"'+sa+'><is><t xml:space="preserve">'+x(c.v)+'</t></is></c>'
    }
    // sheet: {name, widths:[...], rows:[{band, cells:[...], height}], freeze:{row,col}, filter:'A4:R10', span:n}
    function sheetXml(s){
      var out=[],span=s.span||s.widths.length;
      s.rows.forEach(function(r,i){
        var n=i+1,cells=r.cells||[],h='';
        var width=(r.band==='tot'||r.band==='carry'||r.band==='head')?span:cells.length;
        for(var c=0;c<width;c++){h+=cell(col(c)+n,cells[c],r.band)}
        out.push('<row r="'+n+'"'+(r.height?' ht="'+r.height+'" customHeight="1"':'')+'>'+h+'</row>')
      });
      var fr=s.freeze,pane='';
      if(fr&&(fr.row||fr.col)){
        var tl=col(fr.col||0)+((fr.row||0)+1),act=fr.row&&fr.col?'bottomRight':fr.row?'bottomLeft':'topRight';
        pane='<pane'+(fr.col?' xSplit="'+fr.col+'"':'')+(fr.row?' ySplit="'+fr.row+'"':'')+' topLeftCell="'+tl+'" activePane="'+act+'" state="frozen"/><selection pane="'+act+'" activeCell="'+tl+'" sqref="'+tl+'"/>'
      }
      return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'+
        '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>'+
        '<sheetViews><sheetView workbookViewId="0"'+(s.active?' tabSelected="1"':'')+'>'+pane+'</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>'+
        '<cols>'+s.widths.map(function(w,i){return '<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+w+'" customWidth="1"/>'}).join('')+'</cols>'+
        '<sheetData>'+out.join('')+'</sheetData>'+(s.filter?'<autoFilter ref="'+s.filter+'"/>':'')+
        '<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>'+
        '<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>'
    }
    function safeName(s,used){
      var base=String(s).replace(/[\[\]:*?\/\\]/g,' ').replace(/^'+|'+$/g,'').slice(0,31)||'Foglio',name=base,i=2;
      while(used[name.toLowerCase()]){var suf=' ('+i+++')';name=base.slice(0,31-suf.length)+suf}
      used[name.toLowerCase()]=1;return name
    }
    function build(sheets){
      var files=[],wbSheets='',rels='',ct='',names='',used={};
      sheets.forEach(function(s,i){
        var id=i+1;s.name=safeName(s.name,used);
        files.push({name:'xl/worksheets/sheet'+id+'.xml',text:sheetXml(s)});
        wbSheets+='<sheet name="'+x(s.name)+'" sheetId="'+id+'" r:id="rId'+id+'"/>';
        rels+='<Relationship Id="rId'+id+'" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet'+id+'.xml"/>';
        ct+='<Override PartName="/xl/worksheets/sheet'+id+'.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
        if(s.filter)names+='<definedName name="_xlnm._FilterDatabase" localSheetId="'+i+'" hidden="1">\''+x(s.name.replace(/'/g,"''"))+'\'!'+s.filter.replace(/([A-Z]+)(\d+)/g,'$$$1$$$2')+'</definedName>';
        if(s.printTitles)names+='<definedName name="_xlnm.Print_Titles" localSheetId="'+i+'">\''+x(s.name.replace(/'/g,"''"))+'\'!$'+s.printTitles+':$'+s.printTitles+'</definedName>'
      });
      rels+='<Relationship Id="rId'+(sheets.length+1)+'" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>';
      var head='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
      var border='<left/><right/><top/><bottom/><diagonal/>';
      files.unshift(
        {name:'[Content_Types].xml',text:head+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'+ct+'</Types>'},
        {name:'_rels/.rels',text:head+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>'},
        {name:'docProps/core.xml',text:head+'<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>Prima nota</dc:title><dc:creator>Optyker · '+x(COMPANY)+'</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">'+new Date().toISOString().replace(/\.\d+Z$/,'Z')+'</dcterms:created></cp:coreProperties>'},
        {name:'xl/workbook.xml',text:head+'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView activeTab="0"/></bookViews><sheets>'+wbSheets+'</sheets>'+(names?'<definedNames>'+names+'</definedNames>':'')+'<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>'},
        {name:'xl/_rels/workbook.xml.rels',text:head+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+rels+'</Relationships>'},
        {name:'xl/styles.xml',text:head+'<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'+
          '<numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.00\\ &quot;€&quot;;\\-#,##0.00\\ &quot;€&quot;"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy"/></numFmts>'+
          '<fonts count="5"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font>'+
          '<font><b/><sz val="14"/><color rgb="FF8C1D33"/><name val="Calibri"/><family val="2"/></font><font><i/><sz val="10"/><color rgb="FF6B6B6B"/><name val="Calibri"/><family val="2"/></font>'+
          '<font><i/><sz val="11"/><color rgb="FF3F3F46"/><name val="Calibri"/><family val="2"/></font></fonts>'+
          '<fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'+
          '<fill><patternFill patternType="solid"><fgColor rgb="FFF1EFEA"/><bgColor indexed="64"/></patternFill></fill>'+
          '<fill><patternFill patternType="solid"><fgColor rgb="FFFBF3F5"/><bgColor indexed="64"/></patternFill></fill>'+
          '<fill><patternFill patternType="solid"><fgColor rgb="FFFBF8F3"/><bgColor indexed="64"/></patternFill></fill></fills>'+
          '<borders count="3"><border>'+border+'</border><border><left/><right/><top/><bottom style="thin"><color rgb="FFB8B2A7"/></bottom><diagonal/></border><border><left/><right/><top style="thin"><color rgb="FFB8B2A7"/></top><bottom/><diagonal/></border></borders>'+
          '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'+
          '<cellXfs count="17">'+
            '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'+
            '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>'+
            '<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'+
            '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'+
            '<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'+
            '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>'+
            '<xf numFmtId="3" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/>'+
            '<xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/>'+
            '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>'+
            '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>'+
            '<xf numFmtId="0" fontId="1" fillId="3" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>'+
            '<xf numFmtId="164" fontId="1" fillId="3" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyNumberFormat="1"/>'+
            '<xf numFmtId="3" fontId="1" fillId="3" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyNumberFormat="1"/>'+
            '<xf numFmtId="0" fontId="4" fillId="4" borderId="0" xfId="0" applyFont="1" applyFill="1"/>'+
            '<xf numFmtId="164" fontId="4" fillId="4" borderId="0" xfId="0" applyFont="1" applyFill="1" applyNumberFormat="1"/>'+
            '<xf numFmtId="165" fontId="1" fillId="3" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyNumberFormat="1"/>'+
            '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center" wrapText="1"/></xf>'+
          '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'}
      );
      return zip(files)
    }
    function download(fileName,sheets){
      var blob=build(sheets),url=URL.createObjectURL(blob),a=document.createElement('a');
      a.href=url;a.download=String(fileName).replace(/[\\\/:*?"<>|]+/g,' ');a.rel='noopener';document.body.appendChild(a);a.click();a.remove();
      setTimeout(function(){try{URL.revokeObjectURL(url)}catch(e){}},60000);
      return blob
    }
    return {build:build,download:download,col:col}
  })();

  /* ---------- Fogli della prima nota ---------- */
  var XCOLS=COLS.map(function(c){return {k:c.k,h:c.x||c.h}});
  function H(text){return {v:text,a:'r'}}
  function eur(v){return {v:r2(v),t:'eur'}}
  function eurOrBlank(v){return Math.abs(num(v))<0.005?{v:'',t:'eur'}:eur(v)}
  function monthSheet(mo,meta,active){
    var C=XL.col,first=2,last=first+XCOLS.length-1,totCol=last+1,progCol=last+2,cntCol=last+3;
    var L=function(i){return C(i)};
    var rows=[],pv=prevYm(mo.y,mo.m),nx=nextYm(mo.y,mo.m);
    rows.push({band:'title',cells:['Prima nota · '+MONTHS[mo.m]+' '+mo.y],height:22});
    rows.push({band:'note',cells:[COMPANY+' · incassi giorno per giorno per metodo di pagamento · Esportato da Optyker il '+dIt(romeToday().iso)]});
    rows.push({cells:[]});
    rows.push({band:'head',cells:['Data','Giorno'].concat(XCOLS.map(function(c){return H(c.h)}),[H('Totale giorno'),H('Progressivo '+mo.y),H('N. pagamenti')]),height:30});
    var headRow=rows.length,carryRow=headRow+1;
    var carryLabel=mo.m===1?'Inizio anno '+mo.y:'Dal 01/01/'+mo.y+' al '+dIt(iso(pv.y,pv.m,lastDay(pv.y,pv.m)));
    var carryCells=[{v:'Riporto'},{v:carryLabel}];
    XCOLS.forEach(function(c){carryCells.push(eur(mo.carry[c.k]))});
    var ct=rowTotal(mo.carry);
    carryCells.push({f:'SUM('+L(first)+carryRow+':'+L(last)+carryRow+')',v:ct,t:'eur'},{f:L(totCol)+carryRow,v:ct,t:'eur'},{v:''});
    rows.push({band:'carry',cells:carryCells});
    var prog=ct;
    mo.days.forEach(function(d){
      var n=rows.length+1,t=rowTotal(d);prog=r2(prog+t);
      var cells=[{v:d.d,t:'date'},{v:DAYS[dow(d.d)]}];
      XCOLS.forEach(function(c){cells.push(eurOrBlank(d[c.k]))});
      cells.push({f:'SUM('+L(first)+n+':'+L(last)+n+')',v:t,t:'eur'},{f:L(progCol)+(n-1)+'+'+L(totCol)+n,v:prog,t:'eur'},num(d.n)?{v:num(d.n),t:'int'}:{v:''});
      rows.push({cells:cells})
    });
    var d1=carryRow+1,d2=rows.length,hasDays=d2>=d1,totRow=rows.length+1;
    var tc=[{v:'Totale '+MONTHS_LOW[mo.m]+' '+mo.y},{v:''}];
    XCOLS.forEach(function(c,i){tc.push(hasDays?{f:'SUM('+L(first+i)+d1+':'+L(first+i)+d2+')',v:r2(mo.totals[c.k]),t:'eur'}:eur(0))});
    tc.push(hasDays?{f:'SUM('+L(totCol)+d1+':'+L(totCol)+d2+')',v:rowTotal(mo.totals),t:'eur'}:eur(0),{v:''},hasDays?{f:'SUM('+L(cntCol)+d1+':'+L(cntCol)+d2+')',v:mo.n,t:'int'}:{v:0,t:'int'});
    rows.push({band:'tot',cells:tc});
    var outRow=rows.length+1,oc=[{v:mo.m===12?'Totale anno '+mo.y:'Da riportare'},{v:mo.m===12?'Progressivo '+mo.y:'a '+MONTHS_LOW[nx.m]+' '+nx.y}];
    XCOLS.forEach(function(c,i){oc.push({f:L(first+i)+carryRow+'+'+L(first+i)+totRow,v:r2(mo.out[c.k]),t:'eur'})});
    var ot=rowTotal(mo.out);
    oc.push({f:L(totCol)+carryRow+'+'+L(totCol)+totRow,v:ot,t:'eur'},{f:L(totCol)+outRow,v:ot,t:'eur'},{v:''});
    rows.push({band:'tot',cells:oc});
    if(!mo.days.length)rows.push({band:'note',cells:['Nessun incasso registrato in '+MONTHS_LOW[mo.m]+' '+mo.y+'.']});
    if(Math.abs(num(mo.totals.legacy))>=0.005||Math.abs(num(mo.carry.legacy))>=0.005){
      rows.push({cells:[]});
      rows.push({band:'note',cells:['Focus (non diviso): incasso del giorno registrato in Focus fino al '+dIt(meta.focus_end||'2026-09-12')+', senza la divisione per metodo (non presente nell\'esportazione di Focus).']})
    }
    return {name:MONTHS[mo.m]+' '+mo.y,widths:[12,26].concat(XCOLS.map(function(c){return c.k==='legacy'?17:14}),[15,17,12]),rows:rows,freeze:{row:headRow,col:2},span:cntCol+1,active:active,printTitles:headRow}
  }
  function summarySheet(months,meta,title){
    var C=XL.col,first=1,last=first+XCOLS.length-1,totCol=last+1,progCol=last+2,daysCol=last+3,cntCol=last+4;
    var rows=[];
    rows.push({band:'title',cells:[title],height:22});
    rows.push({band:'note',cells:[COMPANY+' · totali di ogni mese per metodo di pagamento, progressivo dal 1° gennaio di ogni anno · Esportato da Optyker il '+dIt(romeToday().iso)]});
    rows.push({cells:[]});
    rows.push({band:'head',cells:['Mese'].concat(XCOLS.map(function(c){return H(c.h)}),[H('Totale mese'),H('Progressivo anno'),H('Giorni con incassi'),H('N. pagamenti')]),height:30});
    var headRow=rows.length,year=null,yStart=0,yMonths=[];
    function closeYear(){
      if(year==null)return;
      var y1=yStart,y2=rows.length,cells=[{v:'Totale '+year}],tot=zero(),n=0,dc=0;
      yMonths.forEach(function(mo){addInto(tot,mo.totals);n+=mo.n;dc+=mo.days.length});
      var carry=yMonths.length?yMonths[0].carry:zero(),hasCarry=rowTotal(carry)!==0;
      XCOLS.forEach(function(c,i){cells.push({f:'SUM('+C(first+i)+y1+':'+C(first+i)+y2+')',v:r2(tot[c.k]),t:'eur'})});
      cells.push({f:'SUM('+C(totCol)+y1+':'+C(totCol)+y2+')',v:rowTotal(tot),t:'eur'},{v:''},{f:'SUM('+C(daysCol)+y1+':'+C(daysCol)+y2+')',v:dc,t:'int'},{f:'SUM('+C(cntCol)+y1+':'+C(cntCol)+y2+')',v:n,t:'int'});
      rows.push({band:'tot',cells:cells});
      if(hasCarry)rows.push({band:'note',cells:['Il progressivo '+year+' comprende anche il riporto dal 1° gennaio al giorno prima del primo mese esportato: '+euro(rowTotal(carry))+'.']});
      rows.push({cells:[]})
    }
    months.forEach(function(mo){
      if(mo.y!==year){closeYear();year=mo.y;yStart=rows.length+1;yMonths=[]}
      yMonths.push(mo);
      var n=rows.length+1,cells=[{v:MONTHS[mo.m]+' '+mo.y}];
      XCOLS.forEach(function(c){cells.push(eurOrBlank(mo.totals[c.k]))});
      var t=rowTotal(mo.totals),isFirst=n===yStart,carryTot=rowTotal(mo.carry);
      cells.push({f:'SUM('+C(first)+n+':'+C(last)+n+')',v:t,t:'eur'},
        isFirst?{f:(carryTot?numText(carryTot)+'+':'')+C(totCol)+n,v:r2(carryTot+t),t:'eur'}:{f:C(progCol)+(n-1)+'+'+C(totCol)+n,v:rowTotal(mo.out),t:'eur'},
        {v:mo.days.length,t:'int'},{v:mo.n,t:'int'});
      rows.push({cells:cells})
    });
    closeYear();
    rows.push({band:'note',cells:['Focus (non diviso): incassi registrati in Focus fino al '+dIt(meta.focus_end||'2026-09-12')+', senza la divisione per metodo. Da '+dIt(meta.optyker_start||'2026-09-12')+' ogni pagamento registrato in Optyker è diviso per metodo.']});
    return {name:'Riepilogo',widths:[18].concat(XCOLS.map(function(c){return c.k==='legacy'?17:14}),[15,17,12,12]),rows:rows,freeze:{row:headRow,col:1},span:cntCol+1,active:true,printTitles:headRow}
  }
  function numText(v){return String(Math.round(num(v)*100)/100)}
  function movementsSheet(list,meta,title){
    var C=XL.col,keys=['cash','card','pagodil','pagolight','alma','bank','other'],first=6,last=first+keys.length-1,amtCol=last+1;
    var rows=[];
    rows.push({band:'title',cells:[title],height:22});
    rows.push({band:'note',cells:['Un pagamento per riga, come registrato in cassa. I giorni in Focus (fino al '+dIt(meta.focus_end||'2026-09-12')+') non hanno il dettaglio dei singoli pagamenti.']});
    rows.push({cells:[]});
    rows.push({band:'head',cells:['Data','Ora','Cliente','Cosa','Pagamento','Metodo'].concat(keys.map(function(k){return H(COLS.filter(function(c){return c.k===k})[0].h)}),[H('Importo'),'Scontrino','Fattura','Operatore','Note']),height:30});
    var headRow=rows.length;
    list.forEach(function(mv){
      var n=rows.length+1,p=mv.parts||{},cells=[{v:mv.d,t:'date'},{v:hm(mv.at)},{v:mv.client||'Cliente occasionale'},{v:mv.items||''},{v:STAGES[mv.stage]||mv.stage||''},{v:methodLabel(mv)}];
      keys.forEach(function(k){cells.push(eurOrBlank(p[k]))});
      cells.push({f:'SUM('+C(first)+n+':'+C(last)+n+')',v:r2(mv.amount),t:'eur'},{v:mv.receipt||''},{v:mv.invoice==='richiesta'?'Richiesta':(mv.invoice||'')},{v:mv.operator||''},{v:mv.note||''});
      rows.push({cells:cells})
    });
    var d1=headRow+1,d2=rows.length,tc=[{v:'Totale'},{v:''},{v:list.length+' pagament'+(list.length===1?'o':'i')},{v:''},{v:''},{v:''}];
    keys.forEach(function(k,i){var s=0;list.forEach(function(mv){s+=num(mv.parts&&mv.parts[k])});tc.push(d2>=d1?{f:'SUM('+C(first+i)+d1+':'+C(first+i)+d2+')',v:r2(s),t:'eur'}:eur(0))});
    var all=0;list.forEach(function(mv){all+=num(mv.amount)});
    tc.push(d2>=d1?{f:'SUM('+C(amtCol)+d1+':'+C(amtCol)+d2+')',v:r2(all),t:'eur'}:eur(0));
    rows.push({band:'tot',cells:tc});
    var lastCol=C(amtCol+4);
    return {name:'Movimenti',widths:[11,7,26,36,18,22].concat(keys.map(function(){return 13}),[13,12,14,18,34]),rows:rows,freeze:{row:headRow,col:3},span:amtCol+5,filter:'A'+headRow+':'+lastCol+Math.max(d2,headRow),printTitles:headRow}
  }
  function cashSheet(days,meta,fund,title){
    var today=romeToday().iso,list=deskRows(days,today),rows=[];
    rows.push({band:'title',cells:[title],height:22});
    rows.push({band:'note',cells:['Dalle chiusure di cassa di Optyker: fondo iniziale, contanti incassati, contati alla chiusura, versamenti in cassaforte e in banca, fondo riportato al giorno dopo.'+(fund?' Fondo riportato dal '+dIt(fund.date)+': '+euro(fund.cash)+'.':'')]});
    rows.push({cells:[]});
    rows.push({band:'head',cells:['Data','Giorno',H('Fondo iniziale'),H('Contanti incassati'),H('Contati alla chiusura'),H('Differenza'),H('In cassaforte'),H('In banca'),H('Fondo riportato'),'Operatore','Note'],height:30});
    var headRow=rows.length;
    list.forEach(function(r){
      rows.push({cells:[{v:r.d,t:'date'},{v:DAYS[dow(r.d)]},r.open==null?{v:''}:eur(r.open),eur(r.cash),r.counted==null?{v:''}:eur(r.counted),r.diff==null?{v:''}:eur(r.diff),r.safe==null?{v:''}:eur(r.safe),r.bank==null?{v:''}:eur(r.bank),r.next==null?{v:''}:eur(r.next),{v:r.operator},{v:[r.note,r.state].filter(Boolean).join(' · ')}]})
    });
    var d1=headRow+1,d2=rows.length,C=XL.col;
    if(d2>=d1){
      var s=function(i,key){var v=0;list.forEach(function(r){v+=num(r[key])});return {f:'SUM('+C(i)+d1+':'+C(i)+d2+')',v:r2(v),t:'eur'}};
      rows.push({band:'tot',cells:[{v:'Totale'},{v:''},{v:''},s(3,'cash'),{v:''},s(5,'diff'),s(6,'safe'),s(7,'bank'),{v:''},{v:''},{v:''}]})
    }else rows.push({band:'note',cells:['Nessuna apertura o chiusura di cassa nel periodo.']});
    return {name:'Cassa contanti',widths:[11,8,15,15,16,13,14,13,17,20,46],rows:rows,freeze:{row:headRow,col:2},span:11,filter:d2>=d1?'A'+headRow+':K'+d2:'',printTitles:headRow}
  }
  function exportRange(kind){
    var t=romeToday(),m=S.meta||{},first=m.first_day||'2023-09-01';
    if(kind==='month'){var r=monthRange(S.year,S.month);return {from:r.from,to:r.to,label:MONTHS[S.month]+' '+S.year,file:'Prima nota '+MONTHS[S.month]+' '+S.year}}
    if(kind==='year'){
      var from=iso(S.year,1,1),to=S.year===t.y?t.iso:iso(S.year,12,31);
      if(first>from)from=first;
      if(from>to)from=to;
      return {from:from,to:to,label:'anno '+S.year,file:'Prima nota '+S.year}
    }
    var fp=parts(first);
    return {from:first,to:t.iso,label:MONTHS_LOW[fp.m]+' '+fp.y+' – '+MONTHS_LOW[t.m]+' '+t.y,file:'Prima nota completa '+MONTHS_LOW[fp.m]+' '+fp.y+' - '+MONTHS_LOW[t.m]+' '+t.y}
  }
  function buildWorkbook(kind,data){
    var meta={first_day:data.first_day,optyker_start:data.optyker_start,focus_end:data.focus_end},range=exportRange(kind),sheets=[];
    var months=monthsOf(data);
    if(kind==='month'){
      var mo=months[0]||{y:S.year,m:S.month,days:[],carry:addInto(zero(),data.carry||{}),totals:zero(),n:0,out:addInto(zero(),data.carry||{})};
      if(!months.length){mo.out=addInto(zero(),mo.carry)}
      sheets.push(monthSheet(mo,meta,true))
    }else{
      // Mesi senza incassi dentro il periodo: compaiono comunque, col riporto.
      var all=[],p=parts(range.from),q=parts(range.to),map={};
      months.forEach(function(mo){map[mo.key]=mo});
      var y=p.y,mm=p.m,running=null,year=null,c0=data.carry||{};
      while(ymKey(y,mm)<=ymKey(q.y,q.m)){
        var key=y+'-'+pad(mm),mo2=map[key];
        if(year!==y){year=y;running=zero();if(y===p.y)addInto(running,c0)}
        if(!mo2)mo2={y:y,m:mm,key:key,days:[],totals:zero(),n:0};
        mo2.carry=addInto(zero(),running);mo2.out=addInto(addInto(zero(),mo2.carry),mo2.totals);running=addInto(zero(),mo2.out);
        all.push(mo2);var nx=nextYm(y,mm);y=nx.y;mm=nx.m
      }
      sheets.push(summarySheet(all,meta,kind==='year'?'Prima nota · Riepilogo '+S.year:'Prima nota · Riepilogo di tutti i mesi'));
      all.forEach(function(mo3){sheets.push(monthSheet(mo3,meta,false))})
    }
    sheets.push(movementsSheet(data.movements||[],meta,'Prima nota · Movimenti · '+range.label));
    var ps=parts(meta.optyker_start||'2026-09-12'),pe=parts(range.to);
    if(!ps||ymKey(pe.y,pe.m)>=ymKey(ps.y,ps.m))sheets.push(cashSheet(data.days||[],meta,data.fund_in,'Prima nota · Cassa contanti · '+range.label));
    return {file:range.file+'.xlsx',sheets:sheets}
  }
  function exportExcel(kind){
    if(S.exporting)return;
    kind=kind==='year'||kind==='month'?kind:'all';
    var range=exportRange(kind);
    S.exporting=kind;render();
    var ready=kind==='month'&&S.data&&S.data.from===range.from&&S.data.to===range.to?Promise.resolve(S.data):api({from:range.from,to:range.to,movements:true});
    ready.then(function(data){
      var wb=buildWorkbook(kind,data);
      XL.download(wb.file,wb.sheets);
      toast('Excel scaricato: '+wb.file,'ok')
    }).catch(function(e){toast('Excel non scaricato: '+(e&&e.message||'errore'),'error')})
      .finally(function(){S.exporting='';render()})
  }

  /* ---------- Avvio ---------- */
  document.addEventListener('click',function(ev){
    var b=ev.target&&ev.target.closest?ev.target.closest('#optykerBillingNavGroup button, #optykerBillingNavGroup [data-billing-mode]'):null;
    if(b&&b.id!==NAV_ID)close()
  },true);
  function tick(){
    try{
      if(!isAdmin()){if(S.active)close();return}
      css();ensureNav();ensurePanel();
      if(S.active){
        var p=E(PANEL_ID),n=E(NAV_ID);
        if(p&&getComputedStyle(p).display==='none'){S.active=false;if(n)n.classList.remove('active')}
        else if(n&&!n.classList.contains('active'))n.classList.add('active')
      }
    }catch(e){if(window.console)console.error('Optyker Prima nota',e)}
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',tick);else tick();
  setInterval(tick,1000);
  window.OPTYKER_PRIMA_NOTA={version:VERSION,open:open,close:close,xlsx:XL,build:buildWorkbook,months:monthsOf};
})();
