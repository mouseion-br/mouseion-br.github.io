/* Dados pessoais: livro de visitas e lista "quero visitar", guardados no localStorage.
 *
 * Formato (versão 3):
 *   visitas: [{ n, museu, nome, municipio, uf, data, nota, obs }]   n = número de ordem no livro
 *   lista:   [{ museu, nome, municipio, uf }]
 * O nome, município e UF ficam copiados em cada registro para que o livro
 * continue legível mesmo que o museu mude ou saia do cadastro.
 */
(function () {
  const KEY = 'mouseion-v3';
  const LEGACY = ['mouseion-state-v2', 'mouseion-state-v1'];

  function vazio() {
    return { versao: 3, visitas: [], lista: [] };
  }

  function texto(valor, limite = 200) {
    return typeof valor === 'string' ? valor.slice(0, limite) : '';
  }

  function normalizar(entrada) {
    const base = vazio();
    if (!entrada || typeof entrada !== 'object') return base;
    if (entrada.versao !== 3) return migrar(entrada);

    const visitas = Array.isArray(entrada.visitas) ? entrada.visitas : [];
    base.visitas = visitas
      .filter(v => v && typeof v.museu === 'string')
      .map(v => ({
        n: Number.isInteger(v.n) && v.n > 0 ? v.n : 0,
        museu: texto(v.museu, 80),
        nome: texto(v.nome),
        municipio: texto(v.municipio),
        uf: texto(v.uf, 2),
        data: /^\d{4}-\d{2}-\d{2}$/.test(v.data) ? v.data : '',
        nota: Number.isInteger(v.nota) && v.nota >= 1 && v.nota <= 5 ? v.nota : 0,
        obs: texto(v.obs, 4000)
      }));
    numerar(base.visitas);

    const lista = Array.isArray(entrada.lista) ? entrada.lista : [];
    const vistos = new Set();
    base.lista = lista
      .filter(item => item && typeof item.museu === 'string' && !vistos.has(item.museu) && vistos.add(item.museu))
      .map(item => ({ museu: texto(item.museu, 80), nome: texto(item.nome), municipio: texto(item.municipio), uf: texto(item.uf, 2) }));
    return base;
  }

  /* Garante números de ordem únicos; registros sem número entram no fim, por data. */
  function numerar(visitas) {
    const usados = new Set();
    let maior = 0;
    for (const v of visitas) {
      if (v.n && !usados.has(v.n)) { usados.add(v.n); maior = Math.max(maior, v.n); } else v.n = 0;
    }
    visitas
      .filter(v => !v.n)
      .sort((a, b) => a.data.localeCompare(b.data))
      .forEach(v => { v.n = ++maior; });
  }

  /* Converte o formato antigo (versões 1 e 2: visits/wishes/knownMuseums). */
  function migrar(antigo) {
    const conhecidos = antigo.knownMuseums && typeof antigo.knownMuseums === 'object' ? antigo.knownMuseums : {};
    const ficha = id => {
      const m = conhecidos[id] || {};
      return { museu: id, nome: texto(m.full || m.name || id), municipio: texto(m.city), uf: texto(m.state, 2) };
    };
    const visitas = Object.entries(antigo.visits && typeof antigo.visits === 'object' ? antigo.visits : {})
      .map(([id, v]) => ({ ...ficha(id), data: v?.date || '', nota: v?.rating || 0, obs: v?.note || '' }));
    const lista = (Array.isArray(antigo.wishes) ? antigo.wishes : []).filter(id => typeof id === 'string').map(ficha);
    return normalizar({ versao: 3, visitas, lista });
  }

  function load() {
    try {
      const atual = localStorage.getItem(KEY);
      if (atual) return normalizar(JSON.parse(atual));
      for (const chave of LEGACY) {
        const antigo = localStorage.getItem(chave);
        if (antigo) {
          const migrado = normalizar(JSON.parse(antigo));
          save(migrado);
          return migrado;
        }
      }
    } catch (erro) {
      console.warn('Não foi possível ler os dados locais.', erro);
    }
    return vazio();
  }

  function save(estado) {
    try {
      localStorage.setItem(KEY, JSON.stringify(normalizar(estado)));
    } catch (erro) {
      console.warn('Não foi possível salvar os dados locais.', erro);
    }
  }

  function exportFile(estado) {
    const conteudo = JSON.stringify({ aplicacao: 'Mouseion', exportado_em: new Date().toISOString(), dados: normalizar(estado) }, null, 2);
    const url = URL.createObjectURL(new Blob([conteudo], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `mouseion-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function importFile(arquivo) {
    const lido = JSON.parse(await arquivo.text());
    const estado = normalizar(lido?.dados || lido?.data || lido);
    save(estado);
    return estado;
  }

  /* Junta dois estados sem perder nada: o remoto manda; do local entram os registros que ele não tem. */
  function mesclar(local, remoto) {
    const a = normalizar(remoto);
    const b = normalizar(local);
    const chave = v => `${v.museu}|${v.data}`;
    const tem = new Set(a.visitas.map(chave));
    for (const v of b.visitas) if (!tem.has(chave(v))) a.visitas.push({ ...v, n: a.visitas.some(x => x.n === v.n) ? 0 : v.n });
    const noRemoto = new Set(a.lista.map(i => i.museu));
    for (const i of b.lista) if (!noRemoto.has(i.museu)) a.lista.push(i);
    return normalizar(a);
  }

  function proximoNumero(estado) {
    return estado.visitas.reduce((maior, v) => Math.max(maior, v.n), 0) + 1;
  }

  window.MouseionStorage = { load, save, exportFile, importFile, proximoNumero, mesclar, normalizar };
})();
