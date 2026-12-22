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
      if (mudou || evento === 'PASSWORD_RECOVERY') setTimeout(() => aoMudar(novo, evento), 0);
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

  const sair = () => db.auth.signOut({ scope: 'local' }); // só este aparelho

  async function buscar() {
    const [v, l] = await Promise.all([
      db.from('visitas').select('id,n,museu,nome,municipio,uf,data,nota,obs').order('n'),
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

  /* Envia só a diferença entre o que está no servidor (antes) e o que deve ficar (depois).
   * Só apaga o que estava em "antes", para não atingir o que outro aparelho gravou nesse meio tempo. */
  async function enviarTabela(tabela, coluna, antes, depois) {
    const id = usuario.id;
    const anteriores = new Map(antes.map(i => [i[coluna], JSON.stringify(i)]));
    const ficam = new Set(depois.map(i => i[coluna]));
    const gravar = depois
      .filter(i => anteriores.get(i[coluna]) !== JSON.stringify(i))
      .map(i => ({ ...i, ...('data' in i && { data: i.data || null }), user_id: id }));
    const apagar = [...anteriores.keys()].filter(k => !ficam.has(k));

    if (gravar.length) {
      const { error } = await db.from(tabela).upsert(gravar, { onConflict: `user_id,${coluna}` });
      if (error) throw error;
    }
    if (apagar.length) {
      const { error } = await db.from(tabela).delete().eq('user_id', id).in(coluna, apagar);
      if (error) throw error;
    }
  }

  async function enviar(antes, depois) {
    if (!usuario) return;
    await enviarTabela('visitas', 'id', antes.visitas, depois.visitas);
    await enviarTabela('lista', 'museu', antes.lista, depois.lista);
  }

  window.MouseionSync = { disponivel: true, iniciar, entrar, criarConta, recuperar, novaSenha, sair, buscar, enviar, usuario: () => usuario };
})();
