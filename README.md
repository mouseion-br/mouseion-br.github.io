# Mouseion

Catálogo dos museus brasileiros, com registro pessoal de visitas.

**→ [rodrigosqrt3.github.io/Mouseion](https://rodrigosqrt3.github.io/Mouseion/)**

---

O Brasil tem mais de quatro mil museus cadastrados, de grandes instituições como o MASP ao acervo de história local de uma cidade de poucos mil habitantes. O Ibram mantém um cadastro oficial de todos eles, o [Cadastro Nacional de Museus](https://cadastro.museus.gov.br/). É uma fonte rica, mas feita para administração, não para quem quer decidir para onde ir num sábado à tarde. O Mouseion pega esse cadastro, cruza com o que outras fontes abertas sabem sobre cada museu, e apresenta tudo numa forma que dá para navegar, buscar e planejar visitas.

O nome vem do grego *mouseion*, "sede das Musas", que deu origem à palavra museu.

## O que dá para fazer

- **Buscar e filtrar** os 4.155 museus do cadastro por nome, cidade, estado ou área temática. Por padrão aparecem só os abertos; os fechados e virtuais ficam a um clique de distância.
- **Ver quais estão abertos agora.** Pouco menos da metade tem horário semanal que o Mouseion conseguiu ler, e para esses ele mostra se está aberto, até quando, e quando abre a seguir, no fuso do museu.
- **Filtrar por entrada gratuita** (mais de 3.600 são gratuitos ou pedem contribuição voluntária) ou por museus que têm foto.
- **Abrir a ficha de cada museu**: foto, resumo da Wikipédia, horários da semana, endereço, acessibilidade, ano de fundação, arquiteto, visitação anual quando disponíveis, e os museus num raio de 5 km.
- **Ver no mapa** tudo de uma vez, ou o que está perto de você.
- **Manter um livro de visitas.** Cada visita registrada recebe um número de ordem, como entrada num livro de tombo. Dá para dar nota, escrever observações, manter uma lista "quero visitar" e ver os estados que você já visitou marcados num carimbo roxo.

Com uma conta, o livro e a lista ficam salvos no servidor e aparecem em qualquer aparelho.

## Aparência

O design se inspira em objetos de museu, não em templates de aplicativo: as entradas do catálogo se parecem com etiquetas de parede, a ficha de cada museu é disposta como uma ficha catalográfica pautada, as visitas ficam num livro numerado, e os estados visitados ganham carimbo. Duas fontes fazem todo o trabalho: Archivo para texto e Courier Prime para números, datas e campos de ficha.

## De onde vêm os dados

| Fonte | O que fornece |
|---|---|
| [Cadastro Nacional de Museus](https://cadastro.museus.gov.br/) (Ibram) | Lista de museus, localização, status, tipo, área, horários, entrada, acessibilidade, contato |
| [Wikidata](https://www.wikidata.org/) | Ano de fundação, arquiteto, visitação anual e link para fotos e artigos |
| [Wikimedia Commons](https://commons.wikimedia.org/) | Fotos, mostradas com autor e licença |
| [Wikipédia](https://pt.wikipedia.org/) (português) | Resumos curtos, com link para o artigo completo |
| [OpenStreetMap](https://www.openstreetmap.org/) | Horários onde o cadastro não tem um usável, e o mapa base |

Algumas ressalvas honestas:

- **O cadastro é autodeclarado.** Cada museu preenche sua própria entrada, e algumas têm anos de desatualização. Correções precisam ser feitas no próprio cadastro.
- **A ligação com o Wikidata é uma estimativa.** O cadastro e o Wikidata não compartilham nenhum identificador, então o cruzamento é feito por localização e nome. As regras são propositalmente conservadoras, e 2.045 museus foram associados. Alguns links ainda podem estar errados; a ficha de cada museu leva ao item do Wikidata usado, o que facilita identificar erros.
- **Os horários são lidos de texto livre.** Os museus escrevem o horário com as próprias palavras ("De terça a domingo, das 9h às 17h"). O Mouseion só aceita o texto se entender tudo; qualquer coisa como "mediante agendamento", "alguns sábados" ou "temporariamente" faz ele ignorar o texto em vez de arriscar. Isso cobre cerca de 65% dos textos. Feriados não são considerados; confirme com o museu antes de ir.

## Rodando localmente

Não há etapa de build. O site carrega os dados com `fetch`, então precisa ser servido, não aberto como arquivo:

```
python -m http.server 5501
```

Abra `http://localhost:5501`. O Live Server do VS Code também funciona.

## Atualizando os dados

Os arquivos em `dados/` são gerados por três scripts Python que usam só a biblioteca padrão. Rode na ordem:

```
python scripts/coletar_museusbr.py      # cadastro, cerca de 12 minutos do zero
python scripts/enriquecer_wikidata.py   # Wikidata, Commons e Wikipédia
python scripts/enriquecer_osm.py        # horários e OpenStreetMap
```

Cada script guarda em cache o que baixa em `scripts/.cache/` e reutiliza na próxima execução. Adicione `--renovar` para buscar tudo de novo. As correspondências escolhidas para Wikidata e OpenStreetMap ficam em `scripts/.cache/correspondencias*.tsv` para revisão.

Um workflow do GitHub Actions (`.github/workflows/atualizar-dados.yml`) roda os três toda segunda-feira e commita o resultado.

Alguns detalhes técnicos que deram trabalho:

- O cadastro roda em [Tainacan](https://tainacan.org/), que expõe uma API REST em `/wp-json/tainacan/v2/collection/208/items`. O servidor limita as páginas a 96 itens independente do que você pedir, mas calcula os offsets pelo tamanho pedido, então pedir 100 pula registros silenciosamente. O script pede 50.
- A propriedade P4401 do Wikidata aponta para IDs da versão anterior do cadastro, não da atual, daí o cruzamento cair de volta para localização e nome.
- As coordenadas são checadas contra o polígono do estado declarado pelo museu; 28 que apontavam para outro lugar foram descartadas.

## Estrutura

```
index.html, css/, js/     o site (HTML, CSS e JavaScript sem frameworks; Leaflet para o mapa)
dados/                    dados gerados: índice de todos os museus e um arquivo por estado
scripts/                  pipeline de dados
supabase/                 schema do banco (tabelas de visitas e lista, com RLS)
```

## Próximos passos

- Feriados no cálculo de "aberto agora"
- Registro de exposições, não só de museus
- Devolver as correspondências cadastro–Wikidata para o próprio Wikidata, para outros projetos não precisarem refazer esse trabalho

## Licenças

Dados do cadastro são do Ibram. Conteúdo do Wikidata é CC0. Resumos da Wikipédia são CC BY-SA 4.0 e linkam para os artigos. Fotos do Wikimedia Commons mantêm suas próprias licenças, mostradas junto a cada foto. Dados do mapa © contribuidores do OpenStreetMap (ODbL).
