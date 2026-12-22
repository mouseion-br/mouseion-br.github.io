"""Cruza os museus do cadastro com o Wikidata e acrescenta foto (Wikimedia
Commons), resumo da Wikipédia, ano de fundação, arquiteto e visitação.

Rodar depois de coletar_museusbr.py:
    python scripts/enriquecer_wikidata.py
    python scripts/enriquecer_wikidata.py --renovar   # ignora as respostas em cache

Não existe identificador comum entre o cadastro atual e o Wikidata, então a
correspondência é feita por proximidade e semelhança de nome:
  - até 300 m de distância e mais da metade das palavras distintivas em comum
    (sem contar município e estado, tolerando pequenas diferenças de grafia), ou
  - até 3 km e as palavras distintivas dos nomes quase iguais (Jaccard >= 0,8), ou
  - item sem coordenada com nome idêntico a um único museu do cadastro.
As correspondências ficam listadas em scripts/.cache/correspondencias.tsv para conferência.

Museus sem foto no Wikidata recebem a de scripts/fotos_revisadas.tsv, se houver.
Essa lista é escolhida à mão entre as candidatas de buscar_fotos.py.

Altera dados/museus.json (coluna "foto") e dados/uf/*.json (campos do Wikidata).
"""

import argparse
import json
import re
import sys
import time
import urllib.parse
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from comum import (CACHE, atualizar_sobre, cache_por_chave, corresponder, definir_coluna,  # noqa: E402
                   em_cache, em_lotes, gravar_dados, ler_dados, pedir)

CAMPOS_WD = ("wikidata", "foto", "wikipedia", "fundacao", "arquiteto", "visitantes")


def sparql(consulta):
    resposta = pedir("https://query.wikidata.org/sparql", {"query": consulta, "format": "json"})
    return [{k: v["value"] for k, v in linha.items()} for linha in resposta["results"]["bindings"]]


# ---------------------------------------------------------------- Wikidata

MUSEUS = "?m wdt:P31/wdt:P279* wd:Q33506; wdt:P17 wd:Q155."

CONSULTA_PRINCIPAL = f"""
SELECT ?m (SAMPLE(?rotulo) AS ?nome) (SAMPLE(?rotuloEn) AS ?nomeEn)
       (GROUP_CONCAT(DISTINCT ?alt; separator="|") AS ?alternativos)
       (SAMPLE(?c) AS ?coord) (SAMPLE(?img) AS ?imagem) (SAMPLE(?art) AS ?artigo)
       (MIN(?inicio) AS ?fundacao)
WHERE {{
  {MUSEUS}
  OPTIONAL {{ ?m rdfs:label ?rotulo FILTER(LANG(?rotulo) = "pt") }}
  OPTIONAL {{ ?m rdfs:label ?rotuloEn FILTER(LANG(?rotuloEn) = "en") }}
  OPTIONAL {{ ?m skos:altLabel ?alt FILTER(LANG(?alt) = "pt") }}
  OPTIONAL {{ ?m wdt:P625 ?c }}
  OPTIONAL {{ ?m wdt:P18 ?img }}
  OPTIONAL {{ ?art schema:about ?m; schema:isPartOf <https://pt.wikipedia.org/> }}
  OPTIONAL {{ ?m wdt:P571 ?inicio }}
}} GROUP BY ?m
"""

CONSULTA_ARQUITETOS = f"""
SELECT ?m ?nome WHERE {{
  {MUSEUS}
  ?m wdt:P84 ?a.
  ?a rdfs:label ?nome FILTER(LANG(?nome) = "pt" || LANG(?nome) = "mul" || LANG(?nome) = "en")
}}
"""

CONSULTA_VISITANTES = f"""
SELECT ?m ?n ?data WHERE {{
  {MUSEUS}
  ?m p:P1174 ?d. ?d ps:P1174 ?n.
  OPTIONAL {{ ?d pq:P585 ?data }}
}}
"""


def ler_wikidata(renovar):
    print("Consultando o Wikidata…")
    principal = em_cache("wd-principal.json", renovar, lambda: sparql(CONSULTA_PRINCIPAL))
    arquitetos = em_cache("wd-arquitetos.json", renovar, lambda: sparql(CONSULTA_ARQUITETOS))
    visitantes = em_cache("wd-visitantes.json", renovar, lambda: sparql(CONSULTA_VISITANTES))

    itens = {}
    for linha in principal:
        qid = linha["m"].rsplit("/", 1)[-1]
        coord = None
        achado = re.match(r"Point\(([-\d.eE]+) ([-\d.eE]+)\)", linha.get("coord", ""))
        if achado:
            coord = (float(achado.group(2)), float(achado.group(1)))
        nomes = [linha.get("nome") or linha.get("nomeEn") or ""]
        nomes += [a for a in linha.get("alternativos", "").split("|") if a]
        artigo = linha.get("artigo", "")
        itens[qid] = {
            "qid": qid,
            "nomes": [n for n in nomes if n],
            "coord": coord,
            "imagem": urllib.parse.unquote(linha.get("imagem", "").rsplit("/", 1)[-1]) if linha.get("imagem") else "",
            "artigo": urllib.parse.unquote(artigo.rsplit("/wiki/", 1)[-1]).replace("_", " ") if artigo else "",
            "fundacao": ano(linha.get("fundacao", "")),
            "arquiteto": [],
            "visitantes": None,
        }

    for linha in arquitetos:
        item = itens.get(linha["m"].rsplit("/", 1)[-1])
        if item and linha["nome"] not in item["arquiteto"]:
            item["arquiteto"].append(linha["nome"])

    for linha in visitantes:
        item = itens.get(linha["m"].rsplit("/", 1)[-1])
        try:
            n = int(float(linha["n"]))
        except ValueError:
            continue
        registro = {"n": n, "ano": ano(linha.get("data", ""))}
        if item and (not item["visitantes"] or (registro["ano"] or "") > (item["visitantes"]["ano"] or "")):
            item["visitantes"] = registro

    print(f"  {len(itens)} itens de museus brasileiros no Wikidata")
    return itens


def ano(data):
    achado = re.match(r"^(\d{4})-", data or "")
    return achado.group(1) if achado and data[:4] != "0000" else ""


# ---------------------------------------------------------------- Commons e Wikipédia

def texto_html(valor):
    valor = re.sub(r"<[^>]+>", " ", valor or "")
    valor = valor.replace("&amp;", "&").replace("&nbsp;", " ").replace("&quot;", '"').replace("&#039;", "'")
    return re.sub(r"\s+", " ", valor).strip()


def ler_commons(arquivos, renovar):
    def baixar(faltando):
        resultado = {}
        for lote in em_lotes(faltando, 40):
            resposta = pedir("https://commons.wikimedia.org/w/api.php", {
                "action": "query", "format": "json", "formatversion": "2",
                "titles": "|".join(f"File:{a}" for a in lote),
                "prop": "imageinfo", "iiprop": "url|size|extmetadata", "iiurlwidth": "1200",
                "iiextmetadatafilter": "Artist|LicenseShortName|LicenseUrl|AttributionRequired",
            })
            normalizados = {n["to"]: n["from"] for n in resposta["query"].get("normalized", [])}
            for pagina in resposta["query"]["pages"]:
                info = (pagina.get("imageinfo") or [None])[0]
                if not info:
                    continue
                titulo = normalizados.get(pagina["title"], pagina["title"])
                meta = info.get("extmetadata", {})
                resultado[titulo.split(":", 1)[1]] = {
                    "arquivo": pagina["title"].split(":", 1)[1],
                    "largura": info.get("width"),
                    "altura": info.get("height"),
                    "autor": texto_html(meta.get("Artist", {}).get("value", ""))[:160],
                    "licenca": texto_html(meta.get("LicenseShortName", {}).get("value", "")),
                    "licenca_url": meta.get("LicenseUrl", {}).get("value", ""),
                    "pagina": info.get("descriptionurl", ""),
                }
            time.sleep(0.5)
        return resultado
    print(f"Imagens do Commons: {len(arquivos)}")
    return cache_por_chave("commons.json", arquivos, renovar, baixar)


def resumo(texto, limite=900):
    texto = re.sub(r"\s+", " ", texto or "").strip()
    texto = re.sub(r"\s*\([^()]*\)", "", texto, count=1) if texto.count("(") else texto  # tira a pronúncia/datas iniciais
    if len(texto) <= limite:
        return texto
    corte = texto.rfind(". ", 0, limite)
    return texto[:corte + 1] if corte > 200 else texto[:limite].rsplit(" ", 1)[0] + "…"


def ler_wikipedia(titulos, renovar):
    def baixar(faltando):
        resultado = {}
        for lote in em_lotes(faltando, 20):
            resposta = pedir("https://pt.wikipedia.org/w/api.php", {
                "action": "query", "format": "json", "formatversion": "2", "redirects": "1",
                "prop": "extracts", "exintro": "1", "explaintext": "1", "exlimit": "20",
                "titles": "|".join(lote),
            })
            consulta = resposta["query"]
            origem = {}
            for chave in ("normalized", "redirects"):
                for n in consulta.get(chave, []):
                    origem[n["to"]] = origem.get(n["from"], n["from"])
            for pagina in consulta["pages"]:
                if pagina.get("extract"):
                    titulo = origem.get(pagina["title"], pagina["title"])
                    resultado[titulo] = {"titulo": pagina["title"], "resumo": resumo(pagina["extract"])}
            time.sleep(0.5)
        return resultado
    print(f"Artigos da Wikipédia: {len(titulos)}")
    return cache_por_chave("wikipedia.json", titulos, renovar, baixar)


# ---------------------------------------------------------------- gravação

def ler_revisadas():
    """Fotos conferidas à mão: id do museu -> arquivo no Commons."""
    arquivo = Path(__file__).resolve().parent / "fotos_revisadas.tsv"
    if not arquivo.exists():
        return {}
    linhas = arquivo.read_text(encoding="utf-8").splitlines()[1:]
    return {campos[0]: campos[2] for campos in (l.split("\t") for l in linhas) if len(campos) == 3}

def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--renovar", action="store_true", help="ignora as respostas em cache")
    args = parser.parse_args()

    indice, fichas, museus = ler_dados()

    itens = ler_wikidata(args.renovar)
    pares = corresponder(museus, itens)
    print(f"  {len(pares)} museus do cadastro com item correspondente")

    escolhidos = [itens[qid] for qid, _, _ in pares.values()]
    revisadas = ler_revisadas()
    arquivos = {i["imagem"] for i in escolhidos if i["imagem"]} | set(revisadas.values())
    commons = ler_commons(arquivos, args.renovar)
    wikipedia = ler_wikipedia({i["artigo"] for i in escolhidos if i["artigo"]}, args.renovar)

    linhas_relatorio = ["id\tnome no cadastro\tqid\tnome no wikidata\tpontuacao\tdistancia_km"]
    fotos = {}
    for por_id in fichas.values():
        for ficha in por_id.values():
            for campo in CAMPOS_WD:
                ficha.pop(campo, None)
            par = pares.get(ficha["id"])
            imagem = itens[par[0]]["imagem"] if par else ""
            foto = commons.get(imagem) or commons.get(revisadas.get(str(ficha["id"])))
            if foto:
                ficha["foto"] = foto
                fotos[ficha["id"]] = foto["arquivo"]
            if not par:
                continue
            qid, pontuacao, distancia = par
            item = itens[qid]
            ficha["wikidata"] = qid
            artigo = wikipedia.get(item["artigo"])
            if artigo:
                ficha["wikipedia"] = artigo
            if item["fundacao"]:
                ficha["fundacao"] = item["fundacao"]
            if item["arquiteto"]:
                ficha["arquiteto"] = item["arquiteto"]
            if item["visitantes"]:
                ficha["visitantes"] = item["visitantes"]
            dist = "" if distancia is None else f"{distancia:.3f}"
            linhas_relatorio.append(f"{ficha['id']}\t{ficha['nome']}\t{qid}\t{item['nomes'][0] if item['nomes'] else ''}\t{pontuacao:.2f}\t{dist}")

    # Coluna "foto" no índice, para as miniaturas do catálogo.
    definir_coluna(indice, "foto", fotos)
    gravar_dados(indice, fichas)

    resumo_wd = {
        "itens_no_wikidata": len(itens),
        "correspondencias": len(pares),
        "com_foto": len(fotos),
        "com_wikipedia": sum(1 for f in museus if f.get("wikipedia")),
    }
    atualizar_sobre("wikidata", resumo_wd)
    (CACHE / "correspondencias.tsv").write_text("\n".join(linhas_relatorio), encoding="utf-8")
    print(json.dumps(resumo_wd, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
