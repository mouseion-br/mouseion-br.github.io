/* Dados pessoais: livro de visitas e lista "quero visitar", guardados no localStorage.
 *
 * Formato (versão 3):
 *   visitas: [{ id, n, museu, nome, municipio, uf, data, nota, obs }]   n = número de ordem no livro
 *   data: '', 'AAAA', 'AAAA-MM' ou 'AAAA-MM-DD', conforme o que a pessoa lembra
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

  function novoId() {
    return crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function normalizar(entrada) {
    const base = vazio();
    if (!entrada || typeof entrada !== 'object') return base;
    if (entrada.versao !== 3) return migrar(entrada);

    const visitas = Array.isArray(entrada.visitas) ? entrada.visitas : [];
    base.visitas = visitas
      .filter(v => v && typeof v.museu === 'string')
      .map(v => ({
        id: typeof v.id === 'string' && /^[\w-]{1,64}$/.test(v.id) ? v.id : novoId(),
        n: Number.isInteger(v.n) && v.n > 0 ? v.n : 0,
        museu: texto(v.museu, 80),
        nome: texto(v.nome),
        municipio: texto(v.municipio),
        uf: texto(v.uf, 2),
        data: typeof v.data === 'string' && /^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/.test(v.data) ? v.data : '',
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

  /* Cada conta tem a sua cópia neste navegador; sem conta, os dados ficam na chave principal. */
  const chaveDe = dono => (dono ? `${KEY}:${dono}` : KEY);
  const chaveBase = dono => `mouseion-base:${dono}`;

  function ler(chave) {
    const texto = localStorage.getItem(chave);
    return texto ? normalizar(JSON.parse(texto)) : null;
  }

  function load(dono) {
    try {
      const atual = localStorage.getItem(chaveDe(dono));
      if (atual) {
        const estado = normalizar(JSON.parse(atual));
        // Registros de versões anteriores não tinham id: grava para o id não mudar a cada leitura.
        if (atual.split('"id":').length - 1 < estado.visitas.length) save(estado, dono);
        return estado;
      }
      for (const chave of dono ? [] : LEGACY) {
        const antigo = localStorage.getItem(chave);
        if (antigo) {
          const migrado = normalizar(JSON.parse(antigo));
          save(migrado);
          // Sem isso os dados antigos voltariam a aparecer depois de ir para uma conta.
          localStorage.removeItem(chave);
          return migrado;
        }
      }
    } catch (erro) {
      console.warn('Não foi possível ler os dados locais.', erro);
    }
    return vazio();
  }

  function save(estado, dono) {
    try {
      localStorage.setItem(chaveDe(dono), JSON.stringify(normalizar(estado)));
    } catch (erro) {
      console.warn('Não foi possível salvar os dados locais.', erro);
    }
  }

  /* A base é o retrato do servidor na última sincronização: o que difere dela ainda não foi enviado. */
  function lerBase(dono) {
    try { return ler(chaveBase(dono)); } catch (_) { return null; }
  }

  function salvarBase(dono, estado) {
    localStorage.setItem(chaveBase(dono), JSON.stringify(estado));
  }

  function esquecer(dono) {
    localStorage.removeItem(chaveDe(dono));
    localStorage.removeItem(chaveBase(dono));
  }

  /* Junção de três vias, registro a registro. O que mudou neste aparelho desde a base
   * (criado, editado ou apagado) vale; no resto, vale o outro lado. */
  function juntar(base, local, outro, chave, conteudo) {
    const mapa = itens => new Map(itens.map(i => [chave(i), i]));
    const b = mapa(base), l = mapa(local), o = mapa(outro);
    const saida = [];
    for (const k of new Set([...o.keys(), ...l.keys()])) {
      const mudouAqui = JSON.stringify(b.get(k)) !== JSON.stringify(l.get(k));
      const item = mudouAqui ? l.get(k) : o.get(k);
      if (item) saida.push({ ...item });
    }
    if (!conteudo) return saida;
    // Primeira sincronização: o mesmo registro pode existir dos dois lados com ids diferentes.
    const repetidos = new Map();
    for (const i of outro) repetidos.set(conteudo(i), (repetidos.get(conteudo(i)) || 0) + 1);
    return saida.filter(i => {
      const c = conteudo(i);
      if (o.has(chave(i)) || !repetidos.get(c)) return true;
      repetidos.set(c, repetidos.get(c) - 1);
      return false;
    });
  }

  function mesclar(base, local, outro) {
    const b = base ? normalizar(base) : vazio();
    const l = normalizar(local);
    const o = normalizar(outro);
    const conteudo = base ? null : v => JSON.stringify([v.museu, v.data, v.nota, v.obs]);
    return normalizar({
      versao: 3,
      visitas: juntar(b.visitas, l.visitas, o.visitas, v => v.id, conteudo),
      lista: juntar(b.lista, l.lista, o.lista, i => i.museu)
    });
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
    return normalizar(lido?.dados || lido?.data || lido);
  }

  function proximoNumero(estado) {
    return estado.visitas.reduce((maior, v) => Math.max(maior, v.n), 0) + 1;
  }

  window.MouseionStorage = { load, save, vazio, exportFile, importFile, proximoNumero, mesclar, normalizar, lerBase, salvarBase, esquecer };
})();
