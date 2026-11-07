"""Coleta o Cadastro Nacional de Museus (plataforma MuseusBR, Ibram) e gera
os arquivos estáticos usados pelo site.

Uso:
    python scripts/coletar_museusbr.py            # baixa (usa cache se houver) e gera
    python scripts/coletar_museusbr.py --renovar  # ignora o cache e baixa tudo de novo

Saída:
    dados/museus.json        índice leve de todos os museus (carregado na abertura)
    dados/uf/<UF>.json       fichas completas, separadas por estado (carregadas sob demanda)
    dados/sobre.json         data da coleta, totais e fonte

Só usa a biblioteca padrão do Python.
"""

import argparse
import json
import re
import sys
import time
import unicodedata
import urllib.request
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

API = "https://cadastro.museus.gov.br/wp-json/tainacan/v2/collection/208/items"
# O servidor devolve no máximo 96 itens por página, mesmo que se peça mais,
# e calcula o deslocamento com o valor pedido. Pedir acima disso pula registros.
POR_PAGINA = 50
AGENTE = "Mouseion/0.1 (catalogo de museus; coleta semanal)"

# IDs dos metadados da coleção 208 (consultados em /collection/208/metadata).
CAMPOS = {
    214: "titulo",
    274: "mus_tipo",
    216: "descricao",
    1200: "site-4",
    1219: "telefone",
    1367: "logradouro",
    1375: "numero-2",
    2261: "bairro-3",
    2797: "cep-4",
    15568: "municipio",
    15563: "uf",
    228: "location",
    259: "esfera",
    2011: "ano-de-abertura",
    2030: "instituicao-mantenedora",
    279: "mus_tipo_tematica",
    2178: "taxonomia",
    269: "mus_status",
    2904: "a-entrada-ao-museu-e-cobrada",
    1508: "dias-e-horarios-de-abertura-para-o-publico",
    254: "acessibilidade_fisica",
    15171: "codigo-identificador-ibram-2",
}

RAIZ = Path(__file__).resolve().parent.parent
CACHE = Path(__file__).resolve().parent / ".cache"
SAIDA = RAIZ / "dados"

UFS = {
    "AC", "AL", "AM", "AP", "BA", "CE", "DF", "ES", "GO", "MA", "MG", "MS", "MT", "PA",
    "PB", "PE", "PI", "PR", "RJ", "RN", "RO", "RR", "RS", "SC", "SE", "SP", "TO",
}


# ---------------------------------------------------------------- coleta

def baixar(pagina):
    meta = ",".join(str(i) for i in CAMPOS)
    url = (f"{API}?perpage={POR_PAGINA}&paged={pagina}&orderby=id&order=ASC"
           f"&fetch_only=title,thumbnail,url&fetch_only_meta={meta}")
    pedido = urllib.request.Request(url, headers={"User-Agent": AGENTE, "Accept": "application/json"})
    for tentativa in range(4):
        try:
            with urllib.request.urlopen(pedido, timeout=90) as resposta:
                total = int(resposta.headers.get("X-WP-Total", 0))
                return json.loads(resposta.read().decode("utf-8")), total
        except Exception as erro:  # noqa: BLE001 - qualquer falha de rede vale nova tentativa
            espera = 5 * (tentativa + 1)
            print(f"  página {pagina}: {erro} (nova tentativa em {espera}s)", file=sys.stderr)
            time.sleep(espera)
    raise RuntimeError(f"não foi possível baixar a página {pagina}")


def coletar(renovar):
    CACHE.mkdir(exist_ok=True)
    itens = []
    pagina, paginas = 1, None
    while paginas is None or pagina <= paginas:
        arquivo = CACHE / f"pagina-{pagina:03d}.json"
        if arquivo.exists() and not renovar:
            dados = json.loads(arquivo.read_text(encoding="utf-8"))
        else:
            dados, total = baixar(pagina)
            dados["_total"] = total
            arquivo.write_text(json.dumps(dados, ensure_ascii=False), encoding="utf-8")
            time.sleep(1)
        if paginas is None:
            total = dados["_total"]
            paginas = -(-total // POR_PAGINA)
        print(f"página {pagina}/{paginas}: {len(dados['items'])} registros")
        if len(dados["items"]) < POR_PAGINA and pagina < paginas:
            print(f"  aviso: página {pagina} veio incompleta", file=sys.stderr)
        itens.extend(dados["items"])
        pagina += 1
    unicos = len({item["id"] for item in itens})
    if unicos != total:
        print(f"aviso: a API informa {total} registros, foram coletados {unicos}", file=sys.stderr)
    return itens


# ---------------------------------------------------------------- normalização

def texto(valor):
    if valor is None or valor is False:
        return ""
    valor = re.sub(r"<[^>]+>", " ", str(valor))
    valor = valor.replace("&nbsp;", " ").replace("&amp;", "&")
    return re.sub(r"\s+", " ", valor).strip()


def termo(meta, chave):
    """Valor de um metadado do tipo taxonomia com um único termo."""
    valor = (meta.get(chave) or {}).get("value")
    if isinstance(valor, list):
        valor = valor[0] if valor else None
    nome = texto(valor.get("name")) if isinstance(valor, dict) else ""
    return "" if nao_informado(nome) else nome


def termos(meta, chave):
    """Valor de um metadado do tipo taxonomia com vários termos."""
    valor = (meta.get(chave) or {}).get("value")
    if isinstance(valor, dict):
        valor = [valor]
    if not isinstance(valor, list):
        return []
    nomes = [texto(v.get("name")) for v in valor if isinstance(v, dict)]
    return [n for n in nomes if not nao_informado(n) and "NÃO POSSUI" not in n.upper()]


VAZIOS = {"nao informado", "nao se aplica", "nao possui", "nao tem", "-", "--", "0", "n/a", "na", "x"}


def simples(meta, chave):
    valor = texto((meta.get(chave) or {}).get("value_as_string"))
    return "" if sem_acento(valor).strip(" .") in VAZIOS else valor


# Retângulos aproximados de cada UF: (lat mín, lat máx, lng mín, lng máx).
# Servem só para descartar coordenadas que caem longe do estado declarado.
LIMITES_UF = {
    "AC": (-11.2, -7.1, -74.0, -66.6), "AL": (-10.5, -8.8, -38.3, -35.1),
    "AM": (-9.9, 2.3, -73.8, -56.1), "AP": (-1.3, 4.5, -54.9, -49.8),
    "BA": (-18.4, -8.5, -46.7, -37.3), "CE": (-7.9, -2.7, -41.5, -37.2),
    "DF": (-16.1, -15.5, -48.3, -47.3), "ES": (-21.3, -17.8, -41.9, -39.6),
    "GO": (-19.5, -12.4, -53.3, -45.9), "MA": (-10.3, -1.0, -48.8, -41.8),
    "MG": (-23.0, -14.2, -51.1, -39.8), "MS": (-24.1, -17.1, -58.2, -50.9),
    "MT": (-18.1, -7.3, -61.7, -50.2), "PA": (-9.9, 2.6, -58.9, -46.0),
    "PB": (-8.3, -6.0, -38.8, -34.7), "PE": (-9.5, -3.8, -41.4, -32.3),
    "PI": (-11.0, -2.7, -46.0, -40.3), "PR": (-26.8, -22.5, -54.7, -48.0),
    "RJ": (-23.4, -20.7, -44.9, -40.9), "RN": (-7.0, -4.8, -38.6, -34.9),
    "RO": (-13.7, -7.9, -66.9, -59.7), "RR": (-1.6, 5.3, -64.9, -58.8),
    "RS": (-33.8, -27.0, -57.7, -49.6), "SC": (-29.4, -25.9, -53.9, -48.3),
    "SE": (-11.6, -9.5, -38.3, -36.4), "SP": (-25.4, -19.7, -53.2, -44.1),
    "TO": (-13.5, -5.1, -50.8, -45.7),
}
MARGEM = 0.3
coordenadas_descartadas = Counter()


def dentro(uf, lat, lng):
    limites = LIMITES_UF.get(uf)
    if not limites:
        return -34.0 <= lat <= 5.5 and -74.5 <= lng <= -28.5
    lat0, lat1, lng0, lng1 = limites
    return lat0 - MARGEM <= lat <= lat1 + MARGEM and lng0 - MARGEM <= lng <= lng1 + MARGEM


def coordenadas(meta, uf):
    bruto = simples(meta, "location")
    partes = [p.strip() for p in bruto.split(",")]
    try:
        lat, lng = float(partes[0]), float(partes[1])
    except (ValueError, IndexError):
        coordenadas_descartadas["vazia ou ilegível"] += 1
        return None
    if dentro(uf, lat, lng):
        return round(lat, 5), round(lng, 5)
    if dentro(uf, lng, lat):  # latitude e longitude invertidas
        coordenadas_descartadas["invertida (corrigida)"] += 1
        return round(lng, 5), round(lat, 5)
    coordenadas_descartadas["fora da UF declarada"] += 1
    return None


ESTADOS = {
    "acre", "alagoas", "amapa", "amazonas", "bahia", "ceara", "distrito federal", "espirito santo",
    "goias", "maranhao", "mato grosso", "mato grosso do sul", "minas gerais", "para", "paraiba",
    "parana", "pernambuco", "piaui", "rio de janeiro", "rio grande do norte", "rio grande do sul",
    "rondonia", "roraima", "santa catarina", "sao paulo", "sergipe", "tocantins",
}
MINUSCULAS = {"a", "as", "o", "os", "e", "de", "da", "das", "do", "dos", "em", "na", "no", "nas", "nos", "à", "ao", "aos", "para"}


def municipio(valor):
    """O cadastro desambigua homônimos como "Cruzeiro do Sul (Acre)"; a UF já aparece à parte."""
    parenteses = re.search(r"\s*\(([^)]+)\)\s*$", valor)
    if parenteses and sem_acento(parenteses.group(1)) in ESTADOS:
        return valor[:parenteses.start()]
    return valor


def caixa(nome):
    """Converte nomes cadastrados inteiramente em maiúsculas; os demais ficam como estão."""
    letras = [c for c in nome if c.isalpha()]
    if len(letras) < 6 or any(c.islower() for c in letras):
        return nome
    palavras = nome.lower().split(" ")
    inicial = lambda p: re.sub(r"[^\W\d_]", lambda m: m.group().upper(), p, count=1)
    return " ".join(p if i and p in MINUSCULAS else inicial(p) for i, p in enumerate(palavras))


def sem_acento(valor):
    return unicodedata.normalize("NFD", valor or "").encode("ascii", "ignore").decode().lower()


def site(valor):
    valor = valor.split(" ")[0].strip()
    if not valor or "." not in valor:
        return ""
    if not re.match(r"^https?://", valor, re.I):
        valor = "http://" + valor
    return valor


def nao_informado(valor):
    return not valor or valor.startswith("-") or "NÃO INFORMADO" in valor.upper() or "NÃO SE APLICA" in valor.upper()


def normalizar(item):
    meta = item.get("metadata") or {}
    nome = texto(item.get("title")) or simples(meta, "titulo")
    uf = termo(meta, "uf").upper()
    if not nome:
        return None

    thumb = item.get("thumbnail") or {}
    imagem = ""
    for tamanho in ("medium_large", "medium", "large", "full"):
        dados = thumb.get(tamanho)
        if isinstance(dados, list) and dados and dados[0]:
            imagem = dados[0]
            break

    endereco = ", ".join(filter(None, [simples(meta, "logradouro"), simples(meta, "numero-2")]))
    bairro = simples(meta, "bairro-3")
    ano = simples(meta, "ano-de-abertura")
    ano = ano if re.fullmatch(r"1[5-9]\d\d|20[0-2]\d", ano) else ""
    entrada = simples(meta, "a-entrada-ao-museu-e-cobrada")

    return {
        "id": str(item["id"]),
        "codigo": simples(meta, "codigo-identificador-ibram-2"),
        "nome": caixa(nome),
        "municipio": municipio(termo(meta, "municipio")),
        "uf": uf if uf in UFS else "",
        "coord": coordenadas(meta, uf),
        "tipo": termo(meta, "mus_tipo"),
        "tematica": termo(meta, "mus_tipo_tematica"),
        "status": termo(meta, "mus_status"),
        "esfera": termo(meta, "esfera"),
        "ano": ano,
        "mantenedora": simples(meta, "instituicao-mantenedora"),
        "descricao": simples(meta, "descricao"),
        "horario": simples(meta, "dias-e-horarios-de-abertura-para-o-publico"),
        "entrada": "" if nao_informado(entrada) else entrada,
        "acessibilidade": termos(meta, "acessibilidade_fisica"),
        "tipologias": termos(meta, "taxonomia"),
        "endereco": endereco,
        "bairro": bairro,
        "cep": simples(meta, "cep-4"),
        "telefone": simples(meta, "telefone"),
        "site": site(simples(meta, "site-4")),
        "imagem": imagem,
        "fonte": item.get("url", ""),
    }


# Rótulos curtos para as temáticas do Ibram (usados no filtro "Área" do site).
TEMATICAS = [
    ("historia", "História"),
    ("artes", "Artes e arquitetura"),
    ("ciencias exatas", "Ciências naturais e exatas"),
    ("antropologia", "Antropologia e arqueologia"),
    ("educacao", "Educação, esporte e lazer"),
    ("comunicacao", "Comunicação e transporte"),
    ("producao", "Produção de bens e serviços"),
    ("defesa", "Defesa e segurança"),
]


def rotulo_tematica(valor):
    chave = sem_acento(valor)
    for trecho, rotulo in TEMATICAS:
        if trecho in chave:
            return rotulo
    return valor


# Resposta à pergunta "A entrada ao museu é cobrada?"
ENTRADA = {"nao": "G", "contribuicao voluntaria": "C", "sim": "P"}


def gerar(museus):
    SAIDA.mkdir(exist_ok=True)
    (SAIDA / "uf").mkdir(exist_ok=True)

    indice = []
    por_uf = defaultdict(list)
    for m in museus:
        m["area"] = rotulo_tematica(m["tematica"])
        indice.append([
            m["id"], m["nome"], m["municipio"], m["uf"],
            m["coord"][0] if m["coord"] else None,
            m["coord"][1] if m["coord"] else None,
            m["area"], m["status"], m["tipo"],
            ENTRADA.get(sem_acento(m["entrada"]), ""),
        ])
        por_uf[m["uf"] or "XX"].append({k: v for k, v in m.items() if v not in ("", [], None)})

    indice.sort(key=lambda linha: (linha[3], sem_acento(linha[2]), sem_acento(linha[1])))
    # entrada: G = gratuita, C = contribuição voluntária, P = paga
    campos = ["id", "nome", "municipio", "uf", "lat", "lng", "area", "status", "tipo", "entrada"]
    escrever(SAIDA / "museus.json", {"campos": campos, "museus": indice})
    for uf, lista in por_uf.items():
        escrever(SAIDA / "uf" / f"{uf}.json", {m["id"]: m for m in lista})

    sobre = {
        "fonte": "Cadastro Nacional de Museus — plataforma MuseusBR (Ibram)",
        "url": "https://cadastro.museus.gov.br/",
        "coletado_em": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        "total": len(museus),
        "com_coordenadas": sum(1 for m in museus if m["coord"]),
        "coordenadas": dict(coordenadas_descartadas),
        "status": dict(Counter(m["status"] or "(vazio)" for m in museus).most_common()),
        "areas": dict(Counter(m["area"] or "(vazio)" for m in museus).most_common()),
        "tipos": dict(Counter(m["tipo"] or "(vazio)" for m in museus).most_common()),
        "por_uf": dict(sorted(Counter(m["uf"] or "XX" for m in museus).items())),
    }
    escrever(SAIDA / "sobre.json", sobre, indent=2)
    return sobre


def escrever(caminho, dados, indent=None):
    separadores = (",", ": ") if indent else (",", ":")
    caminho.write_text(json.dumps(dados, ensure_ascii=False, indent=indent, separators=separadores), encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--renovar", action="store_true", help="ignora as páginas em cache")
    args = parser.parse_args()

    brutos = coletar(args.renovar)
    vistos, museus = set(), []
    for item in brutos:
        m = normalizar(item)
        if m and m["id"] not in vistos:
            vistos.add(m["id"])
            museus.append(m)
    sobre = gerar(museus)
    print(json.dumps({k: sobre[k] for k in ("total", "com_coordenadas", "coordenadas", "status", "areas", "tipos")}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
