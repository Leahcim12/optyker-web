/* Injected last in the cash closure: OPTYKER_CASH_FREE_DELIVERY_20261203
   Consegna senza scontrino: se le voci scelte del carrello del cliente sono solo buste, LAC o riparazioni e il
   totale è € 0,00, al posto di «Incassa e stampa» la Cassa mostra «Consegna senza scontrino». La consegna
   (API optyker_cash_free_delivery_api) registra una vendita a zero già consegnata, senza pagamento, senza
   scontrino RCH e senza ordine Shopify; le voci escono dal carrello e le buste passano a «Consegnato».
   Con un importo diverso da zero, o con articoli di magazzino, resta il flusso normale. */
window.OPTYKER_CASH_FREE_DELIVERY='20261203-free1';
var freeDelivery={busy:false,request:'',requestClient:''};
function freeDeliveryRows(){
  if(!S.cashOpen||!S.clientId||S.clientCartLoading||S.clientCartError)return null;
  var rows=payableCartRows();if(!rows.length)return null;
  for(var i=0;i<rows.length;i++){
    var x=rows[i],id=String(x.item&&x.item.variant_id||'');
    if(id.indexOf('client_cart:')!==0)return null;
    var price=x.unitPrice==null?Number(x.item.price):Number(x.unitPrice);
    if(!isFinite(price)||Math.round(price*100)!==0)return null;
  }
  // Una voce già in una vendita (acconto o pagamento) si consegna dal pulsante Consegna.
  if(typeof balanceChosen==='function'&&balanceChosen().linked.length)return null;
  return rows;
}
function freeDeliveryWaiting(){
  if(typeof ovcCartKey==='function'&&(S.ovcPricePending||S.ovcPriceError||S.ovcQuoteKey!==ovcCartKey()))return true;
  if(typeof recordedBalance!=='undefined'&&recordedBalance&&(recordedBalance.loading||recordedBalance.checking||recordedBalance.error||(typeof balanceData==='function'&&!balanceData())))return true;
  return false;
}
function freeDeliveryStyle(){
  if(E('optykerCashFreeDeliveryCss'))return;
  var st=document.createElement('style');st.id='optykerCashFreeDeliveryCss';
  st.textContent='#optykerCashOverlay.optykerFreeDeliveryMode #optykerCashCheckoutBtn,#optykerCashOverlay.optykerFreeDeliveryMode .optykerCashRchHelp{display:none!important}'+
    '.optykerCashFreeDelivery{margin:0 0 10px;padding:13px 14px;border:1px solid #9fd3b2;border-radius:14px;background:#effaf3;color:#1d5c38}'+
    '.optykerCashFreeDelivery b{display:block;font-size:14px;font-weight:900}.optykerCashFreeDelivery p{margin:5px 0 11px;font-size:12px;line-height:1.45}'+
    '#optykerCashFreeDeliveryBtn{width:100%;min-height:54px;border:0;border-radius:14px;background:#1d7a46;color:#fff;font:inherit;font-size:16px;font-weight:900;cursor:pointer;box-shadow:0 8px 20px rgba(29,122,70,.22)}'+
    '#optykerCashFreeDeliveryBtn:disabled{opacity:.55;cursor:wait;box-shadow:none}';
  document.head.appendChild(st);
}
function freeDeliveryPaint(){
  var overlay=E('optykerCashOverlay'),cb=E('optykerCashCheckoutBtn');if(!overlay||!cb)return;
  if(freeDelivery.requestClient&&freeDelivery.requestClient!==String(S.clientId||'')){freeDelivery.request='';freeDelivery.requestClient=''}
  var rows=freeDeliveryRows(),on=!!rows,box=E('optykerCashFreeDelivery');
  overlay.classList.toggle('optykerFreeDeliveryMode',on);
  if(!on){if(box)box.hidden=true;return}
  freeDeliveryStyle();
  if(!box){
    box=document.createElement('div');box.id='optykerCashFreeDelivery';box.className='optykerCashFreeDelivery';
    box.setAttribute('role','region');box.setAttribute('aria-label','Consegna senza scontrino');
    box.innerHTML='<b>Totale € 0,00 · consegna senza scontrino</b><p data-free-text></p><button type="button" id="optykerCashFreeDeliveryBtn">Consegna senza scontrino</button>';
    cb.insertAdjacentElement('beforebegin',box);
    E('optykerCashFreeDeliveryBtn').onclick=function(){freeDeliveryRun()};
  }
  box.hidden=false;
  var wait=freeDeliveryWaiting(),n=rows.length,btn=E('optykerCashFreeDeliveryBtn'),p=box.querySelector('[data-free-text]');
  var msg=wait?'Verifica del carrello in corso…':'Registri solo la consegna di '+n+(n===1?' voce':' voci')+' a € 0,00: nessun pagamento e nessuno scontrino. Le voci escono dal carrello del cliente e in Laboratorio passano a «Consegnato».';
  if(p.textContent!==msg)p.textContent=msg;
  btn.disabled=wait||S.busy||freeDelivery.busy||clientCartHasPending();
  var label=freeDelivery.busy?'Consegna in corso…':'Consegna senza scontrino';if(btn.textContent!==label)btn.textContent=label;
  var total=E('optykerCashTotal');if(total&&!wait&&total.textContent!==euro(0))total.textContent=euro(0);
}
function freeDeliveryApi(payload){
  var c=window.OPTYKER_CLOUD||{},ctl=typeof AbortController==='function'?new AbortController():null,timer=setTimeout(function(){if(ctl)ctl.abort()},20000);
  return fetch(String(c.root||'')+'/rest/v1/rpc/optyker_cash_free_delivery_api',{method:'POST',cache:'no-store',signal:ctl?ctl.signal:undefined,
    headers:{'Content-Type':'application/json',apikey:c.key,Authorization:'Bearer '+c.key},
    body:JSON.stringify({p_username:String(c.username||''),p_password:String(c.password||''),p_action:'deliver',p_payload:payload})
  }).then(function(r){return r.json().catch(function(){return null}).then(function(x){if(!r.ok||!x||x.ok!==true)throw new Error(x&&x.error||('Server '+r.status));return x})})
    .catch(function(e){if(e&&e.name==='AbortError')throw new Error('il server non ha risposto. Premi di nuovo «Consegna senza scontrino»: la stessa consegna non viene registrata due volte.');throw e})
    .finally(function(){clearTimeout(timer)});
}
async function freeDeliveryRun(){
  var rows=freeDeliveryRows();
  if(!rows||S.busy||freeDelivery.busy||freeDeliveryWaiting())return;
  if(clientCartHasPending()){toast('Usa Recupera incasso per verificare il tentativo precedente.','error');return}
  var cid=String(S.clientId||''),names=rows.map(function(x){return '• '+String(x.item&&x.item.title||'Voce')}).join('\n');
  if(!window.confirm('Consegna senza scontrino · totale € 0,00\n\n'+names+'\n\nNessun pagamento e nessuno scontrino. Le voci escono dal carrello del cliente e in Laboratorio passano a «Consegnato».'))return;
  freeDelivery.busy=true;S.busy=true;renderCart();
  try{
    await clientCartBeforeCheckout();
    if(String(S.clientId||'')!==cid)throw new Error('il cliente in cassa è cambiato.');
    if(!freeDelivery.request||freeDelivery.requestClient!==cid){freeDelivery.request=crypto.randomUUID();freeDelivery.requestClient=cid}
    var note=E('optykerCashNote');
    var x=await freeDeliveryApi({client_id:cid,request_id:freeDelivery.request,expected_cart_updated_at:clientCartVersions[cid]||null,
      note:String(note&&note.value||''),lines:rows.map(function(r){return {variant_id:String(r.item.variant_id),quantity:r.qty}})});
    freeDelivery.request='';freeDelivery.requestClient='';
    var d=x.data||{};
    applyCheckoutCart({client_id:cid,delivered_at:d.sale&&d.sale.delivered_at,due_amount:0,client_cart:d.client_cart},null);
    if(note)note.value='';
    toast('Consegna registrata senza scontrino · '+rows.length+(rows.length===1?' voce':' voci')+(d.already?' (era già registrata)':''),'ok');
  }catch(e){toast('Consegna non registrata: '+String(e&&e.message||e),'error')}
  finally{freeDelivery.busy=false;S.busy=false;renderCart()}
}
var freeDeliveryNativeRender=renderCart;
renderCart=function(){var r=freeDeliveryNativeRender.apply(this,arguments);try{freeDeliveryPaint()}catch(e){}return r};
var freeDeliveryNativeCheckout=checkout;
checkout=function(){if(freeDeliveryRows())return freeDeliveryRun();return freeDeliveryNativeCheckout.apply(this,arguments)};
var freeDeliveryPaymentLabel=paymentLabel;
paymentLabel=function(v){return v==='none'?'Nessun pagamento · consegna a € 0,00':freeDeliveryPaymentLabel.apply(this,arguments)};
