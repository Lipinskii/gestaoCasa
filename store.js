// Camada de dados: Firebase Firestore (sincronizado) ou armazenamento local.
// Ambas expõem a mesma interface para o app.
import * as config from './config.js';
const { FIREBASE_CONFIG, CASA_ID } = config;
// E-mail da conta da casa (a senha fica só com os moradores). Sem ele, usa o login anônimo antigo.
const LOGIN_EMAIL = config.LOGIN_EMAIL || '';

/**
 * pedirSenha(entrar) é chamada quando o aparelho ainda não fez login:
 * deve mostrar a tela de senha e chamar entrar(senha) (que lança erro se a senha estiver errada).
 */
export async function criarStore({ pedirSenha } = {}) {
  if (FIREBASE_CONFIG && FIREBASE_CONFIG.apiKey) return criarFirebaseStore(pedirSenha);
  return criarLocalStore();
}

export function mensagemErroLogin(e) {
  const c = e?.code || '';
  if (/wrong-password|invalid-credential|invalid-login|user-not-found|invalid-email/.test(c)) return 'Senha incorreta.';
  if (/too-many-requests/.test(c)) return 'Muitas tentativas. Aguarde alguns minutos e tente de novo.';
  if (/network-request-failed/.test(c)) return 'Sem conexão com a internet.';
  if (/user-disabled/.test(c)) return 'O acesso da casa está bloqueado no Firebase.';
  if (/operation-not-allowed/.test(c)) return 'O login por e-mail e senha não está ativado no Firebase.';
  return e?.message || String(e);
}

const novoId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// ---------------------------------------------------------------------------
// Firebase
// ---------------------------------------------------------------------------
async function criarFirebaseStore(pedirSenha) {
  const V = '11.0.2';
  const base = `https://www.gstatic.com/firebasejs/${V}/`;
  const { initializeApp } = await import(base + 'firebase-app.js');
  const { getAuth, signInAnonymously, signInWithEmailAndPassword, signOut, EmailAuthProvider,
    reauthenticateWithCredential, updatePassword } = await import(base + 'firebase-auth.js');
  const fs = await import(base + 'firebase-firestore.js');

  const app = initializeApp(FIREBASE_CONFIG);
  let db;
  try {
    // Cache local: o app abre e aceita lançamentos mesmo sem internet
    db = fs.initializeFirestore(app, {
      localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() })
    });
  } catch {
    db = fs.getFirestore(app);
  }
  // Reaproveita o login salvo (permite abrir offline); só pede a senha na 1ª vez em cada aparelho
  const auth = getAuth(app);
  await auth.authStateReady();
  const logadoNaCasa = () => !!auth.currentUser && !auth.currentUser.isAnonymous
    && (auth.currentUser.email || '').toLowerCase() === LOGIN_EMAIL.toLowerCase();
  if (LOGIN_EMAIL) {
    if (!logadoNaCasa()) {
      if (auth.currentUser) await signOut(auth).catch(() => {}); // sai do login anônimo antigo
      await new Promise(ok => pedirSenha(async senha => {
        await signInWithEmailAndPassword(auth, LOGIN_EMAIL, senha);
        ok();
      }));
    }
  } else if (!auth.currentUser) {
    await signInAnonymously(auth);
  }

  const casaRef = fs.doc(db, 'casas', CASA_ID);
  const itensCol = fs.collection(casaRef, 'itens');
  const pagCol = fs.collection(casaRef, 'pagamentos');
  const contasCol = fs.collection(casaRef, 'contas');
  const anexosCol = fs.collection(casaRef, 'anexos'); // lidos só sob demanda
  const listaCol = fs.collection(casaRef, 'lista');    // lista de compras

  const limpar = obj => {
    const { id, ...resto } = obj;
    return resto;
  };

  return {
    tipo: 'firebase',
    protegido: !!LOGIN_EMAIL,
    /** Sai da conta e apaga a cópia local dos dados deste aparelho. */
    async sair() {
      await signOut(auth).catch(() => {});
      try { await fs.terminate(db); await fs.clearIndexedDbPersistence(db); } catch (e) { console.warn(e); }
    },
    /** Troca a senha da casa. Os outros aparelhos precisarão digitar a nova senha. */
    async trocarSenha(atual, nova) {
      const cred = EmailAuthProvider.credential(LOGIN_EMAIL, atual);
      await reauthenticateWithCredential(auth.currentUser, cred);
      await updatePassword(auth.currentUser, nova);
    },
    casaId: CASA_ID,
    subscribe(cb, cbErro) {
      const estado = { pessoas: null, itens: [], pagamentos: [], contas: [], lista: [], pendente: false, offline: false };
      const prontos = { casa: false, itens: false, pag: false, contas: false, lista: false };
      const pend = { itens: false, pag: false, contas: false, lista: false };
      const emitir = () => {
        estado.pendente = pend.itens || pend.pag || pend.contas || pend.lista;
        if (Object.values(prontos).every(Boolean)) cb({ ...estado });
      };
      const opts = { includeMetadataChanges: true };
      fs.onSnapshot(casaRef, opts, snap => {
        estado.pessoas = snap.exists() ? (snap.data().pessoas || null) : null;
        estado.offline = snap.metadata.fromCache;
        prontos.casa = true; emitir();
      }, cbErro);
      fs.onSnapshot(itensCol, opts, snap => {
        estado.itens = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        pend.itens = snap.metadata.hasPendingWrites;
        prontos.itens = true; emitir();
      }, cbErro);
      fs.onSnapshot(pagCol, opts, snap => {
        estado.pagamentos = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        pend.pag = snap.metadata.hasPendingWrites;
        prontos.pag = true; emitir();
      }, cbErro);
      fs.onSnapshot(contasCol, opts, snap => {
        estado.contas = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        pend.contas = snap.metadata.hasPendingWrites;
        prontos.contas = true; emitir();
      }, cbErro);
      fs.onSnapshot(listaCol, opts, snap => {
        estado.lista = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        pend.lista = snap.metadata.hasPendingWrites;
        prontos.lista = true; emitir();
      }, cbErro);
    },
    // As escritas não são aguardadas: o Firestore atualiza a tela na hora
    // e envia ao servidor quando houver conexão.
    salvarPessoas: pessoas => fs.setDoc(casaRef, { pessoas }, { merge: true }),
    salvarItem: item => item.id
      ? fs.setDoc(fs.doc(itensCol, item.id), limpar(item))
      : fs.setDoc(fs.doc(itensCol, novoId()), limpar(item)),
    excluirItem: id => fs.deleteDoc(fs.doc(itensCol, id)),
    salvarPagamento: pg => fs.setDoc(fs.doc(pagCol, pg.id || novoId()), limpar(pg)),
    excluirPagamento: id => fs.deleteDoc(fs.doc(pagCol, id)),
    salvarConta: c => fs.setDoc(fs.doc(contasCol, c.id || novoId()), limpar(c)),
    excluirConta: id => fs.deleteDoc(fs.doc(contasCol, id)),
    salvarListaItem: x => fs.setDoc(fs.doc(listaCol, x.id || novoId()), limpar(x)),
    excluirListaItem: id => fs.deleteDoc(fs.doc(listaCol, id)),
    salvarAnexo: a => fs.setDoc(fs.doc(anexosCol, a.id), limpar(a)),
    async lerAnexo(id) {
      const snap = await fs.getDoc(fs.doc(anexosCol, id));
      return snap.exists() ? { id: snap.id, ...snap.data() } : null;
    },
    excluirAnexo: id => fs.deleteDoc(fs.doc(anexosCol, id)),
    async listarAnexos() {
      const snap = await fs.getDocs(anexosCol);
      return snap.docs.map(d => ({ id: d.id, ...d.data() }));
    },
    async importar(dados) {
      const lote = fs.writeBatch(db);
      if (dados.pessoas) lote.set(casaRef, { pessoas: dados.pessoas }, { merge: true });
      for (const it of dados.itens || []) lote.set(fs.doc(itensCol, it.id || novoId()), limpar(it));
      for (const pg of dados.pagamentos || []) lote.set(fs.doc(pagCol, pg.id || novoId()), limpar(pg));
      for (const c of dados.contas || []) lote.set(fs.doc(contasCol, c.id || novoId()), limpar(c));
      for (const x of dados.lista || []) lote.set(fs.doc(listaCol, x.id || novoId()), limpar(x));
      await lote.commit();
      // anexos são grandes: um por vez, fora do lote
      for (const a of dados.anexos || []) if (a.id && a.dados) await fs.setDoc(fs.doc(anexosCol, a.id), limpar(a));
    }
  };
}

// ---------------------------------------------------------------------------
// Local (só neste aparelho)
// ---------------------------------------------------------------------------
function criarLocalStore() {
  const CHAVE = 'casa-gastos-dados-v1';
  let estado = { pessoas: null, itens: [], pagamentos: [], contas: [], lista: [] };
  try {
    const salvo = localStorage.getItem(CHAVE);
    if (salvo) estado = { ...estado, ...JSON.parse(salvo) };
  } catch { /* sem armazenamento: fica só em memória */ }

  let ouvinte = () => {};
  const persistir = () => {
    try { localStorage.setItem(CHAVE, JSON.stringify(estado)); } catch { /* ignora */ }
    ouvinte({ ...estado, pendente: false, offline: false });
    return Promise.resolve();
  };
  const upsert = (lista, obj) => {
    const id = obj.id || novoId();
    const i = estado[lista].findIndex(x => x.id === id);
    if (i >= 0) estado[lista][i] = { ...obj, id };
    else estado[lista].push({ ...obj, id });
  };

  return {
    tipo: 'local',
    casaId: null,
    subscribe(cb) { ouvinte = cb; persistir(); },
    salvarPessoas(pessoas) { estado.pessoas = pessoas; return persistir(); },
    salvarItem(item) { upsert('itens', item); return persistir(); },
    excluirItem(id) { estado.itens = estado.itens.filter(x => x.id !== id); return persistir(); },
    salvarPagamento(pg) { upsert('pagamentos', pg); return persistir(); },
    excluirPagamento(id) { estado.pagamentos = estado.pagamentos.filter(x => x.id !== id); return persistir(); },
    salvarConta(c) { upsert('contas', c); return persistir(); },
    excluirConta(id) { estado.contas = estado.contas.filter(x => x.id !== id); return persistir(); },
    salvarListaItem(x) { estado.lista ||= []; upsert('lista', x); return persistir(); },
    excluirListaItem(id) { estado.lista = (estado.lista || []).filter(x => x.id !== id); return persistir(); },
    // Anexos ficam numa chave separada (podem ser grandes)
    salvarAnexo(a) {
      try { localStorage.setItem('casa-gastos-anexo-' + a.id, JSON.stringify(a)); return Promise.resolve(); }
      catch (e) { return Promise.reject(new Error('sem espaço no aparelho para o anexo')); }
    },
    lerAnexo(id) {
      try { return Promise.resolve(JSON.parse(localStorage.getItem('casa-gastos-anexo-' + id))); }
      catch { return Promise.resolve(null); }
    },
    excluirAnexo(id) { try { localStorage.removeItem('casa-gastos-anexo-' + id); } catch { /* ignora */ } return Promise.resolve(); },
    listarAnexos() {
      const lista = [];
      try {
        for (let k = 0; k < localStorage.length; k++) {
          const chave = localStorage.key(k);
          if (chave.startsWith('casa-gastos-anexo-')) lista.push(JSON.parse(localStorage.getItem(chave)));
        }
      } catch { /* ignora */ }
      return Promise.resolve(lista);
    },
    importar(dados) {
      if (dados.pessoas) estado.pessoas = dados.pessoas;
      for (const it of dados.itens || []) upsert('itens', it);
      for (const pg of dados.pagamentos || []) upsert('pagamentos', pg);
      for (const c of dados.contas || []) upsert('contas', c);
      estado.lista ||= [];
      for (const x of dados.lista || []) upsert('lista', x);
      for (const a of dados.anexos || []) if (a.id && a.dados) {
        try { localStorage.setItem('casa-gastos-anexo-' + a.id, JSON.stringify(a)); } catch { /* sem espaço */ }
      }
      return persistir();
    }
  };
}
