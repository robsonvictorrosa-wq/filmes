/* Filmes do Robson — modo de edição direto no site.
 *
 * Salva no repositório robsonvictorrosa-wq/filmes (branch master) pela API do
 * GitHub, usando um token fine-grained que fica só no localStorage deste navegador.
 * Sem token, dá para salvar só neste navegador (também no localStorage).
 */
(function () {
  "use strict";

  if (!window.DIARIO) return;

  var OWNER = "robsonvictorrosa-wq";
  var REPO = "filmes";
  var BRANCH = "master";
  var API = "https://api.github.com/repos/" + OWNER + "/" + REPO;
  var RAW = "https://raw.githubusercontent.com/" + OWNER + "/" + REPO + "/" + BRANCH + "/";

  var K_TOKEN = "filmes.ghToken";
  var K_LOCAL = "filmes.local";
  var K_POSTERS = "filmes.postersCache";

  var CAMPOS = ["titulo", "ano", "ordem", "nota", "data", "genero", "opiniao", "sinopse", "poster"];

  // ---------- armazenamento ----------
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) {} }

  function getToken() { return lsGet(K_TOKEN) || ""; }
  function conectado() { return !!getToken(); }

  function lerLocal() {
    var s = lsGet(K_LOCAL);
    if (!s) return null;
    try { var a = JSON.parse(s); return Array.isArray(a) ? a : null; } catch (e) { return null; }
  }

  function lerCachePosters() {
    var s = lsGet(K_POSTERS);
    if (!s) return {};
    try { return JSON.parse(s) || {}; } catch (e) { return {}; }
  }
  function guardarPosterCache(caminho, dataUrl) {
    var c = lerCachePosters();
    c[caminho] = dataUrl;
    if (!lsSet(K_POSTERS, JSON.stringify(c))) {
      // Sem espaço: guarda só este.
      var so = {}; so[caminho] = dataUrl;
      lsSet(K_POSTERS, JSON.stringify(so));
    }
  }

  // ---------- utilidades ----------
  function clonar(lista) { return JSON.parse(JSON.stringify(lista)); }

  function hojeLocal() {
    var d = new Date();
    var m = String(d.getMonth() + 1).padStart(2, "0");
    var dia = String(d.getDate()).padStart(2, "0");
    return d.getFullYear() + "-" + m + "-" + dia;
  }

  function slug(texto) {
    return String(texto || "")
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/&/g, " e ")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "filme";
  }

  function b64ParaTexto(b64) {
    var limpo = String(b64).replace(/\s/g, "");
    var bin = atob(limpo);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder("utf-8").decode(bytes);
  }

  function bytesParaB64(bytes) {
    var partes = [];
    var passo = 0x2000;
    for (var i = 0; i < bytes.length; i += passo) {
      partes.push(String.fromCharCode.apply(null, bytes.subarray(i, i + passo)));
    }
    return btoa(partes.join(""));
  }

  function textoParaB64(texto) {
    return bytesParaB64(new TextEncoder().encode(texto));
  }

  // ---------- films.js ----------
  // Tira vírgulas antes de ] ou } (fora de textos), que o JSON não aceita.
  function semVirgulasSobrando(txt) {
    var out = "";
    var dentro = false;
    for (var i = 0; i < txt.length; i++) {
      var c = txt[i];
      if (dentro) {
        out += c;
        if (c === "\\") { out += txt[++i] || ""; }
        else if (c === '"') dentro = false;
        continue;
      }
      if (c === '"') { dentro = true; out += c; continue; }
      if (c === ",") {
        var j = i + 1;
        while (j < txt.length && /\s/.test(txt[j])) j++;
        if (txt[j] === "]" || txt[j] === "}") continue;
      }
      out += c;
    }
    return out;
  }

  function lerFilmesJs(texto) {
    var marca = texto.indexOf("const FILMES");
    if (marca < 0) throw new Error("Não encontrei a lista em films.js.");
    var abre = texto.indexOf("[", marca);
    var fecha = texto.lastIndexOf("]");
    if (abre < 0 || fecha < abre) throw new Error("films.js está num formato inesperado.");
    var lista = JSON.parse(semVirgulasSobrando(texto.slice(abre, fecha + 1)));
    var cabecalho = texto.slice(0, marca);
    var fim = texto.slice(fecha + 1); // normalmente ";\n"
    return { lista: lista, cabecalho: cabecalho, fim: fim };
  }

  function normalizar(f) {
    var o = {};
    o.titulo = String(f.titulo);
    o.ano = Number(f.ano);
    if (f.ordem != null && f.ordem !== "" && !isNaN(Number(f.ordem))) o.ordem = Number(f.ordem);
    o.nota = Number(f.nota);
    o.data = String(f.data);
    o.genero = String(f.genero || "Outros");
    o.opiniao = f.opiniao == null ? "" : String(f.opiniao);
    o.sinopse = f.sinopse == null ? "" : String(f.sinopse);
    o.poster = f.poster == null ? "" : String(f.poster);
    // Mantém campos extras, se um dia existirem.
    Object.keys(f).forEach(function (k) { if (!(k in o) && CAMPOS.indexOf(k) < 0) o[k] = f[k]; });
    return o;
  }

  function escreverFilmesJs(doc, lista) {
    var corpo = lista.map(function (f) {
      return JSON.stringify(normalizar(f), null, 2).replace(/^/gm, "  ");
    }).join(",\n");
    var fim = doc.fim && /^;/.test(doc.fim) ? doc.fim : ";\n";
    if (!/\n$/.test(fim)) fim += "\n";
    return doc.cabecalho + "const FILMES = [\n" + (corpo ? corpo + ",\n" : "") + "]" + fim;
  }

  // ---------- GitHub ----------
  function gh(caminho, opcoes) {
    opcoes = opcoes || {};
    var headers = {
      "Accept": "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28"
    };
    var tok = opcoes.token || getToken();
    if (tok) headers.Authorization = "Bearer " + tok;
    if (opcoes.body) headers["Content-Type"] = "application/json";
    return fetch(API + caminho, {
      method: opcoes.method || "GET",
      headers: headers,
      body: opcoes.body ? JSON.stringify(opcoes.body) : undefined,
      cache: "no-store"
    });
  }

  function erroGithub(status, dados) {
    var msg = dados && dados.message ? dados.message : "";
    if (status === 401) return "O token é inválido ou expirou. Gere um novo e conecte de novo.";
    if (status === 403) return "O token não tem permissão para isso. Confira se ele tem “Contents: Read and write” no repositório filmes.";
    if (status === 404) return "Não encontrei o repositório ou o arquivo. Confira se o token dá acesso ao repositório filmes.";
    if (status === 409 || status === 422) return "O arquivo mudou no GitHub enquanto salvava. Tente salvar de novo.";
    return "O GitHub respondeu com erro " + status + (msg ? ": " + msg : "") + ".";
  }

  function lerJsonSeguro(r) {
    return r.json().catch(function () { return null; });
  }

  function validarToken(token) {
    return gh("", { token: token }).then(function (r) {
      return lerJsonSeguro(r).then(function (d) {
        if (!r.ok) return { ok: false, msg: erroGithub(r.status, d) };
        if (!d || !d.permissions || d.permissions.push !== true) {
          return { ok: false, msg: "Esse token consegue ler o repositório, mas não escrever. Edite o token e marque “Contents: Read and write”." };
        }
        return { ok: true, msg: "GitHub conectado! As alterações feitas aqui vão direto para o site." };
      });
    }).catch(function () {
      return { ok: false, msg: "Não consegui falar com o GitHub. Confira sua conexão e tente de novo." };
    });
  }

  function buscarArquivo(caminho) {
    return gh("/contents/" + caminho + "?ref=" + BRANCH).then(function (r) {
      if (r.status === 404) return null;
      return lerJsonSeguro(r).then(function (d) {
        if (!r.ok) throw new Error(erroGithub(r.status, d));
        return d;
      });
    });
  }

  function buscarFilmesRemoto() {
    return buscarArquivo("films.js").then(function (d) {
      if (!d) throw new Error("Não encontrei films.js no GitHub.");
      if (d.content && d.encoding === "base64") {
        var doc = lerFilmesJs(b64ParaTexto(d.content));
        doc.sha = d.sha;
        return doc;
      }
      // Arquivo grande demais para vir em base64: baixa o conteúdo bruto.
      return fetch(d.download_url, { cache: "no-store" }).then(function (r) { return r.text(); }).then(function (t) {
        var doc = lerFilmesJs(t);
        doc.sha = d.sha;
        return doc;
      });
    });
  }

  function gravarArquivo(caminho, conteudoB64, mensagem, sha) {
    var body = { message: mensagem, content: conteudoB64, branch: BRANCH };
    if (sha) body.sha = sha;
    return gh("/contents/" + caminho, { method: "PUT", body: body }).then(function (r) {
      return lerJsonSeguro(r).then(function (d) {
        if (!r.ok) { var e = new Error(erroGithub(r.status, d)); e.status = r.status; throw e; }
        return d;
      });
    });
  }

  function enviarPoster(caminho, dataUrl) {
    var b64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
    return buscarArquivo(caminho).then(function (d) {
      return gravarArquivo(caminho, b64, "Atualiza pôster " + caminho.replace(/^posters\//, ""), d && d.sha);
    });
  }

  // ---------- estado / render ----------
  var modoEdicao = false;
  var ultimoFoco = null;

  var avisoLocal = document.getElementById("aviso-local");
  var btnEditar = document.getElementById("btn-editar");
  var btnGithub = document.getElementById("btn-github");
  var rotuloGithub = document.getElementById("github-rotulo");

  function mostrarFilmes(lista) {
    window.DIARIO.atualizar(lista);
  }

  function atualizarStatusGithub() {
    var on = conectado();
    btnGithub.classList.toggle("conectado", on);
    rotuloGithub.textContent = on ? "GitHub conectado" : "Conectar GitHub";
    btnGithub.title = on ? "GitHub conectado. Toque para gerenciar." : "Conectar o GitHub para salvar no site";
  }

  function atualizarAvisoLocal() {
    var local = lerLocal();
    avisoLocal.replaceChildren();
    if (!local) { avisoLocal.hidden = true; return; }
    avisoLocal.hidden = false;
    var txt = document.createElement("span");
    txt.textContent = conectado()
      ? "Há alterações salvas só neste navegador, que ainda não foram para o GitHub."
      : "Alterações salvas só neste navegador. Conecte o GitHub para publicar no site.";
    avisoLocal.appendChild(txt);
    if (conectado()) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "btn-link";
      b.textContent = "Enviar para o GitHub";
      b.addEventListener("click", publicarLocal);
      avisoLocal.appendChild(b);
    } else {
      var c = document.createElement("button");
      c.type = "button";
      c.className = "btn-link";
      c.textContent = "Conectar GitHub";
      c.addEventListener("click", function () { abrirGithub(); });
      avisoLocal.appendChild(c);
    }
    var d = document.createElement("button");
    d.type = "button";
    d.className = "btn-link discreto";
    d.textContent = "Descartar";
    d.addEventListener("click", function () {
      if (!confirm("Descartar as alterações salvas só neste navegador?")) return;
      lsDel(K_LOCAL);
      atualizarAvisoLocal();
      location.reload();
    });
    avisoLocal.appendChild(d);
  }

  function ajustarPosters() {
    var cache = lerCachePosters();
    var arts = document.querySelectorAll("#conteudo .filme");
    for (var i = 0; i < arts.length; i++) {
      var art = arts[i];
      var f = art._filme;
      if (!f) continue;
      var img = art.querySelector("img.poster");
      if (img) {
        var p = f.poster || "";
        if (cache[p]) {
          img.src = cache[p];
        } else if (/^posters\//.test(p)) {
          (function (img, p) {
            img.addEventListener("error", function () {
              if (!img.dataset.tentouRaw) {
                img.dataset.tentouRaw = "1";
                img.src = RAW + p;
              }
            });
          })(img, p);
        }
      }
      var antigo = art.querySelector(".btn-editar-filme");
      if (antigo) antigo.remove();
      if (modoEdicao) {
        var b = document.createElement("button");
        b.type = "button";
        b.className = "btn-editar-filme";
        b.textContent = "Editar";
        b.setAttribute("aria-label", "Editar " + f.titulo);
        (function (f) {
          b.addEventListener("click", function () { abrirFilme(f); });
        })(f);
        var sub = art.querySelector(".corpo .sub");
        if (sub) sub.appendChild(b);
        else (art.querySelector(".corpo") || art).appendChild(b);
      }
    }
  }

  var conteudo = document.getElementById("conteudo");
  new MutationObserver(function () { ajustarPosters(); }).observe(conteudo, { childList: true });

  function definirModoEdicao(on) {
    modoEdicao = !!on;
    btnEditar.setAttribute("aria-pressed", modoEdicao ? "true" : "false");
    btnEditar.textContent = modoEdicao ? "Concluir edição" : "Editar filmes";
    document.body.classList.toggle("modo-edicao", modoEdicao);
    ajustarPosters();
  }

  // ---------- modais ----------
  function criarModal(id, titulo) {
    var dlg = document.createElement("dialog");
    dlg.className = "modal";
    dlg.id = id;
    dlg.setAttribute("aria-labelledby", id + "-titulo");
    var cab = document.createElement("div");
    cab.className = "modal-cab";
    var h = document.createElement("h2");
    h.id = id + "-titulo";
    h.textContent = titulo;
    var x = document.createElement("button");
    x.type = "button";
    x.className = "modal-fechar";
    x.setAttribute("aria-label", "Fechar");
    x.innerHTML = "&times;";
    x.addEventListener("click", function () { dlg.close(); });
    cab.appendChild(h);
    cab.appendChild(x);
    dlg.appendChild(cab);
    dlg.addEventListener("click", function (e) {
      if (e.target === dlg) {
        var r = dlg.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dlg.close();
      }
    });
    dlg.addEventListener("close", function () {
      document.body.classList.remove("modal-aberto");
      if (ultimoFoco && ultimoFoco.focus) { try { ultimoFoco.focus(); } catch (e) {} }
    });
    document.body.appendChild(dlg);
    return dlg;
  }

  function abrirDialogo(dlg) {
    ultimoFoco = document.activeElement;
    document.body.classList.add("modal-aberto");
    if (typeof dlg.showModal === "function") dlg.showModal();
    else dlg.setAttribute("open", "");
  }

  function campo(rotulo, el, dica) {
    var w = document.createElement("label");
    w.className = "campo";
    var s = document.createElement("span");
    s.className = "campo-rotulo";
    s.textContent = rotulo;
    w.appendChild(s);
    w.appendChild(el);
    if (dica) {
      var d = document.createElement("small");
      d.className = "campo-dica";
      d.textContent = dica;
      w.appendChild(d);
    }
    return w;
  }

  function input(tipo, attrs) {
    var el = document.createElement(tipo === "textarea" || tipo === "select" ? tipo : "input");
    if (el.tagName === "INPUT") el.type = tipo;
    Object.keys(attrs || {}).forEach(function (k) { el.setAttribute(k, attrs[k]); });
    return el;
  }

  function botao(texto, classe) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = classe || "btn";
    b.textContent = texto;
    return b;
  }

  function mensagem(el, texto, tipo) {
    el.textContent = texto || "";
    el.className = "modal-msg" + (tipo ? " " + tipo : "");
    el.hidden = !texto;
  }

  // ----- modal GitHub -----
  var dlgGithub = criarModal("modal-github", "Configurar GitHub");
  (function () {
    var corpo = document.createElement("div");
    corpo.className = "modal-corpo";
    var intro = document.createElement("p");
    intro.className = "modal-texto";
    intro.textContent = "Para salvar os filmes direto no site, crie um token do GitHub uma vez:";
    var ol = document.createElement("ol");
    ol.className = "passos";
    var passos = [
      'Abra <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">github.com/settings/personal-access-tokens/new</a> e entre na sua conta.',
      'Em <strong>Repository access</strong>, escolha <strong>Only select repositories</strong> e selecione <strong>filmes</strong>.',
      'Em <strong>Permissions → Repository permissions → Contents</strong>, escolha <strong>Read and write</strong>. Depois toque em <strong>Generate token</strong>, copie o token e cole abaixo.'
    ];
    passos.forEach(function (p) { var li = document.createElement("li"); li.innerHTML = p; ol.appendChild(li); });

    var inToken = input("password", { id: "gh-token", autocomplete: "off", spellcheck: "false", placeholder: "github_pat_…" });
    var lbl = campo("Token do GitHub", inToken, "Fica guardado só neste navegador.");

    var msg = document.createElement("p");
    msg.className = "modal-msg";
    msg.id = "gh-msg";
    msg.hidden = true;
    msg.setAttribute("role", "status");

    var acoes = document.createElement("div");
    acoes.className = "modal-acoes";
    var bSalvar = botao("Salvar e conectar", "btn primario");
    bSalvar.id = "gh-salvar";
    var bDesc = botao("Desconectar", "btn perigo");
    bDesc.id = "gh-desconectar";
    var bFechar = botao("Fechar", "btn");
    bFechar.addEventListener("click", function () { dlgGithub.close(); });
    acoes.appendChild(bDesc);
    acoes.appendChild(bFechar);
    acoes.appendChild(bSalvar);

    corpo.appendChild(intro);
    corpo.appendChild(ol);
    corpo.appendChild(lbl);
    corpo.appendChild(msg);
    corpo.appendChild(acoes);
    dlgGithub.appendChild(corpo);

    bSalvar.addEventListener("click", function () {
      var t = inToken.value.trim();
      if (!t) { mensagem(msg, "Cole o token antes de salvar.", "erro"); return; }
      bSalvar.disabled = true;
      mensagem(msg, "Conferindo o token…", "");
      validarToken(t).then(function (res) {
        bSalvar.disabled = false;
        if (!res.ok) { mensagem(msg, res.msg, "erro"); return; }
        lsSet(K_TOKEN, t);
        inToken.value = "";
        mensagem(msg, res.msg, "ok");
        atualizarStatusGithub();
        atualizarAvisoLocal();
        definirModoEdicao(true);
        if (!lerLocal()) carregarRemoto();
        var pend = dlgGithub._depois;
        dlgGithub._depois = null;
        if (pend) setTimeout(function () { dlgGithub.close(); pend(); }, 700);
      });
    });

    bDesc.addEventListener("click", function () {
      lsDel(K_TOKEN);
      inToken.value = "";
      atualizarStatusGithub();
      atualizarAvisoLocal();
      mensagem(msg, "GitHub desconectado deste navegador.", "ok");
      bDesc.hidden = true;
    });

    dlgGithub._preparar = function () {
      mensagem(msg, conectado() ? "Este navegador já está conectado ao GitHub. Cole outro token para trocar." : "", conectado() ? "ok" : "");
      bDesc.hidden = !conectado();
      inToken.value = "";
    };
  })();

  function abrirGithub(depois) {
    dlgGithub._depois = depois || null;
    dlgGithub._preparar();
    if (!dlgGithub.open) abrirDialogo(dlgGithub);
    var t = document.getElementById("gh-token");
    if (t) setTimeout(function () { t.focus(); }, 30);
  }

  // ----- modal filme -----
  var dlgFilme = criarModal("modal-filme", "Novo filme");
  var F = {};
  (function () {
    var form = document.createElement("form");
    form.className = "modal-corpo";
    form.id = "form-filme";
    form.noValidate = true;

    F.titulo = input("text", { id: "f-titulo", required: "", autocomplete: "off" });
    F.ano = input("number", { id: "f-ano", required: "", min: "1880", max: "2100", step: "1", inputmode: "numeric" });
    F.nota = input("number", { id: "f-nota", required: "", min: "0", max: "10", step: "0.5", inputmode: "decimal" });
    F.data = input("date", { id: "f-data", required: "" });
    F.genero = input("select", { id: "f-genero" });
    ["Animação", "Marvel", "Outros"].forEach(function (g) {
      var o = document.createElement("option"); o.value = g; o.textContent = g; F.genero.appendChild(o);
    });
    F.ordem = input("number", { id: "f-ordem", step: "1", inputmode: "numeric" });
    F.sinopse = input("textarea", { id: "f-sinopse", rows: "3" });
    F.opiniao = input("textarea", { id: "f-opiniao", rows: "5" });

    form.appendChild(campo("Título", F.titulo));
    var linha1 = document.createElement("div");
    linha1.className = "linha";
    linha1.appendChild(campo("Ano", F.ano));
    linha1.appendChild(campo("Nota (0 a 10)", F.nota));
    form.appendChild(linha1);
    var linha2 = document.createElement("div");
    linha2.className = "linha";
    linha2.appendChild(campo("Data em que assistiu", F.data));
    linha2.appendChild(campo("Gênero", F.genero));
    form.appendChild(linha2);
    form.appendChild(campo("Ordem dentro da nota (opcional)", F.ordem, "Deixe em branco para ficar no fim da nota."));
    form.appendChild(campo("Descrição / Sinopse", F.sinopse));
    form.appendChild(campo("Opinião", F.opiniao));

    // Pôster
    var bloco = document.createElement("fieldset");
    bloco.className = "poster-bloco";
    var leg = document.createElement("legend");
    leg.textContent = "Pôster";
    bloco.appendChild(leg);
    var grade = document.createElement("div");
    grade.className = "poster-grade";
    F.preview = document.createElement("img");
    F.preview.className = "poster-preview";
    F.preview.alt = "Prévia do pôster";
    F.preview.hidden = true;
    F.semPreview = document.createElement("div");
    F.semPreview.className = "poster-preview vazio";
    F.semPreview.textContent = "Sem pôster";
    var col = document.createElement("div");
    col.className = "poster-opcoes";
    F.arquivo = input("file", { id: "f-arquivo", accept: "image/*" });
    F.url = input("url", { id: "f-url", placeholder: "https://… ou posters/nome.jpg", autocomplete: "off" });
    F.posterInfo = document.createElement("small");
    F.posterInfo.className = "campo-dica";
    col.appendChild(campo("Escolher imagem do celular ou PC", F.arquivo));
    col.appendChild(campo("Ou colar o link de uma imagem", F.url));
    col.appendChild(F.posterInfo);
    grade.appendChild(F.preview);
    grade.appendChild(F.semPreview);
    grade.appendChild(col);
    bloco.appendChild(grade);
    form.appendChild(bloco);

    F.msg = document.createElement("p");
    F.msg.className = "modal-msg";
    F.msg.id = "f-msg";
    F.msg.hidden = true;
    F.msg.setAttribute("role", "status");
    form.appendChild(F.msg);

    // Aviso sem GitHub
    F.semGh = document.createElement("div");
    F.semGh.className = "sem-github";
    F.semGh.id = "f-sem-github";
    F.semGh.hidden = true;
    var p = document.createElement("p");
    p.textContent = "O GitHub não está conectado. Conecte para salvar direto no site, ou salve só neste navegador.";
    var ac = document.createElement("div");
    ac.className = "modal-acoes";
    F.bConectar = botao("Configurar GitHub", "btn primario");
    F.bLocal = botao("Salvar só neste navegador", "btn");
    F.bLocal.id = "f-salvar-local";
    ac.appendChild(F.bConectar);
    ac.appendChild(F.bLocal);
    F.semGh.appendChild(p);
    F.semGh.appendChild(ac);
    form.appendChild(F.semGh);

    var acoes = document.createElement("div");
    acoes.className = "modal-acoes";
    F.bExcluir = botao("Excluir filme", "btn perigo");
    F.bExcluir.id = "f-excluir";
    var esp = document.createElement("span");
    esp.className = "espaco";
    F.bCancelar = botao("Cancelar", "btn");
    F.bCancelar.addEventListener("click", function () { dlgFilme.close(); });
    F.bSalvar = botao("Salvar", "btn primario");
    F.bSalvar.id = "f-salvar";
    F.bSalvar.type = "submit";
    acoes.appendChild(F.bExcluir);
    acoes.appendChild(esp);
    acoes.appendChild(F.bCancelar);
    acoes.appendChild(F.bSalvar);
    form.appendChild(acoes);

    dlgFilme.appendChild(form);
    F.form = form;

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      salvarFilme(false);
    });
    F.bLocal.addEventListener("click", function () { salvarFilme(true); });
    F.bConectar.addEventListener("click", function () {
      dlgFilme.close();
      abrirGithub(function () {
        abrirDialogo(dlgFilme);
        if (conectado()) salvarFilme(false);
      });
    });
    F.bExcluir.addEventListener("click", excluirFilme);

    F.arquivo.addEventListener("change", function () {
      var arq = F.arquivo.files && F.arquivo.files[0];
      if (!arq) return;
      F.posterInfo.textContent = "Preparando a imagem…";
      comprimirImagem(arq).then(function (dataUrl) {
        F.novoPoster = dataUrl;
        F.url.value = "";
        mostrarPreview(dataUrl);
        var kb = Math.round(dataUrl.length * 0.75 / 1024);
        F.posterInfo.textContent = "Imagem pronta (" + F.novoPosterLargura + "px de largura, ~" + kb + " KB).";
      }).catch(function () {
        F.novoPoster = null;
        F.posterInfo.textContent = "Não consegui ler essa imagem. Tente outra.";
      });
    });
    F.url.addEventListener("input", function () {
      var u = F.url.value.trim();
      if (u) {
        F.novoPoster = null;
        F.arquivo.value = "";
        mostrarPreview(u);
        F.posterInfo.textContent = "";
      } else {
        mostrarPreview(F.original ? F.original.poster : "");
      }
    });
  })();

  function mostrarPreview(src) {
    if (src) {
      F.preview.src = src;
      F.preview.hidden = false;
      F.semPreview.hidden = true;
    } else {
      F.preview.removeAttribute("src");
      F.preview.hidden = true;
      F.semPreview.hidden = false;
    }
  }

  function comprimirImagem(arquivo) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(arquivo);
      var img = new Image();
      img.onload = function () {
        try {
          var w = img.naturalWidth, h = img.naturalHeight;
          var escala = Math.min(1, 300 / w);
          var cw = Math.max(1, Math.round(w * escala));
          var ch = Math.max(1, Math.round(h * escala));
          var c = document.createElement("canvas");
          c.width = cw; c.height = ch;
          var ctx = c.getContext("2d");
          ctx.fillStyle = "#000";
          ctx.fillRect(0, 0, cw, ch);
          ctx.drawImage(img, 0, 0, cw, ch);
          URL.revokeObjectURL(url);
          F.novoPosterLargura = cw;
          resolve(c.toDataURL("image/jpeg", 0.85));
        } catch (e) { URL.revokeObjectURL(url); reject(e); }
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("imagem")); };
      img.src = url;
    });
  }

  function abrirFilme(original) {
    F.original = original ? JSON.parse(JSON.stringify(original)) : null;
    F.novoPoster = null;
    F.acaoPendente = null;
    document.getElementById("modal-filme-titulo").textContent = original ? "Editar filme" : "Novo filme";
    F.titulo.value = original ? original.titulo : "";
    F.ano.value = original ? original.ano : "";
    F.nota.value = original ? String(original.nota) : "";
    F.data.value = original ? original.data : hojeLocal();
    var g = original ? original.genero : "Outros";
    if (g && !Array.prototype.some.call(F.genero.options, function (o) { return o.value === g; })) {
      var o = document.createElement("option"); o.value = g; o.textContent = g; F.genero.appendChild(o);
    }
    F.genero.value = g || "Outros";
    F.ordem.value = original && original.ordem != null ? original.ordem : "";
    F.sinopse.value = original ? (original.sinopse || "") : "";
    F.opiniao.value = original ? (original.opiniao || "") : "";
    F.arquivo.value = "";
    var post = original ? (original.poster || "") : "";
    F.url.value = /^https?:\/\//.test(post) ? post : "";
    F.posterInfo.textContent = post && !/^https?:\/\//.test(post) ? "Pôster atual: " + post : "";
    var cache = lerCachePosters();
    mostrarPreview(cache[post] || post);
    F.bExcluir.hidden = !original;
    F.semGh.hidden = true;
    mensagem(F.msg, "", "");
    ocupado(false);
    abrirDialogo(dlgFilme);
    setTimeout(function () { F.titulo.focus(); }, 30);
  }

  function ocupado(on, texto) {
    F.bSalvar.disabled = on;
    F.bExcluir.disabled = on;
    F.bLocal.disabled = on;
    F.bSalvar.textContent = on ? (texto || "Salvando…") : "Salvar";
  }

  function lerFormulario() {
    var titulo = F.titulo.value.trim();
    var ano = F.ano.value.trim();
    var nota = F.nota.value.trim().replace(",", ".");
    var data = F.data.value;
    if (!titulo) return { erro: "Escreva o título do filme.", el: F.titulo };
    if (!ano || isNaN(Number(ano))) return { erro: "Escreva o ano do filme.", el: F.ano };
    if (nota === "" || isNaN(Number(nota))) return { erro: "Escreva a nota.", el: F.nota };
    var n = Number(nota);
    if (n < 0 || n > 10) return { erro: "A nota precisa estar entre 0 e 10.", el: F.nota };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return { erro: "Escolha a data em que assistiu.", el: F.data };
    var ordem = F.ordem.value.trim();
    if (ordem !== "" && !/^-?\d+$/.test(ordem)) return { erro: "A ordem dentro da nota precisa ser um número inteiro.", el: F.ordem };

    var filme = F.original ? JSON.parse(JSON.stringify(F.original)) : {};
    filme.titulo = titulo;
    filme.ano = Number(ano);
    if (ordem === "") delete filme.ordem; else filme.ordem = Number(ordem);
    filme.nota = n;
    filme.data = data;
    filme.genero = F.genero.value || "Outros";
    filme.sinopse = F.sinopse.value.trim();
    filme.opiniao = F.opiniao.value.trim();

    var poster = F.original ? (F.original.poster || "") : "";
    var url = F.url.value.trim();
    if (F.novoPoster) poster = null; // definido na hora de salvar (nome do arquivo)
    else if (url) poster = url;
    filme.poster = poster;
    return { filme: filme };
  }

  function mesmoFilme(a, b) {
    return a && b && a.titulo === b.titulo && String(a.data) === String(b.data) && Number(a.ano) === Number(b.ano);
  }

  function acharIndice(lista, alvo) {
    for (var i = 0; i < lista.length; i++) if (mesmoFilme(lista[i], alvo)) return i;
    for (var j = 0; j < lista.length; j++) if (lista[j].titulo === alvo.titulo) return j;
    return -1;
  }

  function caminhoPosterLivre(lista, titulo, ano, original) {
    var base = slug(titulo);
    var usados = {};
    lista.forEach(function (f) {
      if (original && mesmoFilme(f, original)) return;
      if (f.poster) usados[f.poster] = true;
    });
    var c = "posters/" + base + ".jpg";
    if (!usados[c]) return c;
    c = "posters/" + base + "-" + ano + ".jpg";
    if (!usados[c]) return c;
    var i = 2;
    while (usados["posters/" + base + "-" + i + ".jpg"]) i++;
    return "posters/" + base + "-" + i + ".jpg";
  }

  function aplicar(lista, acao) {
    var nova = clonar(lista);
    if (acao.tipo === "add") {
      nova.push(acao.filme);
    } else {
      var i = acharIndice(nova, acao.original);
      if (i < 0) throw new Error("Não encontrei esse filme na lista. Recarregue a página e tente de novo.");
      if (acao.tipo === "del") nova.splice(i, 1);
      else nova[i] = acao.filme;
    }
    return nova;
  }

  function mensagemCommit(acao) {
    if (acao.tipo === "add") return "Adiciona " + acao.filme.titulo;
    if (acao.tipo === "del") return "Remove " + acao.original.titulo;
    return "Edita " + acao.filme.titulo;
  }

  // Salva no GitHub: pôster (se novo) e depois films.js, sempre partindo da versão mais recente.
  function salvarNoGithub(acao) {
    var listaBase = null;
    return buscarFilmesRemoto().then(function (doc) {
      listaBase = doc.lista;
      if (acao.novoPosterDataUrl) {
        var caminho = acao.posterExistente || caminhoPosterLivre(doc.lista, acao.filme.titulo, acao.filme.ano, acao.original);
        acao.filme.poster = caminho;
        return enviarPoster(caminho, acao.novoPosterDataUrl).then(function () {
          guardarPosterCache(caminho, acao.novoPosterDataUrl);
          // O films.js pode ter mudado durante o envio do pôster; busca de novo.
          return buscarFilmesRemoto();
        });
      }
      return doc;
    }).then(function (doc) {
      var nova = aplicar(doc.lista, acao);
      var texto = escreverFilmesJs(doc, nova);
      return gravarArquivo("films.js", textoParaB64(texto), mensagemCommit(acao), doc.sha).then(function () {
        return nova;
      });
    });
  }

  function salvarLocal(acao) {
    var base = lerLocal() || clonar(window.DIARIO.filmes());
    if (acao.novoPosterDataUrl) {
      var caminho = acao.posterExistente || caminhoPosterLivre(base, acao.filme.titulo, acao.filme.ano, acao.original);
      acao.filme.poster = caminho;
      guardarPosterCache(caminho, acao.novoPosterDataUrl);
    }
    var nova = aplicar(base, acao);
    if (!lsSet(K_LOCAL, JSON.stringify(nova))) throw new Error("Não consegui salvar neste navegador (sem espaço).");
    return nova;
  }

  function executar(acao, somenteLocal) {
    if (acao.tipo !== "del" && F.novoPoster) {
      acao.novoPosterDataUrl = F.novoPoster;
      var atual = acao.original && acao.original.poster;
      if (atual && /^posters\//.test(atual)) acao.posterExistente = atual;
    }
    if (!somenteLocal && conectado() && !lerLocal()) {
      ocupado(true, "Salvando no GitHub…");
      return salvarNoGithub(acao).then(function (nova) {
        mostrarFilmes(nova);
        dlgFilme.close();
      }).catch(function (e) {
        ocupado(false);
        mensagem(F.msg, (e && e.message) || "Não consegui salvar no GitHub.", "erro");
      });
    }
    if (somenteLocal || !conectado() || lerLocal()) {
      if (!somenteLocal && !conectado()) {
        F.semGh.hidden = false;
        F.acaoPendente = acao;
        return Promise.resolve();
      }
      if (!somenteLocal && conectado() && lerLocal()) {
        // Há alterações locais pendentes: mantém tudo junto neste navegador.
        somenteLocal = true;
      }
      try {
        var nova = salvarLocal(acao);
        mostrarFilmes(nova);
        atualizarAvisoLocal();
        dlgFilme.close();
      } catch (e) {
        mensagem(F.msg, e.message, "erro");
      }
      return Promise.resolve();
    }
    return Promise.resolve();
  }

  function salvarFilme(somenteLocal) {
    var r = lerFormulario();
    if (r.erro) { mensagem(F.msg, r.erro, "erro"); if (r.el) r.el.focus(); return; }
    mensagem(F.msg, "", "");
    F.semGh.hidden = true;
    var acao = F.original
      ? { tipo: "edit", original: F.original, filme: r.filme }
      : { tipo: "add", filme: r.filme };
    if (!F.original) {
      var existe = window.DIARIO.filmes().some(function (f) { return mesmoFilme(f, r.filme); });
      if (existe && !F.confirmouDuplicado) {
        F.confirmouDuplicado = true;
        mensagem(F.msg, "Já existe um filme com esse título e essa data. Toque em Salvar de novo para adicionar mesmo assim.", "");
        return;
      }
    }
    F.confirmouDuplicado = false;
    executar(acao, somenteLocal);
  }

  function excluirFilme() {
    if (!F.original) return;
    if (!confirm("Excluir “" + F.original.titulo + "” do diário?")) return;
    mensagem(F.msg, "", "");
    F.semGh.hidden = true;
    executar({ tipo: "del", original: F.original }, false);
  }

  function publicarLocal() {
    var local = lerLocal();
    if (!local || !conectado()) return;
    if (!confirm("Enviar para o GitHub a lista salva neste navegador? Ela vai substituir a lista do site.")) return;
    avisoLocal.querySelectorAll("button").forEach(function (b) { b.disabled = true; });
    var cache = lerCachePosters();
    var pendentes = [];
    local.forEach(function (f) {
      if (f.poster && cache[f.poster] && pendentes.indexOf(f.poster) < 0) pendentes.push(f.poster);
    });
    pendentes.reduce(function (p, caminho) {
      return p.then(function () {
        return buscarArquivo(caminho).then(function (d) {
          if (d) return null; // já está no GitHub
          return gravarArquivo(caminho, cache[caminho].slice(cache[caminho].indexOf(",") + 1), "Adiciona pôster " + caminho.replace(/^posters\//, ""));
        });
      });
    }, Promise.resolve()).then(function () {
      return buscarFilmesRemoto();
    }).then(function (doc) {
      doc.sha = doc.sha;
      return gravarArquivo("films.js", textoParaB64(escreverFilmesJs(doc, local)), "Atualiza a lista de filmes pelo site", doc.sha);
    }).then(function () {
      lsDel(K_LOCAL);
      atualizarAvisoLocal();
    }).catch(function (e) {
      alert((e && e.message) || "Não consegui enviar para o GitHub.");
      atualizarAvisoLocal();
    });
  }

  // ---------- carga inicial ----------
  function carregarRemoto() {
    return buscarFilmesRemoto().then(function (doc) {
      if (!lerLocal()) mostrarFilmes(doc.lista);
    }).catch(function () { /* mantém a versão publicada */ });
  }

  document.getElementById("btn-novo").addEventListener("click", function () { abrirFilme(null); });
  btnEditar.addEventListener("click", function () { definirModoEdicao(!modoEdicao); });
  btnGithub.addEventListener("click", function () { abrirGithub(); });

  atualizarStatusGithub();

  var local = lerLocal();
  if (local) {
    mostrarFilmes(local);
  } else if (conectado()) {
    carregarRemoto();
  }
  atualizarAvisoLocal();
  if (conectado()) definirModoEdicao(true);
  else ajustarPosters();
})();
