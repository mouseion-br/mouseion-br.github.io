"""Funções usadas pelos scripts de enriquecimento: rede, cache, leitura e
gravação de dados/ e correspondência entre museus de fontes diferentes."""

import json
import math
import re
import sys
import time
import unicodedata
import urllib.parse
import urllib.request
from collections import defaultdict
from difflib import SequenceMatcher
from pathlib import Path

AGENTE = "Mouseion/0.1 (catalogo de museus brasileiros; coleta semanal)"
RAIZ = Path(__file__).resolve().parent.parent
DADOS = RAIZ / "dados"
CACHE = Path(__file__).resolve().parent / ".cache"


# ---------------------------------------------------------------- rede e cache

def pedir(url, dados=None, tentativas=4, tempo=180):
    corpo = urllib.parse.urlencode(dados).encode() if dados else None
    pedido = urllib.request.Request(url, data=corpo, headers={"User-Agent": AGENTE, "Accept": "application/json"})
    for tentativa in range(tentativas):
        try:
            with urllib.request.urlopen(pedido, timeout=tempo) as resposta:
                return json.loads(resposta.read().decode("utf-8"))
        except Exception as erro:  # noqa: BLE001
            # 429 = excesso de requisições; os serviços pedem pausas longas nesse caso.
            espera = (30 if "429" in str(erro) else 10) * (tentativa + 1)
            print(f"  {erro} (nova tentativa em {espera}s)", file=sys.stderr)
            time.sleep(espera)
    raise RuntimeError(f"falha ao consultar {url[:80]}")


def em_cache(nome, renovar, funcao):
    arquivo = CACHE / nome
    if arquivo.exists() and not renovar:
        return json.loads(arquivo.read_text(encoding="utf-8"))
    resultado = funcao()
    CACHE.mkdir(exist_ok=True)
    arquivo.write_text(json.dumps(resultado, ensure_ascii=False), encoding="utf-8")
    return resultado


def cache_por_chave(nome, chaves, renovar, baixar):
    """Cache item a item: só consulta as chaves que ainda não foram buscadas.
    Chaves sem resultado ficam gravadas como null para não serem pedidas de novo."""
    arquivo = CACHE / nome
    guardado = {} if renovar or not arquivo.exists() else json.loads(arquivo.read_text(encoding="utf-8"))
    faltando = sorted(set(chaves) - set(guardado))
    if faltando:
        novos = baixar(faltando)
        for chave in faltando:
            guardado[chave] = novos.get(chave)
        CACHE.mkdir(exist_ok=True)
        arquivo.write_text(json.dumps(guardado, ensure_ascii=False), encoding="utf-8")
    return {k: v for k, v in guardado.items() if v}


def em_lotes(lista, tamanho):
    for i in range(0, len(lista), tamanho):
        yield lista[i:i + tamanho]


# ---------------------------------------------------------------- dados/

def ler_dados():
    """Devolve (índice, fichas por UF, lista de todas as fichas)."""
    indice = json.loads((DADOS / "museus.json").read_text(encoding="utf-8"))
    fichas = {arquivo.stem: json.loads(arquivo.read_text(encoding="utf-8")) for arquivo in (DADOS / "uf").glob("*.json")}
    return indice, fichas, [f for por_id in fichas.values() for f in por_id.values()]


def gravar_dados(indice, fichas):
    escrever = lambda caminho, dados: caminho.write_text(json.dumps(dados, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    escrever(DADOS / "museus.json", indice)
    for uf, por_id in fichas.items():
        escrever(DADOS / "uf" / f"{uf}.json", por_id)


def definir_coluna(indice, nome, valores, padrao=""):
    """Cria ou substitui uma coluna do índice. `valores` é {id do museu: valor}."""
    campos = indice["campos"]
    if nome not in campos:
        campos.append(nome)
        for linha in indice["museus"]:
            linha.append(padrao)
    i = campos.index(nome)
    for linha in indice["museus"]:
        linha[i] = valores.get(linha[0], padrao)


def atualizar_sobre(chave, valor):
    arquivo = DADOS / "sobre.json"
    sobre = json.loads(arquivo.read_text(encoding="utf-8"))
    sobre[chave] = valor
    arquivo.write_text(json.dumps(sobre, ensure_ascii=False, indent=2), encoding="utf-8")


# ---------------------------------------------------------------- correspondência

GENERICAS = {
    "museu", "museo", "museum", "memorial", "casa", "centro", "cultural", "espaco", "sala", "acervo",
    "municipal", "estadual", "nacional", "historico", "historica", "instituto", "fundacao", "galeria",
    "de", "da", "do", "das", "dos", "e", "a", "o", "em", "na", "no", "the", "of",
    # Temas e instituições muito frequentes: sozinhos não identificam um museu.
    "arte", "artes", "historia", "memoria", "ciencia", "ciencias", "regional", "pedagogico", "cultura",
    "universidade", "federal", "estado", "policia", "civil", "militar", "tribunal", "justica",
}

ESTADOS = {
    "AC": "acre", "AL": "alagoas", "AM": "amazonas", "AP": "amapa", "BA": "bahia", "CE": "ceara",
    "DF": "distrito federal brasilia", "ES": "espirito santo", "GO": "goias", "MA": "maranhao",
    "MG": "minas gerais", "MS": "mato grosso sul", "MT": "mato grosso", "PA": "para", "PB": "paraiba",
    "PE": "pernambuco", "PI": "piaui", "PR": "parana", "RJ": "rio janeiro", "RN": "rio grande norte",
    "RO": "rondonia", "RR": "roraima", "RS": "rio grande sul", "SC": "santa catarina",
    "SE": "sergipe", "SP": "sao paulo", "TO": "tocantins",
}


def normalizar(nome):
    nome = unicodedata.normalize("NFD", nome or "").encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", " ", nome).strip()


def raiz(palavra):
    return palavra[:-1] if len(palavra) > 4 and palavra.endswith("s") else palavra


def nucleo(nome, ignorar=frozenset()):
    return {raiz(p) for p in normalizar(nome).split() if p not in GENERICAS and len(p) > 1} - ignorar


def lugar(museu):
    """Palavras do município e do estado, que não distinguem um museu de outro na mesma cidade."""
    return frozenset(raiz(p) for p in normalizar(f"{museu.get('municipio', '')} {ESTADOS.get(museu.get('uf'), '')} brasil").split())


def em_comum(la, lb):
    """Conta palavras em comum, tolerando grafias próximas ("Russolillo"/"Russolilo")."""
    menor, maior = sorted((la, lb), key=len)
    total = 0
    for p in menor:
        if p in maior or (len(p) >= 5 and any(len(q) >= 5 and SequenceMatcher(None, p, q).ratio() >= 0.85 for q in maior)):
            total += 1
    return total


def semelhanca(a, b, ignorar=frozenset()):
    """Devolve (frouxa, estrita).

    frouxa: serve quando os dois pontos estão quase no mesmo lugar (até 300 m).
      Mais da metade das palavras distintivas do nome mais curto precisa coincidir,
      sem contar o nome do município e do estado.
    estrita: exigida a distâncias maiores; "Museu de Arte de São Paulo" e
      "Museu de Arte Sacra de São Paulo" não passam.
    """
    na, nb = normalizar(a), normalizar(b)
    if not na or not nb:
        return 0.0, 0.0
    if na == nb:
        return 1.0, 1.0
    la, lb = nucleo(a, ignorar), nucleo(b, ignorar)
    comuns = em_comum(la, lb)
    jaccard = comuns / (len(la) + len(lb) - comuns) if la and lb else 0.0
    # "MASP - Museu de Arte de São Paulo Assis Chateaubriand" contém o nome do item inteiro.
    inteiro = len(na) > 14 and len(nb) > 14 and (f" {na} " in f" {nb} " or f" {nb} " in f" {na} ")
    estrita = max(jaccard, 0.9 if inteiro else 0.0)
    contido = comuns / min(len(la), len(lb)) if la and lb else 0.0
    return max(0.9 if inteiro else 0.0, contido * 0.95), estrita


def distancia_km(a, b):
    rad = math.radians
    dlat, dlng = rad(b[0] - a[0]), rad(b[1] - a[1])
    h = math.sin(dlat / 2) ** 2 + math.cos(rad(a[0])) * math.cos(rad(b[0])) * math.sin(dlng / 2) ** 2
    return 6371 * 2 * math.asin(math.sqrt(h))


def corresponder(museus, itens, fixos=None):
    """Associa itens de outra fonte aos museus do cadastro, um para um.

    itens: {id do item: {"nomes": [...], "coord": (lat, lng) ou None}}
    fixos: {id do item: id do museu} já conhecidos por um identificador comum;
           entram antes de qualquer comparação de nome.
    Devolve {id do museu: (id do item, pontuação, distância em km ou None)}.
    """
    grade = defaultdict(list)
    for m in museus:
        if m.get("coord"):
            grade[(round(m["coord"][0], 1), round(m["coord"][1], 1))].append(m)
    por_nome = defaultdict(list)
    for m in museus:
        por_nome[normalizar(m["nome"])].append(m)

    candidatos = [(2.0, 1.0, None, item_id, museu_id) for item_id, museu_id in (fixos or {}).items()]
    for item_id, item in itens.items():
        if not item["nomes"]:
            continue
        if item["coord"]:
            celula = (round(item["coord"][0], 1), round(item["coord"][1], 1))
            vizinhos = [m for dl in (-0.1, 0, 0.1) for dg in (-0.1, 0, 0.1)
                        for m in grade.get((round(celula[0] + dl, 1), round(celula[1] + dg, 1)), [])]
            for m in vizinhos:
                d = distancia_km(item["coord"], m["coord"])
                if d > 3:
                    continue
                ignorar = lugar(m)
                notas = [semelhanca(n, m["nome"], ignorar) for n in item["nomes"]]
                frouxa = max(f for f, _ in notas)
                estrita = max(e for _, e in notas)
                if d <= 0.3 and frouxa > 0.5:
                    candidatos.append((frouxa - d, frouxa, d, item_id, m["id"]))
                elif estrita >= 0.8:
                    candidatos.append((estrita - d / 10, estrita, d, item_id, m["id"]))
        else:
            for nome in item["nomes"]:
                iguais = por_nome.get(normalizar(nome), [])
                if len(iguais) == 1:
                    candidatos.append((0.9, 1.0, None, item_id, iguais[0]["id"]))
                    break

    candidatos.sort(key=lambda c: c[0], reverse=True)
    usados_item, usados_museu, pares = set(), set(), {}
    for _, s, d, item_id, museu_id in candidatos:
        if item_id in usados_item or museu_id in usados_museu:
            continue
        usados_item.add(item_id)
        usados_museu.add(museu_id)
        pares[museu_id] = (item_id, s, d)
    return pares
