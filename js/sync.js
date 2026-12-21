/* Conta e sincronização com o Supabase. Sem conta, o site continua funcionando só com o localStorage. */
(function () {
  const cfg = window.MOUSEION_SUPABASE;
  const lib = window.supabase;
  if (!cfg || !lib) { window.MouseionSync = { disponivel: false }; return; }

  const db = lib.createClient(cfg.url, cfg.chave, { auth: { persistSession: true, detectSessionInUrl: true } });
  let usuario = null;

  async function iniciar(aoMudar) {
    const { data } = await db.auth.getSession();
    usuario = data.session?.user || null;
    db.auth.onAuthStateChange((evento, sessao) => {
      const novo = sessao?.user || null;
      if ((novo?.id || null) === (usuario?.id || null)) return;
      usuario = novo;
      aoMudar(usuario);
    });
    return usuario;
  }

  async function entrar(email) {
    const { error } = await db.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: location.origin + location.pathname }
    });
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

  window.MouseionSync = { disponivel: true, iniciar, entrar, sair, buscar, enviar, usuario: () => usuario };
})();
