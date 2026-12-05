import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { DB } from './types'

const KEY = 'acmk-db-v1'

export const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined
export const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as
  | string
  | undefined

export const supabase: SupabaseClient | null =
  supabaseUrl && supabaseAnonKey
    ? createClient(supabaseUrl, supabaseAnonKey)
    : null

export const isSupabaseConfigured = Boolean(supabase)

export const emptyDB: DB = {
  turmas: [],
  alunos: [],
  professores: [],
  presencas: [],
  mensalidades: [],
  exames: [],
  convocacoes: [],
}

/**
 * Migração da numeração dos kyus (nova ordem confirmada):
 * 8º Branca, 7º Branca ponta amarela, 6º Amarela, 5º Vermelha, 4º Laranja,
 * 3º Verde, 2º Roxa, 1º Marrom (único Kyu de faixa marrom), Dan Preta.
 * A renumeração é guiada pela FAIXA, não só pelo kyu: os valores antigos e
 * novos se sobrepõem (ex.: '8º Kyu' era Amarela e agora é Branca), então
 * mapear só pelo kyu deslocaria os registros a cada carga. Com a faixa como
 * referência, rodar a migração de novo não muda nada (idempotente).
 * Registros antigos: 10º→8º, 9º→7º, 8º→6º, 7º→5º, 6º→4º, 5º→3º, 4º→2º,
 * 3º/2º Marrom→1º Marrom; '1º Kyu' Marrom e 'Dan' já estão certos.
 */
export const normalizarKyu = (kyu: string, faixa?: string): string => {
  switch (`${kyu}|${faixa ?? ''}`) {
    case '10º Kyu|Branca':
      return '8º Kyu'
    case '9º Kyu|Branca ponta amarela':
      return '7º Kyu'
    case '8º Kyu|Amarela':
      return '6º Kyu'
    case '7º Kyu|Vermelha':
      return '5º Kyu'
    case '6º Kyu|Laranja':
      return '4º Kyu'
    case '5º Kyu|Verde':
      return '3º Kyu'
    case '4º Kyu|Roxa':
      return '2º Kyu'
    case '3º Kyu|Marrom':
    case '2º Kyu|Marrom':
      return '1º Kyu'
    default:
      return kyu
  }
}

/** Compatibilidade: antiga migração só do marrom (3º/2º→1º). */
export const normalizarKyuMarrom = (kyu: string): string =>
  normalizarKyu(kyu, 'Marrom')

const normalizarGraduacoes = (gs: unknown) =>
  Array.isArray(gs)
    ? gs.map((g: { kyu?: string; faixa?: string }) => ({
        ...g,
        kyu: g.kyu ? normalizarKyu(g.kyu, g.faixa) : g.kyu,
      }))
    : gs

export function loadLocal(): DB {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return emptyDB
    const parsed = JSON.parse(raw) as DB
    const db: DB = { ...emptyDB, ...parsed }
    // Migra dados locais da numeração antiga para a nova (guiada pela faixa).
    db.alunos = (db.alunos ?? []).map((a) => ({
      ...a,
      kyuAtual: normalizarKyu(a.kyuAtual, a.faixaAtual),
      graduacoes: normalizarGraduacoes(a.graduacoes) as typeof a.graduacoes,
    }))
    db.professores = (db.professores ?? []).map((p) => ({
      ...p,
      kyuAtual: normalizarKyu(p.kyuAtual, p.faixaAtual),
      graduacoes: normalizarGraduacoes(p.graduacoes) as typeof p.graduacoes,
    }))
    db.exames = (db.exames ?? []).map((e) => ({
      ...e,
      kyu: normalizarKyu(e.kyu, e.faixa),
    }))
    db.convocacoes = (db.convocacoes ?? []).map((c) => ({
      ...c,
      kyu: normalizarKyu(c.kyu, c.faixa),
    }))
    return db
  } catch {
    return emptyDB
  }
}

export function saveLocal(db: DB) {
  localStorage.setItem(KEY, JSON.stringify(db))
}

/** Gera id único. */
export const uid = () =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`

export const hojeISO = () => new Date().toISOString().slice(0, 10)

export const competenciaAtual = () => new Date().toISOString().slice(0, 7)

export const formatarBRL = (v: number) =>
  v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

export const somenteDigitos = (s: string) => s.replace(/\D/g, '')

export const mascaraCPF = (v: string) => {
  const d = somenteDigitos(v).slice(0, 11)
  return d
    .replace(/(\d{3})(\d)/, '$1.$2')
    .replace(/(\d{3})(\d)/, '$1.$2')
    .replace(/(\d{3})(\d{1,2})$/, '$1-$2')
}

export const mascaraRG = (v: string) => {
  const d = somenteDigitos(v).slice(0, 9)
  return d.replace(/(\d{2})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2')
}

export const mascaraTelefone = (v: string) => {
  const d = somenteDigitos(v).slice(0, 11)
  if (d.length <= 10)
    return d.replace(/(\d{2})(\d)/, '($1) $2').replace(/(\d{4})(\d)/, '$1-$2')
  return d
    .replace(/(\d{2})(\d)/, '($1) $2')
    .replace(/(\d{5})(\d)/, '$1-$2')
}

export const waLink = (telefone: string, mensagem: string) => {
  const numero = somenteDigitos(telefone)
  const numeroComDDI = numero.length <= 11 ? `55${numero}` : numero
  return `https://wa.me/${numeroComDDI}?text=${encodeURIComponent(mensagem)}`
}

export const mailtoLink = (email: string, assunto: string, corpo: string) =>
  `mailto:${email}?subject=${encodeURIComponent(assunto)}&body=${encodeURIComponent(corpo)}`

export const fileToDataUrl = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.onerror = reject
    r.readAsDataURL(file)
  })

/**
 * Sincronização opcional com Supabase.
 * O app é local-first: tudo funciona em localStorage. Quando o Supabase
 * está configurado, esta função espelha as tabelas principais para o banco
 * (upsert por id). Se falhar (sem rede / RLS), o app continua local.
 * A restauração completa a partir do Supabase é feita em `syncFromSupabase`
 * na primeira carga, quando houver dados remotos e o local estiver vazio.
 */
export async function syncToSupabase(db: DB) {
  if (!supabase) return
  try {
    const upsert = async (table: string, rows: unknown[]) => {
      if (!rows.length) return
      await supabase.from(table).upsert(rows as never[])
    }
    await upsert(
      'turmas',
      db.turmas.map((t) => ({
        id: t.id,
        nome: t.nome,
        dias: t.dias,
        horario_inicio: t.horarioInicio,
        horario_fim: t.horarioFim,
        sensei: t.sensei,
        capacidade: t.capacidade,
      })),
    )
    await upsert(
      'alunos',
      db.alunos.map((a) => ({
        id: a.id,
        nome: a.nome,
        data_nascimento: a.dataNascimento || null,
        telefone: a.telefone,
        whatsapp: a.whatsapp,
        email: a.email,
        endereco: a.endereco,
        cidade: a.cidade,
        cep: a.cep,
        cpf_numero: a.cpfNumero,
        rg_numero: a.rgNumero,
        turma_id: a.turmaId || null,
        kyu_atual: a.kyuAtual,
        faixa_atual: a.faixaAtual,
        data_graduacao_atual: a.dataGraduacaoAtual || null,
        mensalidade_valor: a.mensalidadeValor,
        ativo: a.ativo,
        foto_data_url: a.fotoDataUrl ?? null,
        graduacoes: a.graduacoes,
        responsavel1: a.responsavel1,
        responsavel2: a.responsavel2,
      })),
    )
    await upsert(
      'professores',
      db.professores.map((p) => ({
        id: p.id,
        nome: p.nome,
        telefone: p.telefone,
        whatsapp: p.whatsapp,
        email: p.email,
        kyu_atual: p.kyuAtual,
        faixa_atual: p.faixaAtual,
        data_graduacao_atual: p.dataGraduacaoAtual || null,
        graduacoes: p.graduacoes,
        papel: p.papel,
        ativo: p.ativo,
      })),
    )
    await upsert(
      'mensalidades',
      db.mensalidades.map((m) => ({
        id: m.id,
        aluno_id: m.alunoId,
        competencia: m.competencia,
        valor: m.valor,
        vencimento: m.vencimento,
        status: m.status,
        pago_em: m.pagoEm ?? null,
      })),
    )
  } catch {
    // Falha de sync não bloqueia o uso local.
  }
}
