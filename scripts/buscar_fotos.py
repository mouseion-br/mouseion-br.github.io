"""Procura candidatas a foto para museus que ainda não têm, para revisão à mão.

    python scripts/buscar_fotos.py

Três fontes, todas do Wikimedia Commons (licença livre):
  categoria  arquivos da categoria do item do Wikidata (P373)
  artigo     imagem principal do artigo na Wikipédia em português
  perto      arquivos a até 150 m do museu cujo título repete o nome dele

Nada vai para o site por aqui. As candidatas ficam em scripts/.cache/candidatas.json;
as aprovadas são anotadas em scripts/fotos_revisadas.tsv, que o
enriquecer_wikidata.py lê.
"""

import json
import re
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from comum import CACHE, cache_por_chave, em_comum, em_lotes, ler_dados, lugar, normalizar, nucleo, pedir  # noqa: E402

COMMONS = "https://commons.wikimedia.org/w/api.php"
RUINS = re.compile(r"\b(logo|logotipo|mapa|map|brasao|bandeira|selo|planta|assinatura|busto|placa|coat)\b")
RAIO = 150


def serve(arquivo):
    return arquivo.lower().endswith((".jpg", ".jpeg")) and not RUINS.search(normalizar(arquivo))


def da_categoria(qids):
    def baixar(faltando):
        categorias = {}
        for lote in em_lotes(faltando, 50):
            resposta = pedir("https://www.wikidata.org/w/api.php", {
                "action": "wbgetentities", "format": "json", "ids": "|".join(lote), "props": "claims"})
            for qid, item in resposta.get("entities", {}).items():
                for p in item.get("claims", {}).get("P373", [])[:1]:
                    categorias[qid] = p["mainsnak"].get("datavalue", {}).get("value", "")
        saida = {}
        for qid, categoria in categorias.items():
            resposta = pedir(COMMONS, {
                "action": "query", "format": "json", "formatversion": "2", "list": "categorymembers",
                "cmtitle": f"Category:{categoria}", "cmtype": "file", "cmlimit": "50"})
            arquivos = [m["title"].split(":", 1)[1] for m in resposta["query"]["categorymembers"]]
            saida[qid] = [a for a in arquivos if serve(a)][:3]
            time.sleep(0.2)
        return saida
    return cache_por_chave("fotos-categoria.json", qids, False, baixar)


def do_artigo(titulos):
    def baixar(faltando):
        saida = {}
        for lote in em_lotes(faltando, 40):
            resposta = pedir("https://pt.wikipedia.org/w/api.php", {
                "action": "query", "format": "json", "formatversion": "2", "prop": "pageimages",
                "piprop": "name", "pilicense": "free", "pilimit": "50", "titles": "|".join(lote)})
            for pagina in resposta["query"]["pages"]:
                if serve(pagina.get("pageimage", "")):
                    saida[pagina["title"]] = [pagina["pageimage"].replace("_", " ")]
            time.sleep(0.3)
        return saida
    return cache_por_chave("fotos-artigo.json", titulos, False, baixar)


def de_perto(museus):
    arquivo = CACHE / "fotos-perto.json"
    guardado = json.loads(arquivo.read_text(encoding="utf-8")) if arquivo.exists() else {}
    for i, m in enumerate(m for m in museus if m["id"] not in guardado):
        resposta = pedir(COMMONS, {
            "action": "query", "format": "json", "formatversion": "2", "list": "geosearch",
            "gscoord": f"{m['coord'][0]}|{m['coord'][1]}", "gsradius": str(RAIO), "gsnamespace": "6", "gslimit": "200"})
        ignorar = lugar(m)
        nome = nucleo(m["nome"], ignorar)
        achados = []
        for r in resposta["query"]["geosearch"]:
            titulo = r["title"].split(":", 1)[1]
            comuns = em_comum(nome, nucleo(titulo.rsplit(".", 1)[0], ignorar)) if nome else 0
            # Todas as palavras distintivas do nome, ou pelo menos duas delas.
            if serve(titulo) and comuns and (comuns == len(nome) or comuns >= 2):
                achados.append((comuns, -r["dist"], titulo))
        guardado[m["id"]] = [t for _, _, t in sorted(achados, reverse=True)[:3]]
        if i % 100 == 0:
            print(f"  perto: {i} consultados")
            arquivo.write_text(json.dumps(guardado, ensure_ascii=False), encoding="utf-8")
        time.sleep(0.2)
    arquivo.write_text(json.dumps(guardado, ensure_ascii=False), encoding="utf-8")
    return guardado


def main():
    CACHE.mkdir(exist_ok=True)
    _, _, museus = ler_dados()
    sem_foto = [m for m in museus if not m.get("foto")]
    categoria = da_categoria({m["wikidata"] for m in sem_foto if m.get("wikidata")})
    artigo = do_artigo({m["wikipedia"]["titulo"] for m in sem_foto if m.get("wikipedia")})
    perto = de_perto([m for m in sem_foto if m.get("coord")])

    candidatas, usadas = [], {m["foto"]["arquivo"] for m in museus if m.get("foto")}
    for m in sem_foto:
        fontes = [("artigo", artigo.get((m.get("wikipedia") or {}).get("titulo"), [])),
                  ("categoria", categoria.get(m.get("wikidata"), [])),
                  ("perto", perto.get(m["id"], []))]
        for fonte, arquivos in fontes:
            livre = next((a for a in arquivos if a not in usadas), None)
            if livre:
                usadas.add(livre)
                candidatas.append({"id": m["id"], "museu": m["nome"], "local": f"{m.get('municipio')}, {m.get('uf')}",
                                   "arquivo": livre, "fonte": fonte})
                break
    (CACHE / "candidatas.json").write_text(json.dumps(candidatas, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"{len(sem_foto)} museus sem foto, {len(candidatas)} candidatas")


if __name__ == "__main__":
    main()
