"""Login e menu senza Diego Panseri: pagina reale della build Vercel, rete bloccata, dati sintetici.

Per i tre accessi desktop: il menu utenti del login non propone Diego Panseri e propone Michael Mologni e
Giorgia Bono; si entra come Michael Mologni; dopo più di 1,6 secondi (il ciclo del vecchio ensureDiego) nessuna
voce di menu e nessun testo visibile della pagina riporta Diego, nemmeno dopo aver aperto l'Agenda.
Ogni esito è anche un'annotazione del controllo GitHub (::notice / ::error).
"""
from pathlib import Path
from urllib.parse import urlsplit, unquote
from bs4 import BeautifulSoup
from playwright.sync_api import sync_playwright
import json, re

BASE = Path(__file__).resolve().parents[1]
SITE = BASE / '_site'
ENTRIES = ('index.html', 'gestionale-v2/index.html', 'gestionale-v3/index.html')
DIEGO = re.compile(r'diego|pans(?:i)?eri', re.I)


def inline_build(rel):
    html = BeautifulSoup((SITE / rel).read_text(), 'html.parser'); deferred = []
    for tag in list(html.find_all('link', href=True)):
        asset = SITE / unquote(urlsplit(tag['href']).path).lstrip('/')
        if 'stylesheet' in tag.get('rel', []) and asset.is_file():
            style = html.new_tag('style'); style.string = asset.read_text(); tag.replace_with(style)
    for tag in list(html.find_all('script', src=True)):
        asset = SITE / unquote(urlsplit(tag['src']).path).lstrip('/')
        if not asset.is_file() or tag.get('type') == 'module':
            tag.decompose(); continue
        del tag['src']; code = asset.read_text().replace('</script', '<\\/script')
        code = code.replace('document.currentScript?.src||location.href', repr('https://offline.example.invalid/' + asset.name))
        tag.string = code
        if tag.has_attr('defer'):
            del tag['defer']; deferred.append(tag.extract())
    for tag in deferred:
        html.body.append(tag)
    return str(html)


INIT = r'''()=>{
 for(const prop of ['localStorage','sessionStorage']){const m=new Map();Object.defineProperty(window,prop,{value:{getItem:k=>m.has(k)?m.get(k):null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k),clear:()=>m.clear(),key:i=>[...m.keys()][i]||null,get length(){return m.size}}});}
 window.__test={requests:[]};
 const OPERATORS=[{username:'GIORGIA BONO',email:''},{username:'MICHAEL MOLOGNI',email:'m@example.invalid'},{username:'Ottica Visual Care',email:''}];
 window.fetch=(url,init={})=>{
   const path=new URL(String(url),'https://offline.example.invalid').pathname;
   let body={};try{body=JSON.parse(init.body||'{}')}catch{}
   const action=body.p_action||body.action||'';
   __test.requests.push(path+' '+action);
   const reply=(data,status=200)=>Promise.resolve(new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}}));
   if(path.endsWith('optyker-staff-auth'))return reply({ok:true,username:'MICHAEL MOLOGNI',needs_password:false,has_email:true,email_masked:'m***@example.invalid'});
   if(path.endsWith('optyker_appointment_public_config'))return reply({services:[],studios:[],operators:OPERATORS});
   if(path.endsWith('optyker_api')){
     if(action==='ping')return reply({ok:true});
     if(['list_clients','list_sheets','list_consents'].includes(action))return reply({ok:true,data:[]});
   }
   return reply({ok:false,error:'SYNTHETIC_NO_REMOTE_ACCESS'},401);
 };
}'''

OPTIONS = "Array.from(document.querySelectorAll('option')).map(o=>(o.parentElement&&o.parentElement.id||'?')+' | '+o.value+' | '+o.text)"


def fail(title, detail):
    print('::error title=' + title + '::' + str(detail).replace('%', '%25').replace('\r', '').replace('\n', ' '), flush=True)
    raise AssertionError(title + ': ' + str(detail))


def diego_in_page(page, when):
    menus = [o for o in page.evaluate(OPTIONS) if DIEGO.search(o)]
    if menus:
        fail('Voce di menu con Diego ' + when, menus[:5])
    if DIEGO.search(page.evaluate('document.body.innerText||""')):
        line = next(x for x in page.evaluate('document.body.innerText').splitlines() if DIEGO.search(x))
        fail('Testo visibile con Diego ' + when, line[:200])


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path='/usr/bin/chromium' if Path('/usr/bin/chromium').exists() else None,
                                headless=True, args=['--no-sandbox'])
    for rel in ENTRIES:
        html = inline_build(rel)
        page = browser.new_page(viewport={'width': 1180, 'height': 820}, service_workers='block'); page.set_default_timeout(8000)
        page.on('dialog', lambda d: d.dismiss()); errors = []; page.on('pageerror', lambda e: errors.append(str(e)))
        page.route('**/*', lambda r: r.abort())
        page.evaluate(INIT); page.set_content(html, wait_until='domcontentloaded')
        page.wait_for_timeout(2200)

        login = page.locator('#optykerLoginOperator option').evaluate_all('(a)=>a.map(o=>({value:o.value,text:o.text}))')
        if any(DIEGO.search(o['value'] + ' ' + o['text']) for o in login):
            fail('Login con Diego (' + rel + ')', login)
        texts = [o['text'].strip().lower() for o in login]
        if not any(t.startswith('michael') for t in texts) or not any(t.startswith('giorgia') for t in texts):
            fail('Login senza Michael o Giorgia (' + rel + ')', login)
        diego_in_page(page, 'prima dell\'accesso (' + rel + ')')

        michael = next(o['value'] for o in login if o['text'].strip().lower().startswith('michael'))
        page.locator('#optykerLoginOperator').select_option(michael)
        page.locator('#optykerAuthPassword').fill('SYNTHETIC PASSWORD 2026')
        page.locator('.optykerLoginButton').click()
        page.wait_for_function('window.optykerAuthenticated===true')
        page.wait_for_timeout(2200)
        diego_in_page(page, 'dopo l\'accesso (' + rel + ')')

        agenda = page.locator('#moduleNav button, #moduleNav a').filter(has_text=re.compile(r'agenda|appuntament', re.I))
        opened = agenda.count() > 0
        if opened:
            agenda.first.click(force=True); page.wait_for_timeout(2400)
            diego_in_page(page, 'in Agenda (' + rel + ')')
        agenda_menus = page.evaluate("['oaOpFilter','oaOperator'].filter(id=>document.getElementById(id))")
        result = {'pagina': rel, 'login': [o['text'] for o in login], 'agenda_aperta': opened,
                  'menu_agenda_presenti': agenda_menus, 'errori_pagina': [e[:160] for e in errors[:4]]}
        print('::notice title=Login e menu senza Diego (' + rel + ')::' + json.dumps(result, ensure_ascii=False).replace('%', '%25'), flush=True)
        page.close()
    browser.close()
print('LOGIN_SENZA_DIEGO_VERIFICATO')
