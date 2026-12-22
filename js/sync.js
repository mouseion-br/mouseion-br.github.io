/* Conta e sincronização com o Supabase. Sem conta, o site continua funcionando só com o localStorage. */
(function () {
  const cfg = window.MOUSEION_SUPABASE;
  const lib = window.supabase;
  if (!cfg || !lib) { window.MouseionSync = { disponivel: false }; return; }

  const db = lib.createClient(cfg.url, cfg.chave, { auth: { persistSession: true, detectSessionInUrl: true } });
  let usuario = null;
  const emRecuperacao = /type=recovery/.test(location.hash); // lido antes de a biblioteca limpar o endereço

  async function iniciar(aoMudar) {
    let pronto = false;
    let recuperando = emRecuperacao;
    // O ouvinte vem antes de getSession: é nesse momento que a biblioteca lê o link do e-mail.
    db.auth.onAuthStateChange((evento, sessao) => {
      const novo = sessao?.user || null;
      if (evento === 'PASSWORD_RECOVERY') recuperando = true;
      if (!pronto) return;
      const mudou = (novo?.id || null) !== (usuario?.id || null);
      usuario = novo;
      if (mudou || evento === 'PASSWORD_RECOVERY') aoMudar(usuario, evento);
    });
    const { data } = await db.auth.getSession();
    usuario = data.session?.user || null;
    pronto = true;
    if (recuperando && usuario) setTimeout(() => aoMudar(usuario, 'PASSWORD_RECOVERY'), 0);
    return usuario;
  }

  const volta = () => location.origin + location.pathname;

  async function entrar(email, senha) {
    const { error } = await db.auth.signInWithPassword({ email, password: senha });
    if (error) throw error;
  }

  /* Devolve true se já entrou; false se o e-mail precisa ser confirmado antes. */
  async function criarConta(email, senha) {
    const { data, error } = await db.auth.signUp({ email, password: senha, options: { emailRedirectTo: volta() } });
    if (error) throw error;
    return !!data.session;
  }

  async function recuperar(email) {
    const { error } = await db.auth.resetPasswordForEmail(email, { redirectTo: volta() });
    if (error) throw error;
  }

  async function novaSenha(senha) {
    const { error } = await db.auth.updateUser({ password: senha });
    if (error) throw error;
  }

  const sair = () => db.auth.signOut();

  async function buscar() {
    const [v, l] = await Promise.all([
      db.from('visitas').select('n,museu,nome,municipio,uf,data,nota,obs').order('n'),
      db.from('lista').select('museu,nome,municipio,uf')
    ]);
    if (v.error) throw v.error;
    if (l.error) throw l.error;
    return {
      versao: 3,
      visitas: v.data.map(x => ({ ...x, data: x.data || '' })),
      lista: l.data
    };
  }

  /* Espelha o estado local no servidor: grava tudo e apaga o que não existe mais. */
  async function enviar(estado) {
    if (!usuario) return;
    const id = usuario.id;
    const visitas = estado.visitas.map(v => ({ ...v, data: v.data || null, user_id: id }));
    const lista = estado.lista.map(i => ({ ...i, user_id: id }));

    if (visitas.length) {
      const { error } = await db.from('visitas').upsert(visitas, { onConflict: 'user_id,n' });
      if (error) throw error;
    }
    let apagar = db.from('visitas').delete().eq('user_id', id);
    if (visitas.length) apagar = apagar.not('n', 'in', `(${visitas.map(v => v.n).join(',')})`);
    let r = await apagar;
    if (r.error) throw r.error;

    if (lista.length) {
      const { error } = await db.from('lista').upsert(lista, { onConflict: 'user_id,museu' });
      if (error) throw error;
    }
    let apagarLista = db.from('lista').delete().eq('user_id', id);
    if (lista.length) apagarLista = apagarLista.not('museu', 'in', `(${lista.map(i => `"${i.museu.replace(/"/g, '')}"`).join(',')})`);
    r = await apagarLista;
    if (r.error) throw r.error;
  }

  window.MouseionSync = { disponivel: true, iniciar, entrar, criarConta, recuperar, novaSenha, sair, buscar, enviar, usuario: () => usuario };
})();
