#!/usr/bin/env python3
"""Gera os baralhos do Anki (.apkg) da página /flashcards.

Cada conteúdo do Instagram vira um arquivo em flashcards/fontes/<slug>.json.
Este script lê todos, gera public/flashcards/<slug>.apkg e atualiza
public/flashcards/index.json (a lista que a página lê).
Só refaz o .apkg quando o .json mudou, para não criar commits à toa.

Uso:  pip install genanki  &&  python3 scripts/gerar_flashcards.py
"""
import hashlib, html, json, pathlib, zlib
import genanki

RAIZ = pathlib.Path(__file__).resolve().parent.parent
FONTES = RAIZ / 'flashcards' / 'fontes'
SAIDA = RAIZ / 'public' / 'flashcards'
PERFIL = 'https://www.instagram.com/sina.estudos/'

CSS = """
.card{font-family:'Plus Jakarta Sans',-apple-system,'Segoe UI',sans-serif;font-size:20px;line-height:1.5;
  color:#141620;background:#F3F4F9;text-align:left;padding:8px}
.area{font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#4F46E5;margin-bottom:10px}
.frente{font-weight:700}
hr#answer{border:0;border-top:2px solid #E4E6EF;margin:18px 0}
.verso{font-weight:600;color:#3730A3}
.extra{margin-top:14px;font-size:16px;color:#4A4F63;background:#fff;border-left:4px solid #8B5CF6;padding:10px 12px;border-radius:8px}
.sina{margin-top:22px;font-size:13px;color:#858A9E}
.sina a{color:#4F46E5;font-weight:700;text-decoration:none}
.nightMode .card,.night_mode .card{background:#141620;color:#F3F4F9}
.nightMode .verso,.night_mode .verso{color:#C7C3FF}
.nightMode .extra,.night_mode .extra{background:#1F2230;color:#D2D5E2}
"""

MODELO = genanki.Model(
    1607392319,  # fixo: o Anki reconhece o mesmo tipo de nota em todos os baralhos
    'Sina · Revisão Direcionada',
    fields=[{'name': 'Frente'}, {'name': 'Verso'}, {'name': 'Extra'}, {'name': 'Area'}, {'name': 'Fonte'}],
    templates=[{
        'name': 'Cartão',
        'qfmt': '<div class="area">{{Area}}</div><div class="frente">{{Frente}}</div>',
        'afmt': ('{{FrontSide}}<hr id="answer"><div class="verso">{{Verso}}</div>'
                 '{{#Extra}}<div class="extra">{{Extra}}</div>{{/Extra}}'
                 f'<div class="sina">{{{{Fonte}}}}<br>Mais revisão direcionada no '
                 f'<a href="{PERFIL}">@sina.estudos</a> · sina.med.br</div>'),
    }],
    css=CSS,
)


def id_estavel(texto):
    return zlib.crc32(texto.encode()) + (1 << 30)


def gerar(fonte, dados):
    slug = dados['slug']
    nome = f"Sina::{dados['area'].split(' · ')[0]}::{dados['titulo']}"
    baralho = genanki.Deck(id_estavel('deck:' + slug), nome)
    fonte_txt = html.escape('Fonte: ' + dados['fontes']) if dados.get('fontes') else ''
    for i, c in enumerate(dados['cartoes']):
        baralho.add_note(genanki.Note(
            model=MODELO,
            fields=[html.escape(c['frente']), html.escape(c['verso']), html.escape(c.get('extra', '')),
                    html.escape(dados['area']), fonte_txt],
            guid=genanki.guid_for(slug, i),  # reimportar atualiza o cartão em vez de duplicar
            tags=['sina', slug],
        ))
    genanki.Package(baralho).write_to_file(SAIDA / f'{slug}.apkg')


def main():
    SAIDA.mkdir(parents=True, exist_ok=True)
    indice_path = SAIDA / 'index.json'
    antigo = {}
    if indice_path.exists():
        antigo = {b['slug']: b for b in json.loads(indice_path.read_text()).get('baralhos', [])}
    baralhos = []
    for fonte in sorted(FONTES.glob('*.json')):
        bruto = fonte.read_bytes()
        dados = json.loads(bruto)
        assert dados['slug'] == fonte.stem, f'{fonte.name}: slug diferente do nome do arquivo'
        assert 3 <= len(dados['cartoes']) <= 15, f'{fonte.name}: use de 5 a 10 cartões'
        hash_ = hashlib.sha256(bruto).hexdigest()[:12]
        apkg = SAIDA / f"{dados['slug']}.apkg"
        if antigo.get(dados['slug'], {}).get('hash') != hash_ or not apkg.exists():
            gerar(fonte, dados)
            print('gerado', apkg.name)
        baralhos.append({
            'slug': dados['slug'], 'titulo': dados['titulo'], 'area': dados['area'],
            'data': dados['data'], 'post': dados.get('post', ''), 'cartoes': len(dados['cartoes']),
            'exemplo': dados['cartoes'][0]['frente'], 'arquivo': f"/flashcards/{dados['slug']}.apkg",
            'hash': hash_,
        })
    for orfao in set(p.stem for p in SAIDA.glob('*.apkg')) - {b['slug'] for b in baralhos}:
        (SAIDA / f'{orfao}.apkg').unlink()
        print('removido', orfao)
    baralhos.sort(key=lambda b: b['data'], reverse=True)
    indice_path.write_text(json.dumps({'baralhos': baralhos}, ensure_ascii=False, indent=2) + '\n')
    print(len(baralhos), 'baralho(s) no índice')


if __name__ == '__main__':
    main()
