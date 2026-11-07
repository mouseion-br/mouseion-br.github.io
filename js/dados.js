/* Leitura dos arquivos gerados por scripts/coletar_museusbr.py.
 *   dados/museus.json   índice de todos os museus (carregado uma vez)
 *   dados/uf/<UF>.json  fichas completas, buscadas quando um museu é aberto
 */
(function () {
  let indice = null;
  let sobre = null;
  const fichasPorUF = new Map();

  async function json(caminho) {
    const resposta = await fetch(caminho);
    if (!resposta.ok) throw new Error(`${caminho}: ${resposta.status}`);
    return resposta.json();
  }

  async function carregar() {
    if (indice) return indice;
    const [bruto, info] = await Promise.all([json('dados/museus.json'), json('dados/sobre.json').catch(() => null)]);
    const pos = Object.fromEntries(bruto.campos.map((campo, i) => [campo, i]));
    indice = bruto.museus.map(linha => {
      const museu = {};
      for (const [campo, i] of Object.entries(pos)) museu[campo] = linha[i];
      museu.busca = semAcento(`${museu.nome} ${museu.municipio} ${museu.uf}`);
      return museu;
    });
    sobre = info;
    return indice;
  }

  async function ficha(museu) {
    const uf = museu.uf || 'XX';
    if (!fichasPorUF.has(uf)) fichasPorUF.set(uf, json(`dados/uf/${uf}.json`));
    try {
      const fichas = await fichasPorUF.get(uf);
      return fichas[museu.id] || null;
    } catch (erro) {
      fichasPorUF.delete(uf);
      throw erro;
    }
  }

  let porIdMapa = null;
  function porId(id) {
    if (!indice) return null;
    if (!porIdMapa) porIdMapa = new Map(indice.map(museu => [museu.id, museu]));
    return porIdMapa.get(id) || null;
  }

  /* Miniatura de um arquivo do Wikimedia Commons na largura pedida. */
  function fotoURL(arquivo, largura) {
    if (!arquivo) return '';
    return `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(arquivo.replace(/ /g, '_'))}?width=${largura}`;
  }

  /* Museus do índice a até `raioKm` de um ponto, do mais perto ao mais longe. */
  function proximos(lat, lng, raioKm, excluirId) {
    if (!indice || !Number.isFinite(lat)) return [];
    const margem = raioKm / 100; // ~1° = 111 km; filtro grosso antes do cálculo exato
    return indice
      .filter(m => m.id !== excluirId && Number.isFinite(m.lat) && Math.abs(m.lat - lat) < margem && Math.abs(m.lng - lng) < margem * 1.2)
      .map(m => ({ museu: m, km: distanciaKm(lat, lng, m.lat, m.lng) }))
      .filter(p => p.km <= raioKm)
      .sort((a, b) => a.km - b.km);
  }

  function semAcento(valor) {
    return String(valor || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  }

  function distanciaKm(lat1, lng1, lat2, lng2) {
    const rad = valor => valor * Math.PI / 180;
    const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
    return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  /* ------------------------------------------------------------ horários
   * O índice traz a semana compacta: "540-1020|540-1020,780-1080|…",
   * 7 posições de domingo a sábado, intervalos em minutos desde a meia-noite.
   * Feriados não são considerados. */

  const FUSOS = {
    AC: 'America/Rio_Branco', AM: 'America/Manaus', RR: 'America/Boa_Vista', RO: 'America/Porto_Velho',
    MT: 'America/Cuiaba', MS: 'America/Campo_Grande'
  };
  const DIAS_EN = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const relogios = new Map();

  function semanaDe(museu) {
    if (museu._semana === undefined) {
      museu._semana = museu.semana
        ? museu.semana.split('|').map(dia => dia ? dia.split(',').map(par => par.split('-').map(Number)) : [])
        : null;
    }
    return museu._semana;
  }

  /* Dia da semana e minuto atuais no fuso da UF; recalculado no máximo uma vez por minuto. */
  function agora(uf) {
    const fuso = FUSOS[uf] || 'America/Sao_Paulo';
    const minutoAtual = Math.floor(Date.now() / 60000);
    const guardado = relogios.get(fuso);
    if (guardado && guardado.minuto === minutoAtual) return guardado.valor;
    const partes = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
      timeZone: fuso, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(new Date()).map(p => [p.type, p.value]));
    const valor = { dia: DIAS_EN[partes.weekday], min: Number(partes.hour) * 60 + Number(partes.minute) };
    relogios.set(fuso, { minuto: minutoAtual, valor });
    return valor;
  }

  /* { aberto: true, ate } ou { aberto: false, abre: { dia, min, hoje } }; null sem horário. */
  function situacao(museu, semana = semanaDe(museu)) {
    if (!semana) return null;
    const { dia, min } = agora(museu.uf);
    for (const [inicio, fim] of semana[dia]) {
      if (inicio <= min && min < fim) return { aberto: true, ate: fim };
    }
    for (let passo = 0; passo < 7; passo++) {
      const d = (dia + passo) % 7;
      const proximo = semana[d].find(([inicio]) => passo > 0 || inicio > min);
      if (proximo) return { aberto: false, abre: { dia: d, min: proximo[0], hoje: passo === 0, amanha: passo === 1 } };
    }
    return { aberto: false, abre: null };
  }

  function hora(minutos) {
    const h = Math.floor(minutos / 60) % 24;
    const m = minutos % 60;
    return m ? `${h}h${String(m).padStart(2, '0')}` : `${h}h`;
  }

  window.MouseionDados = { carregar, ficha, porId, fotoURL, proximos, semAcento, distanciaKm, semanaDe, situacao, agora, hora, sobre: () => sobre };
})();
