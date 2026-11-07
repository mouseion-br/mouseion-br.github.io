# Mouseion (nome provisório)

Catálogo dos museus brasileiros com registro pessoal de visitas.

Os museus vêm do **Cadastro Nacional de Museus** (plataforma [MuseusBR](https://cadastro.museus.gov.br/), Ibram). Fotos, resumos e alguns dados históricos vêm do Wikidata, da Wikipédia e do Wikimedia Commons. O usuário consulta o catálogo, abre a ficha de cada museu, marca os que quer visitar e registra as visitas num livro numerado. Os dados pessoais ficam no `localStorage` do navegador e podem ser exportados em JSON.

## Estrutura

```
index.html
icon.svg
css/style.css
js/
  storage.js    livro de visitas e lista; migração dos formatos antigos; importar/exportar
  dados.js      leitura de dados/museus.json e das fichas por UF
  map.js        mapa (Leaflet + OpenStreetMap)
  app.js        interface
dados/          gerado pelos scripts, não editar à mão
  museus.json   índice de todos os museus (id, nome, município, UF, coordenadas, área, situação, tipo, entrada, foto)
  uf/XX.json    fichas completas, carregadas quando um museu é aberto
  sobre.json    data da coleta e totais
scripts/
  coletar_museusbr.py     1º passo: cadastro do Ibram
  enriquecer_wikidata.py  2º passo: Wikidata, Commons e Wikipédia
  enriquecer_osm.py       3º passo: horários semanais e OpenStreetMap
  horarios.py             leitura de horários (texto do cadastro e opening_hours)
  comum.py                rede, cache, correspondência entre fontes
.github/workflows/atualizar-dados.yml   coleta semanal automática
```

## Rodar localmente

O site carrega os arquivos de `dados/` com `fetch`, então precisa ser aberto por um servidor (abrir o `index.html` direto do disco não funciona):

```
python -m http.server 5501
```

e acessar `http://localhost:5501`. O Live Server do VS Code também serve.

## Atualizar os dados

```
python scripts/coletar_museusbr.py            # usa as páginas em cache, se houver
python scripts/coletar_museusbr.py --renovar  # baixa tudo de novo (cerca de 12 minutos)
```

O script usa a API REST do Tainacan, o sistema em que roda o MuseusBR (`/wp-json/tainacan/v2/collection/208/items`). Ele pede só os campos usados no site e grava as páginas brutas em `scripts/.cache/`, que fica fora do git. Depois disso normaliza os registros e gera os arquivos de `dados/`. O servidor devolve no máximo 96 itens por página, então o script pede 50.

Depois, o cruzamento com o Wikidata:

```
python scripts/enriquecer_wikidata.py            # usa as respostas em cache
python scripts/enriquecer_wikidata.py --renovar
```

O cadastro atual e o Wikidata não compartilham nenhum código (a propriedade P4401 do Wikidata usa os IDs da plataforma antiga). Por isso, cada item é associado a um museu do cadastro pela distância e pelo nome:
- até 300 m: mais da metade das palavras distintivas em comum, sem contar município e estado e tolerando pequenas diferenças de grafia;
- até 3 km: palavras distintivas quase iguais (Jaccard ≥ 0,8), ou um nome contém o outro por inteiro;
- sem coordenada: nome idêntico a um único museu do cadastro.

As regras foram ajustadas para não associar museus vizinhos de nome parecido (por exemplo, "Museu de Arte de São Paulo" e "Museu de Arte Sacra de São Paulo"). Os pares escolhidos ficam em `scripts/.cache/correspondencias.tsv`, para conferência.

Por último, os horários:

```
python scripts/enriquecer_osm.py            # usa o OpenStreetMap em cache
python scripts/enriquecer_osm.py --renovar
```

O horário que o museu informa ao cadastro é texto livre ("De terça a domingo, das 9h às 17h"). `horarios.py` transforma esse texto numa semana estruturada e só aceita o texto se entender tudo. Qualquer palavra fora do previsto ("mediante agendamento", "alguns sábados", "temporariamente", nomes de mês) faz o texto ser recusado, para não indicar "aberto agora" errado. Cerca de 65% dos textos são aceitos. Quando o cadastro não tem horário interpretável, usa-se a etiqueta `opening_hours` do OpenStreetMap. A associação com o OSM usa primeiro a etiqueta `wikidata` dos pontos e depois as mesmas regras de local e nome do Wikidata. Os pares ficam em `scripts/.cache/correspondencias-osm.tsv`.

Os três passos só usam a biblioteca padrão do Python e precisam rodar nesta ordem. Para publicar no GitHub, o workflow `atualizar-dados.yml` roda os três toda segunda-feira e faz commit se houver mudanças.

## Decisões

- **Fonte principal: MuseusBR, não OpenStreetMap.** O cadastro do Ibram tem situação (aberto, fechado, em implantação), tipo, temática, horário, entrada, acessibilidade e código oficial. A primeira versão consultava a API Overpass a partir do navegador, com dados incompletos e limite de requisições.
- **Arquivos estáticos.** Os dados são coletados uma vez por semana e servidos junto com o site. Nada depende de uma API externa no momento do uso, exceto as imagens do mapa.
- **Por padrão, só museus abertos.** Fechados, em implantação e virtuais aparecem quando a opção é marcada.
- **Livro de visitas numerado.** Cada visita recebe um número de ordem que não muda, como no livro de tombo de um museu. É possível registrar mais de uma visita ao mesmo museu. Cada registro guarda uma cópia do nome, do município e da UF.

## Próximos passos

1. Feriados nacionais e estaduais no cálculo de "aberto agora".
2. Devolver ao Wikidata as correspondências encontradas. Uma propriedade com o ID do cadastro atual facilitaria o cruzamento para qualquer projeto.
3. Contas e sincronização entre aparelhos.
4. Registro de exposições, além de museus.

## Licenças dos dados

- Cadastro Nacional de Museus: dados públicos do Ibram. Verificar e citar a licença antes de publicar.
- Wikidata: CC0.
- Resumos da Wikipédia: CC BY-SA 4.0, com link para o verbete na ficha.
- Fotos do Wikimedia Commons: licença de cada arquivo, com autor e licença exibidos junto da foto.
- Mapa: © colaboradores do OpenStreetMap (ODbL).

“Mouseion” é um nome provisório. Antes do lançamento, verificar nome, domínio e marca.
