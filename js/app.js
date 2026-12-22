(function () {
  const D = window.MouseionDados;
  const S = window.MouseionStorage;
  const $ = seletor => document.querySelector(seletor);

  const REGIOES = [
    ['Norte', ['AC', 'AM', 'AP', 'PA', 'RO', 'RR', 'TO']],
    ['Nordeste', ['AL', 'BA', 'CE', 'MA', 'PB', 'PE', 'PI', 'RN', 'SE']],
    ['Centro-Oeste', ['DF', 'GO', 'MS', 'MT']],
    ['Sudeste', ['ES', 'MG', 'RJ', 'SP']],
    ['Sul', ['PR', 'RS', 'SC']]
  ];
  const UFS = REGIOES.flatMap(([, ufs]) => ufs);
  const POR_PAGINA = 60;

  let museus = [];
  const DONO = 'mouseion-dono'; // id da conta cujos dados estão na tela
  let dono = localStorage.getItem(DONO);
  let estado = S.load(dono);
  let usuario = null;
  let vista = 'lista';
  let limite = POR_PAGINA;
  const filtro = { termo: '', area: '', uf: '', todos: false, gratuita: false, foto: false, agora: false, ordem: 'local' };
  const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
  const DIAS_CURTOS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

  /* ------------------------------------------------------------ utilidades */

  function esc(valor) {
    return String(valor ?? '').replace(/[&<>'"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[c]);
  }

  function urlSegura(valor) {
    try {
      const url = new URL(valor);
      return ['http:', 'https:'].includes(url.protocol) ? url.href : '';
    } catch (_) {
      return '';
    }
  }

  const numero = valor => Number(valor).toLocaleString('pt-BR');
  const ordem = n => String(n).padStart(4, '0');
  const local = m => [m.municipio, m.uf].filter(Boolean).join(', ');
  const km = valor => `${valor < 10 ? valor.toFixed(1).replace('.', ',') : Math.round(valor)} km`;

  /* Aceita data parcial: ano, mês e ano, ou completa. */
  function dataCurta(iso) {
    return iso ? iso.split('-').reverse().join('/') : '—';
  }

  function aviso(mensagem) {
    const elemento = $('#aviso');
    elemento.textContent = mensagem;
    elemento.classList.add('visivel');
    clearTimeout(aviso.timer);
    aviso.timer = setTimeout(() => elemento.classList.remove('visivel'), 2600);
  }

  function salvar() {
    estado = S.normalizar(estado); // dá id aos registros novos
    S.save(estado, dono);
    renderPessoal();
    agendarEnvio();
  }

  /* ------------------------------------------------------------ conta */

  const Sync = window.MouseionSync;
  let conta = null;
  let envio;
  let fila = Promise.resolve();

  function agendarEnvio() {
    if (!conta) return;
    clearTimeout(envio);
    envio = setTimeout(sincronizar, 800);
  }

  function mostrar(novo) {
    const mudou = JSON.stringify(novo) !== JSON.stringify(estado);
    estado = novo;
    if (!mudou) return;
    renderPessoal();
    if (museus.length) renderCatalogo(false);
  }

  /* Uma sincronização por vez. Se falhar, nada se perde: a diferença para a base vai na próxima. */
  function sincronizar() {
    clearTimeout(envio);
    fila = fila.then(async () => {
      if (!conta || conta.id !== dono) return true;
      const id = dono;
      const remoto = S.normalizar(await Sync.buscar());
      if (dono !== id) return true;
      const antes = S.normalizar(estado);
      const junto = S.mesclar(S.lerBase(id), antes, remoto);
      await Sync.enviar(remoto, junto);
      if (dono !== id) return true;
      const atual = S.mesclar(antes, estado, junto); // inclui o que foi editado durante o envio
      S.save(atual, id);
      S.salvarBase(id, junto);
      mostrar(atual);
      return true;
    }).catch(erro => {
      console.warn(erro);
      aviso('Falha ao sincronizar. Os dados continuam salvos neste aparelho.');
      return false;
    });
    return fila;
  }

  /* Passa a mostrar os dados da conta. O que foi registrado sem conta vai junto para ela. */
  function abrirConta(id) {
    const semConta = S.load();
    // Marcas da versão anterior: indicam de quem é a cópia que está na chave sem conta.
    const marcas = Object.keys(localStorage).filter(k => k.startsWith('mouseion-sync-'));
    const deOutraConta = marcas.length && !marcas.includes(`mouseion-sync-${id}`);
    let daConta = S.load(id);
    if (!deOutraConta && (semConta.visitas.length || semConta.lista.length)) {
      daConta = S.mesclar(S.vazio(), semConta, daConta);
      S.save(daConta, id);
      S.save(S.vazio());
    }
    marcas.forEach(k => localStorage.removeItem(k));
    dono = id;
    localStorage.setItem(DONO, id);
    mostrar(daConta);
  }

  /* Volta aos dados sem conta. A cópia da conta só é apagada se tudo já estiver no servidor. */
  function fecharConta() {
    if (!dono) return;
    clearTimeout(envio);
    const base = S.lerBase(dono);
    if (base && JSON.stringify(S.mesclar(base, estado, base)) === JSON.stringify(base)) S.esquecer(dono);
    dono = null;
    localStorage.removeItem(DONO);
    mostrar(S.load());
  }

  let modo = 'entrar'; // entrar | criar | nova (definir senha após o link de recuperação)

  function renderConta() {
    const textos = {
      entrar: 'Com uma conta, o livro de visitas e a lista ficam salvos e aparecem em qualquer aparelho.',
      criar: 'A senha precisa ter pelo menos 8 caracteres.',
      nova: 'Escolha a nova senha, com pelo menos 8 caracteres.'
    };
    const logado = !!conta && modo !== 'nova';
    $('#conta-botao').textContent = conta ? 'Conta' : 'Entrar';
    $('#conta-titulo').textContent = logado ? 'Sua conta' : modo === 'criar' ? 'Criar conta' : modo === 'nova' ? 'Nova senha' : 'Entrar';
    $('#conta-texto').textContent = logado ? `Conta: ${conta.email}. O livro e a lista são salvos aqui automaticamente.` : textos[modo];
    const semEmail = logado || modo === 'nova';
    $('#conta-campo-email').hidden = semEmail;
    $('#conta-email').required = !semEmail;
    $('#conta-campo-senha').hidden = logado;
    $('#conta-senha').required = !logado;
    $('#conta-senha').autocomplete = modo === 'entrar' ? 'current-password' : 'new-password';
    $('#conta-enviar').hidden = logado;
    $('#conta-enviar').textContent = modo === 'criar' ? 'Criar conta' : modo === 'nova' ? 'Salvar senha' : 'Entrar';
    $('#conta-alternar').hidden = semEmail;
    $('#conta-alternar').textContent = modo === 'criar' ? 'Já tenho conta' : 'Criar conta';
    $('#conta-esqueci').hidden = logado || modo !== 'entrar';
    $('#conta-sair').hidden = !logado;
  }

  function mensagemErro(erro) {
    const m = String(erro?.message || '').toLowerCase();
    if (erro?.status === 429 || m.includes('rate limit')) return 'Muitas tentativas. Espere um pouco e tente de novo.';
    if (m.includes('invalid login')) return 'E-mail ou senha incorretos.';
    if (m.includes('not confirmed')) return 'Confirme o e-mail pelo link que enviamos antes de entrar.';
    if (m.includes('password')) return 'Senha recusada. Use pelo menos 8 caracteres.';
    return 'Não deu certo. Tente de novo.';
  }

  async function iniciarConta() {
    if (!Sync?.disponivel) return;
    $('#conta-botao').hidden = false;
    conta = await Sync.iniciar(async (usuarioNovo, evento) => {
      conta = usuarioNovo;
      if (evento === 'PASSWORD_RECOVERY') {
        modo = 'nova';
        renderConta();
        $('#dialogo-conta').showModal();
        return;
      }
      renderConta();
      if (conta) { abrirConta(conta.id); aviso('Entrou na conta.'); await sincronizar(); }
      else { fecharConta(); aviso('Saiu da conta.'); }
    });
    renderConta();
    if (conta) { abrirConta(conta.id); sincronizar(); }
    else fecharConta();

    window.addEventListener('online', sincronizar);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sincronizar(); });

    $('#conta-botao').addEventListener('click', () => { if (modo === 'nova') modo = 'entrar'; renderConta(); $('#dialogo-conta').showModal(); });
    $('#conta-sair').addEventListener('click', async () => {
      const enviado = await sincronizar();
      if (!enviado && !confirm('Há alterações que ainda não foram enviadas. Elas ficam guardadas neste aparelho até você entrar de novo. Sair mesmo assim?')) return;
      await Sync.sair();
      $('#dialogo-conta').close();
    });
    $('#conta-alternar').addEventListener('click', () => { modo = modo === 'criar' ? 'entrar' : 'criar'; renderConta(); });
    $('#conta-esqueci').addEventListener('click', async () => {
      const email = $('#conta-email').value.trim();
      if (!email) { $('#conta-email').focus(); return aviso('Digite o e-mail para receber o link.'); }
      try {
        await Sync.recuperar(email);
        aviso('Se esse e-mail tiver conta, o link para trocar a senha foi enviado.');
      } catch (erro) {
        console.warn(erro);
        aviso(mensagemErro(erro));
      }
    });
    $('#form-conta').addEventListener('submit', async evento => {
      evento.preventDefault();
      const botao = $('#conta-enviar');
      const email = $('#conta-email').value.trim();
      const senha = $('#conta-senha').value;
      botao.disabled = true;
      try {
        if (modo === 'nova') {
          await Sync.novaSenha(senha);
          modo = 'entrar';
          renderConta();
          $('#dialogo-conta').close();
          aviso('Senha atualizada.');
        } else if (modo === 'criar') {
          const entrou = await Sync.criarConta(email, senha);
          $('#dialogo-conta').close();
          aviso(entrou ? 'Conta criada.' : 'Conta criada. Falta confirmar o e-mail pelo link que enviamos.');
        } else {
          await Sync.entrar(email, senha);
          $('#dialogo-conta').close();
        }
        $('#conta-senha').value = '';
      } catch (erro) {
        console.warn(erro);
        aviso(mensagemErro(erro));
      }
      botao.disabled = false;
    });
  }

  function visitasDe(id) {
    return estado.visitas.filter(v => v.museu === id).sort((a, b) => a.n - b.n);
  }

  function naLista(id) {
    return estado.lista.some(item => item.museu === id);
  }

  function marcas() {
    return { visitados: new Set(estado.visitas.map(v => v.museu)), lista: new Set(estado.lista.map(item => item.museu)) };
  }

  /* ------------------------------------------------------------ filtro */

  function semUF() {
    const termo = D.semAcento(filtro.termo.trim());
    return museus.filter(m =>
      (filtro.todos || (m.status === 'Aberto' && m.tipo !== 'Virtual')) &&
      (!filtro.gratuita || m.entrada === 'G' || m.entrada === 'C') &&
      (!filtro.foto || m.foto) &&
      (!filtro.agora || D.situacao(m)?.aberto) &&
      (!filtro.area || m.area === filtro.area) &&
      (!termo || m.busca.includes(termo)));
  }

  function filtrados() {
    const lista = semUF().filter(m => !filtro.uf || m.uf === filtro.uf);
    if (filtro.ordem === 'nome') lista.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    if (filtro.ordem === 'distancia' && usuario) lista.sort((a, b) => (a.distancia ?? Infinity) - (b.distancia ?? Infinity));
    return lista;
  }

  /* ------------------------------------------------------------ catálogo */

  function renderGavetas(base) {
    const contagem = {};
    for (const m of base) contagem[m.uf] = (contagem[m.uf] || 0) + 1;
    $('#gavetas').innerHTML = REGIOES.map(([regiao, ufs]) => `
      <div class="regiao">
        <span class="regiao-nome">${regiao}</span>
        <div class="regiao-gavetas">${ufs.map(uf => `
          <button type="button" class="gaveta" data-uf="${uf}" aria-pressed="${filtro.uf === uf}" ${contagem[uf] ? '' : 'disabled'}>
            <span class="gaveta-uf">${uf}</span><span class="gaveta-n">${numero(contagem[uf] || 0)}</span>
          </button>`).join('')}
        </div>
      </div>`).join('');
  }

  function etiqueta(m, mk) {
    const visitas = mk.visitados.has(m.id) ? visitasDe(m.id) : [];
    // "Clássico/Tradicional" é o tipo de três em cada quatro museus; só os demais são mostrados.
    const detalhes = [m.tipo !== 'Clássico/Tradicional' && m.tipo, m.area].filter(Boolean).join(' · ');
    const notas = [];
    if (visitas.length) notas.push(`<span class="selo selo-visita">Visitado · nº ${visitas.map(v => ordem(v.n)).join(', ')}</span>`);
    else if (mk.lista.has(m.id)) notas.push('<span class="selo selo-lista">Quero visitar</span>');
    if (m.status && m.status !== 'Aberto') notas.push(`<span class="selo selo-status">${esc(m.status)}</span>`);
    else {
      const agora = D.situacao(m);
      if (agora?.aberto) notas.push(`<span class="selo selo-aberto">Aberto agora · até ${D.hora(agora.ate)}</span>`);
    }
    const miniatura = m.foto
      ? `<img class="etq-foto" src="${esc(D.fotoURL(m.foto, 160))}" alt="" loading="lazy" decoding="async" onerror="this.remove()">`
      : '';
    return `<li class="etiqueta${m.foto ? ' com-foto' : ''}">
      <button type="button" class="etiqueta-corpo" data-abrir="${esc(m.id)}">
        ${miniatura}
        <span class="etq-nome">${esc(m.nome)}</span>
        <span class="etq-local">${esc(local(m) || 'Município não informado')}${Number.isFinite(m.distancia) && filtro.ordem === 'distancia' ? ` <span class="etq-dist">${km(m.distancia)}</span>` : ''}</span>
        ${detalhes ? `<span class="etq-detalhe">${esc(detalhes)}</span>` : ''}
      </button>
      ${notas.length ? `<div class="etq-selos">${notas.join('')}</div>` : ''}
    </li>`;
  }

  function renderCatalogo(enquadrar = true) {
    const base = semUF();
    renderGavetas(base);
    const lista = filtrados();
    const mk = marcas();
    const visiveis = lista.slice(0, limite);

    const um = lista.length === 1;
    const resumo = `${numero(lista.length)} ${um ? 'museu' : 'museus'}${filtro.todos ? '' : um ? ' aberto' : ' abertos'}`
      + (filtro.uf ? ` em ${filtro.uf}` : '')
      + (filtro.area ? ` · ${filtro.area}` : '')
      + (filtro.gratuita ? ' · entrada gratuita' : '')
      + (filtro.foto ? ' · com foto' : '')
      + (filtro.agora ? ' · abertos agora pelo horário informado' : '');
    $('#resumo').innerHTML = `${esc(resumo)}${filtro.uf ? ' <button type="button" class="limpar" data-limpar-uf>todas as UFs</button>' : ''}`;

    $('#etiquetas').innerHTML = visiveis.length
      ? visiveis.map(m => etiqueta(m, mk)).join('')
      : '<li class="vazio">Nenhum museu com esses critérios.</li>';

    const restantes = lista.length - visiveis.length;
    const mais = $('#mais');
    mais.hidden = vista !== 'lista' || restantes <= 0;
    mais.textContent = `Mostrar mais ${Math.min(POR_PAGINA, restantes)} (restam ${numero(restantes)})`;

    if (vista === 'mapa') MouseionMap.update(lista, usuario, mk, enquadrar);
  }

  function mudarFiltro(alteracoes) {
    Object.assign(filtro, alteracoes);
    limite = POR_PAGINA;
    renderCatalogo();
  }

  function mudarVista(nova) {
    vista = nova;
    document.querySelectorAll('[data-vista]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.vista === nova)));
    $('#painel-mapa').hidden = nova !== 'mapa';
    $('#etiquetas').hidden = nova === 'mapa';
    if (nova === 'mapa' && !MouseionMap.init('mapa', abrirFicha)) {
      aviso('O mapa não pôde ser carregado.');
      return mudarVista('lista');
    }
    renderCatalogo();
    if (nova === 'mapa') MouseionMap.refresh();
  }

  function pertoDeMim() {
    if (!navigator.geolocation) return aviso('Este navegador não informa a localização.');
    const botao = $('#perto');
    botao.disabled = true;
    botao.textContent = 'Localizando…';
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      usuario = { lat: coords.latitude, lng: coords.longitude };
      for (const m of museus) {
        m.distancia = Number.isFinite(m.lat) ? D.distanciaKm(usuario.lat, usuario.lng, m.lat, m.lng) : undefined;
      }
      $('#ordem').value = 'distancia';
      botao.disabled = false;
      botao.textContent = 'Perto de mim';
      mudarFiltro({ ordem: 'distancia', uf: '' });
    }, () => {
      botao.disabled = false;
      botao.textContent = 'Perto de mim';
      aviso('Não foi possível obter a localização.');
    }, { enableHighAccuracy: false, timeout: 12000, maximumAge: 300000 });
  }

  /* ------------------------------------------------------------ ficha */

  function linhaCampo(rotulo, valor) {
    if (!valor || (Array.isArray(valor) && !valor.length)) return '';
    const conteudo = Array.isArray(valor) ? valor.map(esc).join('<br>') : esc(valor);
    return `<div class="campo-ficha"><dt>${rotulo}</dt><dd>${conteudo}</dd></div>`;
  }

  async function abrirFicha(id) {
    const m = D.porId(id);
    if (!m) return aviso('Este museu não está no cadastro atual.');
    const dialogo = $('#dialogo-ficha');
    $('#ficha').innerHTML = `<div class="ficha"><p class="rotulo">Carregando ficha…</p><h2 id="ficha-nome">${esc(m.nome)}</h2></div>`;
    if (!dialogo.open) dialogo.showModal();
    history.replaceState(null, '', `#museu/${id}`);

    let f = null;
    try {
      f = await D.ficha(m);
    } catch (erro) {
      console.warn(erro);
    }
    f = f || { nome: m.nome, municipio: m.municipio, uf: m.uf, tipo: m.tipo, status: m.status };

    const endereco = [f.endereco, f.bairro, f.cep && `CEP ${f.cep}`].filter(Boolean).join(' — ');
    const site = urlSegura(f.site);
    const visitas = visitasDe(id);
    const entrada = { 'Não': 'Gratuita', 'Sim': 'Paga', 'Contribuição voluntária': 'Contribuição voluntária' }[f.entrada] || f.entrada;
    const fundacao = f.fundacao && f.fundacao !== f.ano ? f.fundacao : '';
    const visitantes = f.visitantes ? `${numero(f.visitantes.n)}${f.visitantes.ano ? ` (${f.visitantes.ano})` : ''}` : '';
    const wikipedia = f.wikipedia ? `https://pt.wikipedia.org/wiki/${encodeURIComponent(f.wikipedia.titulo.replace(/ /g, '_'))}` : '';

    const links = [
      site && [site, site.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')],
      urlSegura(f.fonte) && [f.fonte, 'MuseusBR'],
      wikipedia && [wikipedia, 'Wikipédia'],
      f.wikidata && [`https://www.wikidata.org/wiki/${f.wikidata}`, `Wikidata ${f.wikidata}`],
      /^(node|way|relation)\/\d+$/.test(f.osm || '') && [`https://www.openstreetmap.org/${f.osm}`, 'OpenStreetMap']
    ].filter(Boolean);

    $('#ficha').innerHTML = `<article class="ficha">
      ${f.foto ? fotoFicha(f.foto, f.nome) : ''}
      <header class="ficha-topo">
        <p class="rotulo">Cadastro Nacional de Museus${f.codigo ? ` · nº ${esc(f.codigo)}` : ''}</p>
        <h2 id="ficha-nome">${esc(f.nome)}</h2>
        <p class="ficha-local">${esc(local(f))}</p>
      </header>
      ${f.wikipedia ? `<div class="ficha-texto"><p>${esc(f.wikipedia.resumo)}</p><p class="fonte-texto">Wikipédia, verbete “<a href="${esc(wikipedia)}" target="_blank" rel="noopener">${esc(f.wikipedia.titulo)}</a>” · CC BY-SA 4.0</p></div>` : ''}
      <dl class="ficha-campos">
        ${linhaCampo('Situação', f.status)}
        ${linhaCampo('Tipo', f.tipo)}
        ${linhaCampo('Temática', f.tematica)}
        ${linhaCampo('Acervo', f.tipologias)}
        ${linhaCampo('Abertura', f.ano)}
        ${linhaCampo('Fundação', fundacao)}
        ${linhaCampo('Arquitetura', f.arquiteto)}
        ${linhaCampo('Visitantes/ano', visitantes)}
        ${linhaCampo('Esfera', f.esfera)}
        ${linhaCampo('Mantenedora', f.mantenedora)}
        ${blocoHorario(m, f)}
        ${linhaCampo('Entrada', entrada)}
        ${linhaCampo('Acessibilidade', f.acessibilidade)}
        ${linhaCampo('Endereço', endereco)}
        ${linhaCampo('Telefone', f.telefone)}
        ${links.length ? `<div class="campo-ficha"><dt>Ver também</dt><dd class="ficha-links">${links.map(([url, texto]) => `<a href="${esc(urlSegura(url))}" target="_blank" rel="noopener">${esc(texto)}</a>`).join('')}</dd></div>` : ''}
      </dl>
      ${f.descricao ? (f.wikipedia
        ? `<details class="ficha-descricao"><summary>Descrição enviada pelo museu ao cadastro</summary><p>${esc(f.descricao)}</p></details>`
        : `<div class="ficha-descricao"><h3>Descrição enviada pelo museu ao cadastro</h3><p>${esc(f.descricao)}</p></div>`) : ''}
      ${visitas.length ? `<div class="ficha-visitas"><h3>No seu livro</h3><ul>${visitas.map(v => `<li><button type="button" data-editar="${v.n}">nº ${ordem(v.n)} · ${dataCurta(v.data)}${v.nota ? ` · nota ${v.nota}` : ''}</button></li>`).join('')}</ul></div>` : ''}
      ${vizinhanca(m)}
      <div class="acoes">
        <button class="botao" type="button" data-visitar="${esc(id)}">Registrar visita</button>
        <button class="botao botao-claro" type="button" data-alternar-lista="${esc(id)}">${naLista(id) ? 'Tirar da lista' : 'Quero visitar'}</button>
      </div>
    </article>`;
    dialogo.scrollTop = 0;
  }

  function textoSituacao(s) {
    if (s.aberto) return `Aberto agora, até ${D.hora(s.ate)}`;
    if (!s.abre) return 'Fechado';
    const quando = s.abre.hoje ? 'hoje' : s.abre.amanha ? 'amanhã' : DIAS[s.abre.dia];
    return `Fechado agora. Abre ${quando} às ${D.hora(s.abre.min)}`;
  }

  /* Horário: tabela da semana quando o texto foi interpretado; senão, o texto como veio. */
  function blocoHorario(m, f) {
    const texto = f.horario || f.horario_osm || '';
    const semana = f.semana || null;
    if (!semana) return linhaCampo('Horário', texto);
    const s = D.situacao(m, semana);
    const hoje = D.agora(m.uf).dia;
    const linhas = [1, 2, 3, 4, 5, 6, 0].map(d => `<tr${d === hoje ? ' class="hoje"' : ''}>
        <th scope="row">${DIAS_CURTOS[d]}</th>
        <td>${semana[d].length ? semana[d].map(([a, b]) => `${D.hora(a)}–${D.hora(b)}`).join(', ') : '—'}</td>
      </tr>`).join('');
    const fonte = f.semana_fonte === 'OpenStreetMap' ? 'Horário do OpenStreetMap' : 'Horário interpretado do texto do cadastro';
    return `<div class="campo-ficha"><dt>Horário</dt><dd>
      ${s ? `<p class="situacao${s.aberto ? ' aberto' : ''}">${esc(textoSituacao(s))}</p>` : ''}
      <table class="semana"><tbody>${linhas}</tbody></table>
      ${texto ? `<p class="horario-original">“${esc(texto)}”</p>` : ''}
      <p class="horario-fonte">${fonte}. Feriados não considerados.</p>
    </dd></div>`;
  }

  function fotoFicha(foto, nome) {
    const pagina = urlSegura(foto.pagina);
    const credito = [foto.autor && `Foto: ${foto.autor}`, foto.licenca].filter(Boolean).join(' · ');
    const proporcao = foto.largura && foto.altura ? Math.max(0.56, Math.min(1.2, foto.altura / foto.largura)) : 0.66;
    return `<figure class="ficha-foto">
      <a href="${esc(pagina)}" target="_blank" rel="noopener" style="--proporcao:${proporcao.toFixed(3)}">
        <img src="${esc(D.fotoURL(foto.arquivo, 960))}" alt="${esc(nome)}" decoding="async">
      </a>
      <figcaption>${esc(credito || 'Wikimedia Commons')} · <a href="${esc(pagina)}" target="_blank" rel="noopener">Wikimedia Commons</a></figcaption>
    </figure>`;
  }

  function vizinhanca(m) {
    const perto = D.proximos(m.lat, m.lng, 5, m.id).filter(p => p.museu.status === 'Aberto').slice(0, 6);
    if (!perto.length) return '';
    return `<div class="ficha-vizinhos"><h3>Nas redondezas (até 5 km)</h3><ul>${perto.map(({ museu, km: d }) => `
      <li><button type="button" data-abrir="${esc(museu.id)}"><span>${esc(museu.nome)}</span><span class="vizinho-dist">${km(d)}</span></button></li>`).join('')}
    </ul></div>`;
  }

  function alternarLista(id) {
    const i = estado.lista.findIndex(item => item.museu === id);
    if (i >= 0) {
      estado.lista.splice(i, 1);
      aviso('Retirado da lista.');
    } else {
      const m = D.porId(id);
      if (!m) return;
      estado.lista.push({ museu: id, nome: m.nome, municipio: m.municipio, uf: m.uf });
      aviso('Adicionado à lista.');
    }
    salvar();
    renderCatalogo(false);
  }

  /* ------------------------------------------------------------ visitas */

  let visitaEmEdicao = null; // { id, n } ao editar, { museu } ao criar

  function abrirVisita({ museu, n }) {
    const existente = n ? estado.visitas.find(v => v.n === n) : null;
    const m = existente || D.porId(museu);
    if (!m) return;
    visitaEmEdicao = existente ? { id: existente.id, n } : { museu };
    $('#visita-numero').textContent = `Registro nº ${ordem(existente ? existente.n : S.proximoNumero(estado))}`;
    $('#visita-titulo').textContent = m.nome;
    const [ano = '', mes = '', dia = ''] = (existente ? existente.data : new Date().toLocaleDateString('sv')).split('-');
    $('#visita-ano').value = ano;
    $('#visita-ano').max = new Date().getFullYear();
    $('#visita-mes').value = mes;
    $('#visita-dia').value = dia ? Number(dia) : '';
    conferirData();
    $('#visita-obs').value = existente?.obs || '';
    const nota = String(existente?.nota || 0);
    document.querySelectorAll('#notas input').forEach(input => { input.checked = input.value === nota; });
    $('#visita-excluir').hidden = !existente;
    $('#dialogo-ficha').close();
    $('#dialogo-visita').showModal();
  }

  /* Dia pede mês, e mês pede ano. A mensagem aparece no campo que falta ou está errado. */
  function conferirData() {
    const dia = Number($('#visita-dia').value), mes = $('#visita-mes').value, ano = $('#visita-ano').value;
    $('#visita-mes').setCustomValidity(dia && !mes ? 'Informe o mês ou apague o dia.' : '');
    $('#visita-ano').setCustomValidity(mes && !ano ? 'Informe o ano ou apague o mês.' : '');
    const passa = dia && mes && ano && dia > new Date(Number(ano), Number(mes), 0).getDate();
    $('#visita-dia').setCustomValidity(passa ? 'Esse mês não tem esse dia.' : '');
  }

  function dataDigitada() {
    const dia = $('#visita-dia').value, mes = $('#visita-mes').value, ano = $('#visita-ano').value;
    return [ano, mes, dia && dia.padStart(2, '0')].filter(Boolean).join('-');
  }

  function salvarVisita(evento) {
    evento.preventDefault();
    const dados = {
      data: dataDigitada(),
      nota: Number(document.querySelector('#notas input:checked')?.value || 0),
      obs: $('#visita-obs').value.trim()
    };
    if (visitaEmEdicao?.id) {
      const visita = estado.visitas.find(v => v.id === visitaEmEdicao.id);
      if (visita) Object.assign(visita, dados);
      aviso(visita ? 'Registro atualizado.' : 'Este registro foi excluído em outro aparelho.');
    } else {
      const m = D.porId(visitaEmEdicao.museu);
      const n = S.proximoNumero(estado);
      estado.visitas.push({ n, museu: m.id, nome: m.nome, municipio: m.municipio, uf: m.uf, ...dados });
      estado.lista = estado.lista.filter(item => item.museu !== m.id);
      aviso(`Registrado no livro com o nº ${ordem(n)}.`);
    }
    salvar();
    renderCatalogo(false);
    $('#dialogo-visita').close();
  }

  function excluirVisita() {
    if (!visitaEmEdicao?.id || !confirm(`Excluir o registro nº ${ordem(visitaEmEdicao.n)}? A numeração dos demais não muda.`)) return;
    estado.visitas = estado.visitas.filter(v => v.id !== visitaEmEdicao.id);
    salvar();
    renderCatalogo(false);
    $('#dialogo-visita').close();
    aviso('Registro excluído.');
  }

  /* ------------------------------------------------------------ livro e lista */

  function renderCarimbos() {
    const primeiras = {};
    for (const v of [...estado.visitas].sort((a, b) => a.data.localeCompare(b.data))) {
      if (v.uf && !primeiras[v.uf]) primeiras[v.uf] = v.data; // fica a primeira data conhecida, se houver
    }
    $('#carimbos').innerHTML = UFS.map((uf, i) => {
      const data = primeiras[uf];
      const visitado = uf in primeiras;
      const giro = ((i * 37) % 23) - 11;
      return `<div class="casa${visitado ? ' carimbada' : ''}" title="${uf}${data ? ` — primeira visita em ${dataCurta(data)}` : visitado ? ' — visitado' : ''}">
        <span class="casa-uf">${uf}</span>
        ${visitado ? `<span class="carimbo" style="--giro:${giro}deg"><b>${uf}</b>${data ? `<small>${dataCurta(data.slice(0, 7))}</small>` : ''}</span>` : ''}
      </div>`;
    }).join('');
  }

  function renderLivro() {
    const visitas = [...estado.visitas].sort((a, b) => a.n - b.n);
    const museusVisitados = new Set(visitas.map(v => v.museu)).size;
    const municipios = new Set(visitas.filter(v => v.municipio).map(v => `${v.municipio}/${v.uf}`)).size;
    const ufs = new Set(visitas.map(v => v.uf).filter(Boolean)).size;
    $('#livro-resumo').textContent = visitas.length ? '' : 'Nenhum registro ainda. Abra a ficha de um museu e use “Registrar visita”.';

    const painel = $('#stats-livro');
    if (visitas.length) {
      const notas = visitas.filter(v => v.nota > 0).map(v => v.nota);
      const media = notas.length ? notas.reduce((a, b) => a + b, 0) / notas.length : null;
      const anoFreq = {};
      visitas.map(v => v.data?.slice(0, 4)).filter(Boolean).forEach(a => anoFreq[a] = (anoFreq[a] || 0) + 1);
      const anoTop = Object.entries(anoFreq).sort((a, b) => b[1] - a[1])[0];
      const stats = [
        { valor: numero(visitas.length), label: visitas.length === 1 ? 'visita' : 'visitas' },
        { valor: numero(museusVisitados), label: museusVisitados === 1 ? 'museu' : 'museus' },
        { valor: numero(municipios), label: municipios === 1 ? 'município' : 'municípios' },
        { valor: `${ufs} de 27`, label: 'UFs' },
        ...(media !== null ? [{ valor: media.toFixed(1).replace('.', ','), label: 'nota média' }] : []),
        ...(anoTop ? [{ valor: anoTop[0], label: 'ano mais ativo' }] : []),
      ];
      painel.innerHTML = stats.map(st =>
        `<div class="stat"><span class="stat-valor">${st.valor}</span><span class="stat-label">${st.label}</span></div>`
      ).join('');
      painel.hidden = false;
    } else {
      painel.hidden = true;
    }
    renderCarimbos();

    $('#registros').innerHTML = visitas.length
      ? visitas.map(v => `<tr data-editar="${v.n}" tabindex="0">
          <td class="col-n">${ordem(v.n)}</td>
          <td class="col-data">${dataCurta(v.data)}</td>
          <td class="col-museu">${esc(v.nome)}</td>
          <td>${esc([v.municipio, v.uf].filter(Boolean).join(', '))}</td>
          <td class="col-nota">${v.nota ? `${v.nota}/5` : '—'}</td>
          <td class="col-obs">${esc(v.obs)}</td>
        </tr>`).join('')
      : Array.from({ length: 4 }, () => '<tr class="linha-vazia"><td>&nbsp;</td><td></td><td></td><td></td><td></td><td></td></tr>').join('');
  }

  function renderLista() {
    $('#quero-lista').innerHTML = estado.lista.length
      ? estado.lista.map(item => `<li>
          <button type="button" class="quero-nome" data-abrir="${esc(item.museu)}">${esc(item.nome)}</button>
          <span>${esc([item.municipio, item.uf].filter(Boolean).join(', '))}</span>
          <button type="button" class="botao-texto" data-alternar-lista="${esc(item.museu)}">Retirar</button>
        </li>`).join('')
      : '<li class="vazio">A lista está vazia. Use “Quero visitar” na ficha de um museu.</li>';
  }

  function renderPessoal() {
    $('#contador-livro').textContent = estado.visitas.length;
    $('#contador-lista').textContent = estado.lista.length;
    renderLivro();
    renderLista();
  }

  /* ------------------------------------------------------------ eventos */

  function delegar(evento) {
    const alvo = evento.target.closest('[data-abrir],[data-visitar],[data-alternar-lista],[data-editar],[data-uf],[data-limpar-uf]');
    if (!alvo) return;
    if (alvo.dataset.abrir) abrirFicha(alvo.dataset.abrir);
    else if (alvo.dataset.visitar) abrirVisita({ museu: alvo.dataset.visitar });
    else if (alvo.dataset.alternarLista) {
      alternarLista(alvo.dataset.alternarLista);
      if ($('#dialogo-ficha').open) abrirFicha(alvo.dataset.alternarLista);
    } else if (alvo.dataset.editar) abrirVisita({ n: Number(alvo.dataset.editar) });
    else if (alvo.dataset.uf) mudarFiltro({ uf: filtro.uf === alvo.dataset.uf ? '' : alvo.dataset.uf });
    else if ('limparUf' in alvo.dataset) mudarFiltro({ uf: '' });
  }

  document.addEventListener('click', delegar);
  $('#registros').addEventListener('keydown', evento => { if (evento.key === 'Enter') delegar(evento); });

  let espera;
  $('#termo').addEventListener('input', evento => {
    clearTimeout(espera);
    espera = setTimeout(() => mudarFiltro({ termo: evento.target.value }), 150);
  });
  $('#busca').addEventListener('submit', evento => evento.preventDefault());
  $('#area').addEventListener('change', evento => mudarFiltro({ area: evento.target.value }));
  $('#ordem').addEventListener('change', evento => {
    if (evento.target.value === 'distancia' && !usuario) return pertoDeMim();
    mudarFiltro({ ordem: evento.target.value });
  });
  $('#todos-status').addEventListener('change', evento => mudarFiltro({ todos: evento.target.checked }));
  $('#gratuita').addEventListener('change', evento => mudarFiltro({ gratuita: evento.target.checked }));
  $('#com-foto').addEventListener('change', evento => mudarFiltro({ foto: evento.target.checked }));
  $('#aberto-agora').addEventListener('change', evento => mudarFiltro({ agora: evento.target.checked }));
  $('#acaso').addEventListener('click', () => {
    const lista = filtrados();
    if (lista.length) abrirFicha(lista[Math.floor(Math.random() * lista.length)].id);
  });
  $('#perto').addEventListener('click', pertoDeMim);
  $('#mais').addEventListener('click', () => { limite += POR_PAGINA; renderCatalogo(false); });
  document.querySelectorAll('[data-vista]').forEach(b => b.addEventListener('click', () => mudarVista(b.dataset.vista)));
  document.querySelectorAll('[data-fechar]').forEach(b => b.addEventListener('click', () => b.closest('dialog').close()));
  document.querySelectorAll('dialog').forEach(d => d.addEventListener('click', evento => { if (evento.target === d) d.close(); }));
  $('#dialogo-ficha').addEventListener('close', () => {
    if (location.hash.startsWith('#museu/')) history.replaceState(null, '', location.pathname + location.search);
  });
  $('#form-visita').addEventListener('submit', salvarVisita);
  ['#visita-dia', '#visita-mes', '#visita-ano'].forEach(id => $(id).addEventListener('input', conferirData));
  $('#visita-excluir').addEventListener('click', excluirVisita);
  $('#exportar').addEventListener('click', () => S.exportFile(estado));
  $('#exportar-csv').addEventListener('click', () => {
    const visitas = [...estado.visitas].sort((a, b) => a.n - b.n);
    const cab = ['Nº', 'Data', 'Museu', 'Município', 'UF', 'Nota', 'Observações'];
    const linhas = visitas.map(v =>
      [v.n, v.data || '', v.nome, v.municipio, v.uf, v.nota || '', v.obs]
        .map(c => `"${String(c).replace(/"/g, '""')}"`)
        .join(',')
    );
    const csv = '\uFEFF' + [cab.join(','), ...linhas].join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `mouseion-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  $('#importar').addEventListener('change', async evento => {
    const arquivo = evento.target.files[0];
    if (!arquivo) return;
    try {
      estado = await S.importFile(arquivo);
      salvar();
      renderCatalogo(false);
      aviso('Dados importados.');
    } catch (erro) {
      console.warn(erro);
      aviso('Arquivo inválido.');
    }
    evento.target.value = '';
  });

  window.addEventListener('storage', evento => {
    if (!evento.key?.startsWith('mouseion')) return;
    dono = localStorage.getItem(DONO);
    mostrar(S.load(dono));
  });

  /* ------------------------------------------------------------ início */

  async function iniciar() {
    renderPessoal();
    iniciarConta();
    try {
      museus = await D.carregar();
    } catch (erro) {
      console.error(erro);
      $('#resumo').textContent = 'Não foi possível carregar o cadastro. Abra o site por um servidor local (veja o README).';
      return;
    }
    $('#total-museus').textContent = numero(museus.length);

    const areas = {};
    for (const m of museus) if (m.area) areas[m.area] = (areas[m.area] || 0) + 1;
    $('#area').insertAdjacentHTML('beforeend', Object.entries(areas)
      .sort((a, b) => b[1] - a[1])
      .map(([area, n]) => `<option value="${esc(area)}">${esc(area)} (${numero(n)})</option>`).join(''));

    const sobre = D.sobre();
    if (sobre) {
      const [a, m, d] = sobre.coletado_em.split('-');
      $('#sobre-coleta').textContent = `Última coleta: ${d}/${m}/${a}. ${numero(sobre.total)} registros, dos quais ${numero(sobre.com_coordenadas)} têm coordenadas e aparecem no mapa.`;
      const wd = sobre.wikidata;
      if (wd) $('#sobre-wikidata').textContent = `${numero(wd.correspondencias)} museus do cadastro foram associados a itens do Wikidata. ${numero(wd.com_foto)} têm foto e ${numero(wd.com_wikipedia)} têm verbete na Wikipédia em português.`;
      const osm = sobre.osm;
      if (osm) $('#sobre-horarios').textContent = `${numero(osm.horario_cadastro + osm.horario_osm)} museus têm horário semanal: ${numero(osm.horario_cadastro)} interpretados do texto do cadastro e ${numero(osm.horario_osm)} vindos do OpenStreetMap.`;
    }
    renderCatalogo();

    const link = location.hash.match(/^#museu\/(\w+)$/);
    if (link) {
      // rAF garante que o DOM do catálogo já foi pintado antes de abrir o diálogo.
      requestAnimationFrame(() => abrirFicha(link[1]));
    }
    // O catálogo muda a altura da página ao carregar; refaz o salto para a âncora.
    else if (/^#[a-z]+$/.test(location.hash)) requestAnimationFrame(() => document.querySelector(location.hash)?.scrollIntoView());
  }

  iniciar();
})();
