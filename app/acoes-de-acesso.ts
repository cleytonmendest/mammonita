"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { caminhoDeVolta, COOKIE_DE_VOLTA } from "@/lib/acesso/destino";
import { estadoDaSessao, telaInicial } from "@/lib/acesso/estado";
import { criarClienteServidor } from "@/lib/supabase/servidor";

// email: o React 19 limpa o formulário depois de cada envio; devolver o e-mail
// digitado mantém o campo preenchido quando a senha está errada.
export type EstadoDoFormulario = { erro: string | null; email?: string };

const SENHA_MINIMA = 12;

function texto(formData: FormData, campo: string) {
  return String(formData.get(campo) ?? "").trim();
}

function codigoDigitado(formData: FormData) {
  return texto(formData, "codigo").replace(/\s/g, "");
}

// Fim do login: volta para a tela que a pessoa tinha aberto, que o proxy guardou
// num cookie, ou vai para o início.
async function irDepoisDoLogin(): Promise<never> {
  const cookieStore = await cookies();
  const volta = caminhoDeVolta(cookieStore.get(COOKIE_DE_VOLTA)?.value);
  cookieStore.delete(COOKIE_DE_VOLTA);
  redirect(volta ?? "/");
}

export async function entrar(
  _anterior: EstadoDoFormulario,
  formData: FormData,
): Promise<EstadoDoFormulario> {
  const email = texto(formData, "email");
  const senha = String(formData.get("senha") ?? "");
  if (!email || !senha) return { erro: "Preencha o e-mail e a senha.", email };

  const supabase = await criarClienteServidor();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password: senha });
  if (error) return { erro: "E-mail ou senha não conferem. Confira e tente de novo.", email };

  // Vai direto para a etapa que falta. A sessão nova ainda não está nos cookies
  // desta requisição, então o estado sai do usuário que o login devolveu.
  const temAutenticador = (data.user.factors ?? []).some(
    (fator) => fator.factor_type === "totp" && fator.status === "verified",
  );
  redirect(temAutenticador ? "/entrar/codigo" : "/mfa/cadastrar");
}

export async function confirmarCodigo(
  _anterior: EstadoDoFormulario,
  formData: FormData,
): Promise<EstadoDoFormulario> {
  const codigo = codigoDigitado(formData);
  if (!/^\d{6}$/.test(codigo)) return { erro: "O código tem 6 números." };

  const supabase = await criarClienteServidor();
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) return { erro: "Não foi possível conferir o código agora. Tente de novo." };
  if (data.totp.length === 0) redirect("/mfa/cadastrar");

  // Com mais de um autenticador cadastrado, o código vale para o aparelho que o gerou.
  for (const fator of data.totp) {
    const { error: erroDoCodigo } = await supabase.auth.mfa.challengeAndVerify({
      factorId: fator.id,
      code: codigo,
    });
    if (!erroDoCodigo) return irDepoisDoLogin();
  }
  return { erro: "Código não confere. Use o código que aparece agora no app autenticador." };
}

export type EstadoDoCadastro = EstadoDoFormulario & {
  fator?: { id: string; qrCode: string; segredo: string };
};

export async function gerarQrCode(
  _anterior: EstadoDoCadastro,
  formData: FormData,
): Promise<EstadoDoCadastro> {
  const nome = texto(formData, "nome") || "Celular";
  const supabase = await criarClienteServidor();

  // Tentativas de cadastro abandonadas deixam fatores não verificados; limpa antes.
  const { data: fatores } = await supabase.auth.mfa.listFactors();
  for (const fator of fatores?.all ?? []) {
    if (fator.status === "unverified") await supabase.auth.mfa.unenroll({ factorId: fator.id });
  }

  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: "totp",
    issuer: "Mammonita",
    friendlyName: nome,
  });
  if (error) {
    return {
      erro: error.message.includes("friendly name")
        ? "Já existe um autenticador com esse nome. Escolha outro."
        : "Não foi possível gerar o QR code agora. Tente de novo.",
    };
  }
  return { erro: null, fator: { id: data.id, qrCode: data.totp.qr_code, segredo: data.totp.secret } };
}

export async function ativarAutenticador(
  _anterior: EstadoDoFormulario,
  formData: FormData,
): Promise<EstadoDoFormulario> {
  const fatorId = texto(formData, "fator");
  const codigo = codigoDigitado(formData);
  if (!/^\d{6}$/.test(codigo)) return { erro: "O código tem 6 números." };

  const supabase = await criarClienteServidor();
  const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: fatorId, code: codigo });
  if (error) return { erro: "Código não confere. Use o código que aparece agora no app autenticador." };

  return irDepoisDoLogin();
}

export async function definirSenha(
  _anterior: EstadoDoFormulario,
  formData: FormData,
): Promise<EstadoDoFormulario> {
  const senha = String(formData.get("senha") ?? "");
  const confirmacao = String(formData.get("confirmacao") ?? "");
  if (senha.length < SENHA_MINIMA) return { erro: `A senha precisa de pelo menos ${SENHA_MINIMA} caracteres.` };
  if (senha !== confirmacao) return { erro: "As duas senhas não são iguais." };

  const supabase = await criarClienteServidor();
  const { error } = await supabase.auth.updateUser({ password: senha });
  if (error) {
    return {
      erro: error.code === "same_password"
        ? "Essa já é a sua senha. Escolha outra."
        : error.code === "reauthentication_needed"
          ? "Para trocar a senha, saia e entre de novo, e então tente outra vez."
          : "Não foi possível salvar a senha agora. Tente de novo.",
    };
  }

  // Depois do convite, a próxima etapa é cadastrar o autenticador.
  redirect(telaInicial(await estadoDaSessao(supabase)));
}
