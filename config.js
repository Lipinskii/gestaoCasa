export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyDHCFqKzRTPmFmwsm6wIS2XC2RPT1ugKGM",
  authDomain: "gestao-de-gastos-lip.firebaseapp.com",
  projectId: "gestao-de-gastos-lip",
  storageBucket: "gestao-de-gastos-lip.firebasestorage.app",
  messagingSenderId: "140618156127",
  appId: "1:140618156127:web:15a5e1d7b798e033dc73ea",
  measurementId: "G-GRZLRCB27P"
};

// 2) Identificador da casa no banco. Use algo difícil de adivinhar
//    (ex.: "casa-rua-xv-8f3k2"). Todos usam o mesmo arquivo, então
//    todos caem na mesma casa automaticamente.
export const CASA_ID = "casa_lipinski_mau_edu_6767";

// 3) Conta da casa (login com senha). Crie no Firebase em
//    Authentication > Usuários > Adicionar usuário, com ESTE e-mail e a senha da casa.
//    A senha NÃO fica no código: cada morador digita uma vez no celular.
export const LOGIN_EMAIL = "casa@gestao-de-gastos-lip.firebaseapp.com";
