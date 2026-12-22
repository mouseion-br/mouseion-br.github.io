"""Horários de funcionamento estruturados e coordenadas que faltam.

Rodar depois de enriquecer_wikidata.py:
    python scripts/enriquecer_osm.py
    python scripts/enriquecer_osm.py --renovar   # baixa o OpenStreetMap de novo

1. Interpreta o horário em texto livre do cadastro (scripts/horarios.py).
2. Cruza os museus com os pontos tourism=museum do OpenStreetMap: primeiro
   pela etiqueta wikidata (quando o museu já foi associado a um item do
   Wikidata), depois por proximidade e nome, com as mesmas regras do Wikidata.
3. Do OpenStreetMap usa:
   - opening_hours, quando o cadastro não tem horário interpretável;
   - a coordenada, quando o cadastro não tem.

Altera dados/museus.json (coluna "semana" e coordenadas) e dados/uf/*.json.
"""

import argparse
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from comum import (CACHE, AGENTE, atualizar_sobre, corresponder, definir_coluna,  # noqa: E402
                   em_cache, gravar_dados, ler_dados)
import horarios  # noqa: E402

SERVIDORES = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]
CONSULTA = """[out:json][timeout:300];
area["ISO3166-1"="BR"][admin_level=2]->.br;
nwr["tourism"="museum"](area.br);
out center tags;"""
CAMPOS_OSM = ("semana", "semana_fonte", "osm", "horario_osm")


def baixar_osm():
    import urllib.parse
    import urllib.request
    corpo = urllib.parse.urlencode({"data": CONSULTA}).encode()
    # Os servidores públicos falham com frequência quando cheios: três rodadas, com pausa.
    for rodada in range(3):
        if rodada:
            time.sleep(120)
        for servidor in SERVIDORES:
            try:
                pedido = urllib.request.Request(servidor, data=corpo, headers={"User-Agent": AGENTE})
                with urllib.request.urlopen(pedido, timeout=400) as resposta:
                    return json.loads(resposta.read().decode("utf-8"))["elements"]
            except Exception as erro:  # noqa: BLE001
                print(f"  {servidor}: {erro}", file=sys.stderr)
    raise RuntimeError("nenhum servidor Overpass respondeu")


def ler_osm(renovar):
    print("Consultando o OpenStreetMap…")
    elementos = em_cache("osm-museus.json", renovar, baixar_osm)
    itens = {}
    for e in elementos:
        tags = e.get("tags", {})
        lat = e.get("lat", e.get("center", {}).get("lat"))
        lng = e.get("lon", e.get("center", {}).get("lon"))
        nomes = [tags.get(k) for k in ("name", "name:pt", "official_name", "alt_name", "old_name") if tags.get(k)]
        itens[f"{e['type']}/{e['id']}"] = {
            "nomes": nomes,
            "coord": (lat, lng) if lat is not None and lng is not None else None,
            "wikidata": tags.get("wikidata", ""),
            "opening_hours": tags.get("opening_hours", ""),
        }
    print(f"  {len(itens)} museus no OpenStreetMap")
    return itens


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--renovar", action="store_true", help="baixa o OpenStreetMap de novo")
    args = parser.parse_args()

    indice, fichas, museus = ler_dados()
    for ficha in museus:
        for campo in CAMPOS_OSM:
            ficha.pop(campo, None)
        if ficha.pop("coord_fonte", None):  # coordenada que veio de uma rodada anterior deste script
            ficha.pop("coord", None)

    itens = ler_osm(args.renovar)
    por_qid = {f["wikidata"]: f["id"] for f in museus if f.get("wikidata")}
    fixos = {item_id: por_qid[i["wikidata"]] for item_id, i in itens.items() if i["wikidata"] in por_qid}
    pares = corresponder(museus, itens, fixos)
    print(f"  {len(pares)} museus do cadastro com ponto correspondente ({len(fixos)} pela etiqueta wikidata)")

    contagem = {"horario_cadastro": 0, "horario_osm": 0, "coordenadas_osm": 0}
    semanas, coords = {}, {}
    relatorio = ["id\tnome no cadastro\tosm\tnome no osm\tpontuacao\tdistancia_km"]
    for ficha in museus:
        semana = horarios.ler_texto(ficha.get("horario", ""))
        fonte = "cadastro" if semana else ""
        par = pares.get(ficha["id"])
        if par:
            osm_id, pontuacao, distancia = par
            item = itens[osm_id]
            ficha["osm"] = osm_id
            if not semana and item["opening_hours"]:
                semana = horarios.ler_osm(item["opening_hours"])
                fonte = "OpenStreetMap" if semana else ""
                if not ficha.get("horario"):
                    ficha["horario_osm"] = item["opening_hours"]
            if not ficha.get("coord") and item["coord"]:
                ficha["coord"] = [round(item["coord"][0], 5), round(item["coord"][1], 5)]
                ficha["coord_fonte"] = "OpenStreetMap"
                coords[ficha["id"]] = ficha["coord"]
                contagem["coordenadas_osm"] += 1
            dist = "" if distancia is None else f"{distancia:.3f}"
            relatorio.append(f"{ficha['id']}\t{ficha['nome']}\t{osm_id}\t{item['nomes'][0] if item['nomes'] else ''}\t{pontuacao:.2f}\t{dist}")
        if semana:
            ficha["semana"] = semana
            ficha["semana_fonte"] = fonte
            semanas[ficha["id"]] = horarios.codificar(semana)
            contagem["horario_cadastro" if fonte == "cadastro" else "horario_osm"] += 1

    # Índice: horário compacto e coordenadas preenchidas pelo OSM.
    definir_coluna(indice, "semana", semanas)
    ilat, ilng = indice["campos"].index("lat"), indice["campos"].index("lng")
    for linha in indice["museus"]:
        if linha[0] in coords:
            linha[ilat], linha[ilng] = coords[linha[0]]
    # Coordenadas que vieram do OSM numa rodada anterior e não se confirmaram agora saem do índice.
    com_coord = {f["id"] for f in museus if f.get("coord")}
    for linha in indice["museus"]:
        if linha[0] not in com_coord:
            linha[ilat] = linha[ilng] = None

    gravar_dados(indice, fichas)
    resumo = {"pontos_no_osm": len(itens), "correspondencias": len(pares), **contagem}
    atualizar_sobre("osm", resumo)
    (CACHE / "correspondencias-osm.tsv").write_text("\n".join(relatorio), encoding="utf-8")
    print(json.dumps(resumo, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
