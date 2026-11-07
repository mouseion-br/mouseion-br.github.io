"""Interpretação de horários de funcionamento.

Dois formatos de entrada:
  - texto livre do cadastro ("De terça a domingo, das 9h às 17h");
  - etiqueta opening_hours do OpenStreetMap ("Tu-Su 09:00-17:00; Mo off").

As duas funções devolvem uma semana: lista de 7 posições (0 = domingo …
6 = sábado), cada uma com uma lista de intervalos [início, fim] em minutos
desde a meia-noite. Devolvem None quando o texto não é entendido por
completo: é melhor não mostrar "aberto agora" do que mostrar errado.
Feriados são ignorados.
"""

import re
import unicodedata

DIAS = {
    "domingo": 0, "dom": 0,
    "segunda": 1, "seg": 1,
    "terca": 2, "ter": 2,
    "quarta": 3, "qua": 3,
    "quinta": 4, "qui": 4,
    "sexta": 5, "sex": 5,
    "sabado": 6, "sab": 6,
}

# Palavras que podem aparecer sem mudar o sentido.
LIGACAO = {
    "de", "a", "as", "das", "do", "da", "dos", "e", "ao", "aos", "nos", "nas", "no", "na", "em",
    "ate", "feira", "feiras", "h", "hs", "hrs", "horas", "hr", "min", "aberto", "aberta", "abertos",
    "funcionamento", "horario", "horarios", "visitacao", "visitas", "visita", "atendimento",
    "publico", "ao", "o", "os", "inclusive", "tambem", "periodo", "todas", "todos", "partir",
    "entre", "pela", "pelo", "manha", "tarde", "noite", "com", "intervalo", "para", "almoco",
    "funciona", "funcionando", "expediente", "dias", "dia",
}
FECHADO = {"fechado", "fechada", "fechados", "fechadas"}
FERIADOS = {"feriado", "feriados", "pontos", "facultativos", "facultativo"}

SEPARADOR_HORA = r"(?:as|a|ate|-|–|—|/)"


def sem_acento(texto):
    return unicodedata.normalize("NFD", texto).encode("ascii", "ignore").decode().lower()


def minutos(hora, minuto):
    h, m = int(hora), int(minuto or 0)
    if h > 24 or m > 59:
        raise ValueError
    return h * 60 + m


def semana_vazia():
    return [[] for _ in range(7)]


# ---------------------------------------------------------------- texto do cadastro

# As alternativas mais longas vêm antes: senão "17 horas" casa só o "h" e sobra "oras".
HORA = r"(\d{1,2})(?:\s*[:h]\s*(\d{2}))?\s*(?:horas|hrs|hs|h|min)?"
INTERVALO = re.compile(rf"{HORA}\s*{SEPARADOR_HORA}\s*{HORA}")


def ler_texto(texto):
    if not texto:
        return None
    # Travessões antes de tirar os acentos, que os apagaria ("08:00–17:00").
    t = sem_acento(texto.replace("–", "-").replace("—", "-").replace("&gt;", " ").replace("&lt;", " "))
    # Cola de digitação: "16h30h", "às11h30", "12h30min".
    t = re.sub(r"(\d)\s*hs?\b", r"\1h", t)
    t = re.sub(r"(\d{1,2})h(\d{2})(?:h|min)\b", r"\1h\2", t)
    t = t.replace("-feira", " feira")

    itens = []          # sequência de ("dias", conjunto) e ("horas", [inicio, fim])
    resto = []          # palavras não reconhecidas
    posicao = 0
    for achado in INTERVALO.finditer(t):
        itens_trecho, resto_trecho = ler_dias(t[posicao:achado.start()])
        itens += itens_trecho
        resto += resto_trecho
        try:
            inicio = minutos(achado.group(1), achado.group(2))
            fim = minutos(achado.group(3), achado.group(4))
        except ValueError:
            return None
        if fim <= inicio:
            return None
        itens.append(("horas", [inicio, fim]))
        posicao = achado.end()
    itens_trecho, resto_trecho = ler_dias(t[posicao:])
    itens += itens_trecho
    resto += resto_trecho

    if resto or not any(tipo == "horas" for tipo, _ in itens):
        return None
    return montar(itens)


def ler_dias(trecho):
    """Lê expressões de dias num trecho sem horários.
    Devolve (itens, palavras_que_sobraram)."""
    palavras = re.findall(r"[a-z]+|\d+", trecho)
    itens, resto = [], []
    i = 0
    while i < len(palavras):
        p = palavras[i]
        dia = dia_de(p)
        if dia is not None:
            # intervalo "segunda a sexta", "quarta à segunda", "domingo a domingo"
            j = i + 1
            while j < len(palavras) and palavras[j] in {"feira", "feiras"}:
                j += 1
            if j + 1 < len(palavras) and palavras[j] in {"a", "as", "ate"} and dia_de(palavras[j + 1]) is not None:
                fim = dia_de(palavras[j + 1])
                itens.append(("dias", faixa(dia, fim)))
                i = j + 2
                continue
            itens.append(("dias", {dia}))
        elif p in {"fim", "fins", "final", "finais"} and palavras[i + 1:i + 3] == ["de", "semana"]:
            itens.append(("dias", {6, 0}))
            i += 3
            continue
        elif p == "dias" and palavras[i + 1:i + 2] == ["uteis"]:
            itens.append(("dias", {1, 2, 3, 4, 5}))
            i += 2
            continue
        elif p in FECHADO:
            itens.append(("fechado", None))
        elif p == "diariamente":
            itens.append(("dias", set(range(7))))
        elif p in {"todos", "todas"} and i + 2 < len(palavras) and palavras[i + 1] == "os" and palavras[i + 2] == "dias":
            itens.append(("dias", set(range(7))))
            i += 3
            continue
        elif p in FERIADOS:
            itens.append(("dias", set()))
        elif p in LIGACAO:
            pass
        else:
            resto.append(p)
        i += 1
    return itens, resto


def dia_de(palavra):
    palavra = palavra[:-1] if palavra.endswith("s") and palavra[:-1] in DIAS else palavra
    return DIAS.get(palavra)


def faixa(inicio, fim):
    if inicio == fim:
        return set(range(7))
    dias, d = set(), inicio
    while True:
        dias.add(d)
        if d == fim:
            return dias
        d = (d + 1) % 7


def montar(itens):
    """Associa grupos de dias aos horários que os acompanham.
    Aceita "dias horas", "horas dias" e várias faixas de horas seguidas."""
    semana = semana_vazia()
    dias_atuais, horas_soltas = None, []
    ultimo = None
    for tipo, valor in itens:
        if tipo == "fechado":
            # "Segunda: fechado" — os dias citados ficam sem horário.
            if horas_soltas:
                return None
            dias_atuais = None
        elif tipo == "dias":
            if ultimo == "dias" and dias_atuais is not None:
                dias_atuais = dias_atuais | valor
            else:
                dias_atuais = set(valor)
            if horas_soltas:
                for d in dias_atuais:
                    semana[d] += horas_soltas
                horas_soltas = []
                dias_atuais = None  # já usados; o próximo horário precisa de novos dias
        else:
            if dias_atuais is not None:
                for d in dias_atuais:
                    semana[d].append(valor)
            else:
                horas_soltas.append(valor)
        ultimo = tipo
    if horas_soltas:
        # horários sem dia dito ("09:00-17:00") valem para todos os dias só se nada mais foi dito
        if any(semana):
            return None
        for d in range(7):
            semana[d] += horas_soltas
    return limpar(semana)


def limpar(semana):
    for d in range(7):
        intervalos = sorted({tuple(x) for x in semana[d]})
        unidos = []
        for inicio, fim in intervalos:
            if unidos and inicio <= unidos[-1][1]:
                unidos[-1][1] = max(unidos[-1][1], fim)
            else:
                unidos.append([inicio, fim])
        semana[d] = unidos
    return semana if any(semana) else None


# ---------------------------------------------------------------- OpenStreetMap

DIAS_OSM = {"su": 0, "mo": 1, "tu": 2, "we": 3, "th": 4, "fr": 5, "sa": 6}


def ler_osm(texto):
    """Lê o subconjunto comum de opening_hours. Muitas etiquetas no Brasil estão
    em português ("Terça a domingo, das 9h às 17h"); essas vão para ler_texto."""
    if not texto:
        return None
    t = texto.strip().lower()
    if t == "24/7":
        return [[[0, 1440]] for _ in range(7)]
    if not re.match(r"^(?:ph|su|mo|tu|we|th|fr|sa|\d{2}:\d{2})", t):
        return ler_texto(texto)
    # Erro comum: vírgula no lugar de ponto e vírgula entre regras ("Tu-Fr 10:00-17:00, Sa 10:00-21:00").
    # Só depois de um horário: "Sa,Su,PH off" é uma lista de dias válida.
    t = re.sub(r"(?<=\d),\s*(?=(?:ph|su|mo|tu|we|th|fr|sa)\b)", "; ", t)
    semana = semana_vazia()
    algo = False
    for regra in [r.strip() for r in t.split(";") if r.strip()]:
        achado = re.fullmatch(r"((?:ph|su|mo|tu|we|th|fr|sa)(?:\s*[-,]\s*(?:ph|su|mo|tu|we|th|fr|sa))*)?\s*(.*)", regra)
        dias_txt, horas_txt = achado.group(1), achado.group(2).strip()
        dias = dias_osm(dias_txt) if dias_txt else set(range(7))
        if dias is None:
            return None
        if horas_txt in {"off", "closed"}:
            for d in dias:
                semana[d] = []
            continue
        intervalos = []
        for parte in horas_txt.split(","):
            h = re.fullmatch(r"(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})", parte.strip())
            if not h:
                return None
            inicio, fim = minutos(h.group(1), h.group(2)), minutos(h.group(3), h.group(4))
            if fim <= inicio:
                return None
            intervalos.append([inicio, fim])
        for d in dias:  # no OSM, uma regra posterior substitui a anterior nos dias que cita
            semana[d] = list(intervalos)
        algo = True
    return limpar(semana) if algo else None


def dias_osm(texto):
    dias = set()
    for parte in texto.split(","):
        parte = parte.strip()
        if parte == "ph":
            continue
        if "-" in parte:
            a, b = [p.strip() for p in parte.split("-", 1)]
            if a not in DIAS_OSM or b not in DIAS_OSM:
                return None
            dias |= faixa(DIAS_OSM[a], DIAS_OSM[b]) if a != b else {DIAS_OSM[a]}
        elif parte in DIAS_OSM:
            dias.add(DIAS_OSM[parte])
        else:
            return None
    return dias


# ---------------------------------------------------------------- formato compacto

def codificar(semana):
    """"540-1020|540-1020,780-1080|…" — 7 posições, de domingo a sábado."""
    return "|".join(",".join(f"{a}-{b}" for a, b in dia) for dia in semana)
