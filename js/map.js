(function () {
  let mapa = null;
  let camada = null;
  let marcadorUsuario = null;
  let aoAbrir = null;
  let renderer = null;

  const COR = { tinta: '#1d1c1a', carimbo: '#5b3f8c', lista: '#b2452c', apagado: '#8f8a80' };

  function escapeHTML(valor) {
    return String(valor ?? '').replace(/[&<>'"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[c]);
  }

  function init(id, abrir) {
    if (mapa) return true;
    if (!window.L) return false;
    const elemento = document.getElementById(id);
    if (!elemento) return false;
    aoAbrir = abrir;
    renderer = L.canvas({ padding: 0.3 });
    mapa = L.map(elemento, { scrollWheelZoom: false, preferCanvas: true, renderer }).setView([-14.5, -52], 4);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      className: 'mapa-base',
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">colaboradores do OpenStreetMap</a>'
    }).addTo(mapa);
    camada = L.layerGroup().addTo(mapa);
    mapa.on('popupopen', evento => {
      const botao = evento.popup.getElement()?.querySelector('[data-abrir]');
      botao?.addEventListener('click', () => aoAbrir?.(botao.dataset.abrir), { once: true });
    });
    return true;
  }

  function popup(museu) {
    const local = [museu.municipio, museu.uf].filter(Boolean).join(' / ');
    const distancia = Number.isFinite(museu.distancia) ? ` · ${museu.distancia.toFixed(1).replace('.', ',')} km` : '';
    const foto = museu.foto && window.MouseionDados
      ? `<img src="${escapeHTML(MouseionDados.fotoURL(museu.foto, 320))}" alt="" loading="lazy" onerror="this.remove()">`
      : '';
    return `<div class="popup">${foto}<b>${escapeHTML(museu.nome)}</b><span>${escapeHTML(local)}${distancia}</span><button type="button" data-abrir="${escapeHTML(museu.id)}">Abrir ficha</button></div>`;
  }

  /* marcas: { visitados: Set, lista: Set } */
  function update(museus, usuario, marcas, enquadrar = true) {
    if (!mapa) return;
    camada.clearLayers();
    const limites = [];
    for (const museu of museus) {
      if (!Number.isFinite(museu.lat) || !Number.isFinite(museu.lng)) continue;
      const visitado = marcas?.visitados.has(museu.id);
      const naLista = marcas?.lista.has(museu.id);
      const aberto = museu.status === 'Aberto' && museu.tipo !== 'Virtual';
      L.circleMarker([museu.lat, museu.lng], {
        renderer,
        radius: visitado || naLista ? 6 : 4,
        weight: visitado || naLista ? 2 : 1,
        color: '#f3f1ec',
        fillColor: visitado ? COR.carimbo : naLista ? COR.lista : aberto ? COR.tinta : COR.apagado,
        fillOpacity: 1
      }).bindPopup(popup(museu)).addTo(camada);
      limites.push([museu.lat, museu.lng]);
    }

    marcadorUsuario?.remove();
    marcadorUsuario = null;
    if (usuario) {
      marcadorUsuario = L.circleMarker([usuario.lat, usuario.lng], { radius: 7, weight: 3, color: COR.lista, fillColor: '#fff', fillOpacity: 1 })
        .bindTooltip('Você está aqui').addTo(mapa);
      limites.push([usuario.lat, usuario.lng]);
    }

    if (!enquadrar) return;
    if (limites.length === 1) mapa.setView(limites[0], 13);
    else if (limites.length > 1) mapa.fitBounds(limites, { padding: [28, 28], maxZoom: 14 });
  }

  function refresh() {
    if (mapa) setTimeout(() => mapa.invalidateSize(), 0);
  }

  window.MouseionMap = { init, update, refresh };
})();
