"""Operatori 20261215: Diego Panseri non è più un operatore di Optyker.

L'account è stato eliminato dal database (optyker_operator_profiles): il login risponde «Utente non valido»,
l'agenda e la prenotazione online non lo propongono più. Qui la pagina pubblicata smette di mostrarlo:
1. toglie la sua voce dal menu utenti del login (select optykerLoginOperator) e da ogni altro menu statico,
   anche dai menu composti in JavaScript (stringhe <option>);
2. svuota ensureDiego() (inserita da patch_appointments_v3.py), che lo rimetteva ogni 1,6 secondi nei menu
   operatore dell'agenda (filtro, nuovo appuntamento, regole).
Lo storico non cambia: appuntamenti, schede e vendite passate conservano il suo nome nel database.
Va eseguito per ultimo. Si ferma se il login o l'agenda sono cambiati: meglio una build ferma che un login
senza utenti.
"""
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / '_site'
MARK = 'OPTYKER_OPERATOR_DIEGO_REMOVED_20261215'
ENTRIES = ('index.html', 'gestionale-v2/index.html', 'gestionale-v3/index.html')

NAME = r'Diego\s+Pans(?:i)?eri'
# <option value="Diego Panseri">…</option>, anche dentro stringhe JavaScript (virgolette con o senza \) e anche
# senza </option>. Il testo della voce si ferma al primo <, virgolette o \: mai toccare la voce o il codice dopo.
OPTION_BY_VALUE = re.compile(r'<option\b[^>]*?\bvalue=\\?(["\'])' + NAME + r'\\?\1[^>]*>[^<"\'\\]*(?:</option>)?', re.I)
# <option …>Diego Panseri</option> con un valore diverso.
OPTION_BY_TEXT = re.compile(r'<option\b[^>]*>\s*' + NAME + r'\s*(?:</option>)?', re.I)
# Controllo finale: qualsiasi voce col suo nome, chiusa o no.
ANY_OPTION = re.compile(r'<option\b[^>]*(?:\bvalue=\\?["\']' + NAME + r'|>\s*' + NAME + r')', re.I)
LOGIN = re.compile(r'(<select\b[^>]*\bid=["\']optykerLoginOperator["\'][^>]*>)([\s\S]*?)(</select>)', re.I)
# Testo esatto inserito da patch_appointments_v3.py, seguito dalla sync() che la chiama.
ENSURE = re.compile(r'function ensureDiego\(\)\{\n[\s\S]*?\n\}(?=\nfunction sync\(\)\{addDeleteButtons\(\);ensureDiego\(\)\})')
ENSURE_EMPTY = 'function ensureDiego(){/* ' + MARK + ': Diego Panseri non è più un operatore */}'
# Codice che crea una voce di menu con il suo nome.
CREATES_OPTION = re.compile(r'(?:\.(?:value|text|textContent|innerText)\s*=\s*\\?["\']' + NAME
                            + r'|new\s+Option\(\s*\\?["\']' + NAME + r')', re.I)


def login_options(html):
    found = LOGIN.findall(html)
    if len(found) != 1:
        raise SystemExit('Login: menu utenti (optykerLoginOperator) trovato ' + str(len(found)) + ' volte invece di una')
    return found[0][1]


def remove_diego(html):
    if MARK in html:
        return html, 0
    login_options(html)
    html, by_value = OPTION_BY_VALUE.subn('', html)
    html, by_text = OPTION_BY_TEXT.subn('', html)
    if 'ensureDiego' in html:
        html, n = ENSURE.subn(ENSURE_EMPTY, html)
        if n != 1:
            raise SystemExit('Agenda: ensureDiego() cambiata, non trovata una sola volta (patch_appointments_v3.py)')
    else:
        html = html.replace('</head>', '<!-- ' + MARK + ' -->\n</head>', 1)
    return html, by_value + by_text


def verify(html):
    options = login_options(html)
    if re.search(NAME, options, re.I):
        raise SystemExit('Login: Diego Panseri è ancora nel menu utenti')
    for who in (r'Michael\s+Mologni', r'Giorgia\s+Bono'):
        if not re.search(r'<option\b[^>]*>\s*' + who + r'\s*</option>', options, re.I):
            raise SystemExit('Login: manca ' + who.replace(r'\s+', ' ') + ' nel menu utenti')
    if 'value="__optyker_admin__"' not in options:
        raise SystemExit('Login: manca l\'accesso Amministratore (remove_login_store_user.py)')
    if ANY_OPTION.search(html):
        raise SystemExit('Menu: resta una voce Diego Panseri')
    if CREATES_OPTION.search(html):
        raise SystemExit('Menu: resta codice che aggiunge Diego Panseri')
    if html.count(MARK) != 1:
        raise SystemExit('Segno ' + MARK + ' assente o duplicato')


pages = [(SITE / rel).read_text(encoding='utf-8') for rel in ENTRIES]
if any(page != pages[0] for page in pages[1:]):
    raise SystemExit('Accessi desktop diversi tra loro prima della modifica')
if MARK in pages[0]:
    verify(pages[0])
    print('Operatori: Diego Panseri già tolto dal login e dai menu')
    raise SystemExit(0)
html, removed = remove_diego(pages[0])
verify(html)
if remove_diego(html)[0] != html:
    raise SystemExit('Modifica non idempotente')
for rel in ENTRIES:
    (SITE / rel).write_text(html, encoding='utf-8')
left = len(re.findall(NAME, html, re.I))
print('Operatori: Diego Panseri tolto dal login e dai menu (' + str(removed) + ' voci tolte, ensureDiego svuotata; '
      + str(left) + ' citazioni rimaste fuori dai menu) nei tre accessi desktop')
