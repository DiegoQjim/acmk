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
  campeonatos: [],
  etapasCampeonato: [],
  resultadosCampeonato: [],
  contasDiversas: [],
  usuariosRegistrados: [],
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
    // Converte ids antigos (não-UUID) para UUID, sem quebrar referências.
    normalizarIds(db)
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

/**
 * Exclusões pendentes (tombstones).
 * O syncToSupabase é upsert-only: sem isto, um registro excluído no app
 * continuaria no Supabase e o mergeDBs o traria de volta no próximo
 * download ("ressurreição"). Cada exclusão é registrada aqui (tabela +
 * id + quando) e reaplicada como DELETE a cada sincronização, até ser
 * podada depois de 30 dias — tempo de sobra para o DELETE ter chegado
 * ao banco e para os outros aparelhos baixarem o estado sem o registro.
 * Restaurar um backup limpa a fila (limparExclusoesPendentes), senão os
 * registros restaurados seriam apagados/filtrados pelos tombstones.
 */
const EXCLUSOES_KEY = `${KEY}-exclusoes-pendentes`
const EXCLUSAO_VALIDADE_MS = 30 * 24 * 60 * 60 * 1000

interface ExclusaoPendente {
  table: string
  id: string
  em: number
}

function carregarExclusoesPendentes(): ExclusaoPendente[] {
  try {
    const raw = localStorage.getItem(EXCLUSOES_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (e): e is ExclusaoPendente =>
        Boolean(e) &&
        typeof e === 'object' &&
        typeof (e as ExclusaoPendente).table === 'string' &&
        typeof (e as ExclusaoPendente).id === 'string' &&
        typeof (e as ExclusaoPendente).em === 'number',
    )
  } catch {
    return []
  }
}

function salvarExclusoesPendentes(fila: ExclusaoPendente[]) {
  try {
    localStorage.setItem(EXCLUSOES_KEY, JSON.stringify(fila))
  } catch {
    // Sem espaço/permissão no localStorage: a exclusão continua valendo
    // localmente; só não propaga para o Supabase.
  }
}

/** Registra exclusões para propagar ao Supabase (deduplicado por tabela+id). */
export function registrarExclusoes(table: string, ids: string[]) {
  if (!ids.length) return
  const fila = carregarExclusoesPendentes()
  const agora = Date.now()
  for (const id of ids) {
    if (!fila.some((e) => e.table === table && e.id === id)) {
      fila.push({ table, id, em: agora })
    }
  }
  salvarExclusoesPendentes(fila)
}

/** Limpa a fila de tombstones (usado ao restaurar um backup). */
export function limparExclusoesPendentes() {
  try {
    localStorage.removeItem(EXCLUSOES_KEY)
  } catch {
    // Idem salvarExclusoesPendentes: não bloqueia o uso local.
  }
}

/**
 * Backup dos dados (exportar/restaurar).
 * O Supabase, no plano gratuito, NÃO faz backup automático do banco — se
 * os dados forem apagados, só existe o que foi exportado. Por isso o app
 * baixa TODOS os dados (turmas, alunos, professores, presenças,
 * mensalidades, exames, convocações, campeonatos, contas e usuários) num
 * arquivo JSON, incluindo as fotos e os documentos, que ficam guardados
 * como base64 dentro do banco. Guardar esse arquivo num lugar seguro
 * (pendrive, Google Drive, e-mail) é o backup do sistema.
 * Restaurar lê o arquivo, valida e devolve os dados ao app — a
 * sincronização automática que já existe envia tudo de volta ao Supabase.
 * Limite honesto: a restauração recoloca os registros do backup (upsert
 * por id), mas NÃO apaga registros criados depois do backup.
 */
const BACKUP_APP = 'acmk'
const BACKUP_VERSAO = 1
const BACKUP_CHAVES = Object.keys(emptyDB) as (keyof DB)[]

export function criarBackupJSON(db: DB): string {
  return JSON.stringify(
    {
      app: BACKUP_APP,
      versao: BACKUP_VERSAO,
      geradoEm: new Date().toISOString(),
      dados: db,
    },
    null,
    2,
  )
}

export function nomeArquivoBackup(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `backup-${BACKUP_APP}-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.json`
}

export function baixarBackup(db: DB) {
  const blob = new Blob([criarBackupJSON(db)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = nomeArquivoBackup()
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

/** Lê um arquivo de backup e devolve o DB, ou null se não for um backup válido deste sistema. */
export function validarBackupJSON(texto: string): DB | null {
  try {
    const parsed = JSON.parse(texto) as unknown
    if (!parsed || typeof parsed !== 'object') return null
    const dados = (parsed as { dados?: unknown }).dados
    if (!dados || typeof dados !== 'object') return null
    const db: DB = { ...emptyDB }
    for (const chave of BACKUP_CHAVES) {
      const valor = (dados as Record<string, unknown>)[chave]
      if (!Array.isArray(valor)) return null
      ;(db as unknown as Record<string, unknown>)[chave] = valor
    }
    return db
  } catch {
    return null
  }
}

/** Gera id único no formato UUID — o Supabase usa id uuid, e ids no formato
 * antigo ("mabc123-xyz") eram rejeitados pelo Postgres, o que fazia o
 * syncToSupabase falhar em silêncio e os dados nunca chegarem ao banco. */
export const uid = (): string => {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  // Fallback UUID v4 manual (navegadores antigos).
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (id: string) => UUID_RE.test(id)

/**
 * Reescreve ids locais antigos (não-UUID) para UUIDs, mantendo todas as
 * referências consistentes (turmaId, alunoId, exameId). Sem isso, registros
 * criados antes da correção nunca conseguiriam ser salvos no Supabase.
 */
function normalizarIds(db: DB): DB {
  const mapa = new Map<string, string>()
  const novoId = (id: string) => {
    if (!id || isUuid(id)) return id
    if (!mapa.has(id)) mapa.set(id, uid())
    return mapa.get(id)!
  }
  if (mapa.size === 0 && [...db.turmas, ...db.alunos, ...db.professores, ...db.presencas, ...db.mensalidades, ...db.exames, ...db.convocacoes, ...db.campeonatos, ...db.etapasCampeonato, ...db.resultadosCampeonato, ...db.contasDiversas, ...db.usuariosRegistrados].every((r) => isUuid(r.id))) {
    // Caminho rápido: já está tudo em UUID; ainda assim normaliza parcelas.
    db.exames.forEach((e) => {
      e.parcelasDetalhe.forEach((p) => {
        p.id = novoId(p.id)
        p.exameId = novoId(p.exameId)
      })
    })
    return db
  }
  db.turmas.forEach((t) => { t.id = novoId(t.id) })
  db.alunos.forEach((a) => {
    a.id = novoId(a.id)
    a.turmaId = a.turmaId ? novoId(a.turmaId) : ''
    a.graduacoes.forEach((g) => { g.id = novoId(g.id) })
  })
  db.professores.forEach((p) => {
    p.id = novoId(p.id)
    p.graduacoes.forEach((g) => { g.id = novoId(g.id) })
  })
  db.presencas.forEach((p) => {
    p.id = novoId(p.id)
    p.turmaId = p.turmaId ? novoId(p.turmaId) : ''
    p.alunoId = novoId(p.alunoId)
  })
  db.mensalidades.forEach((m) => {
    m.id = novoId(m.id)
    m.alunoId = novoId(m.alunoId)
  })
  db.exames.forEach((e) => {
    const novoExameId = novoId(e.id)
    e.id = novoExameId
    e.alunoId = novoId(e.alunoId)
    e.parcelasDetalhe.forEach((p) => {
      p.id = novoId(p.id)
      p.exameId = novoExameId
    })
  })
  db.convocacoes.forEach((c) => {
    c.id = novoId(c.id)
    c.alunoId = novoId(c.alunoId)
  })
  db.campeonatos.forEach((c) => { c.id = novoId(c.id) })
  db.etapasCampeonato.forEach((e) => {
    e.id = novoId(e.id)
    e.campeonatoId = novoId(e.campeonatoId)
  })
  db.resultadosCampeonato.forEach((r) => {
    r.id = novoId(r.id)
    r.etapaId = novoId(r.etapaId)
    r.alunoId = novoId(r.alunoId)
  })
  db.contasDiversas.forEach((c) => { c.id = novoId(c.id) })
  db.usuariosRegistrados.forEach((u) => { u.id = novoId(u.id) })
  return db
}

/** True quando o banco local não tem nenhum registro. */
export const isDbVazio = (db: DB) =>
  !db.turmas.length &&
  !db.alunos.length &&
  !db.professores.length &&
  !db.presencas.length &&
  !db.mensalidades.length &&
  !db.exames.length &&
  !db.convocacoes.length &&
  !db.campeonatos.length &&
  !db.etapasCampeonato.length &&
  !db.resultadosCampeonato.length &&
  !db.contasDiversas.length &&
  !db.usuariosRegistrados.length

/** Mescla remoto no local sem apagar dados que só existem no local:
 * por coleção, se o local está vazio usa o remoto; senão mantém o local
 * e só acrescenta os registros remotos cujos ids não existem no local.
 * Registros com tombstone de exclusão (registrarExclusoes) são filtrados
 * dos DOIS lados: excluído aqui não volta pelo download do Supabase. */
export function mergeDBs(local: DB, remoto: DB): DB {
  const tombstones = carregarExclusoesPendentes()
  const idsExcluidos = (table: string) =>
    new Set(tombstones.filter((e) => e.table === table).map((e) => e.id))
  const mesclar = <T extends { id: string }>(table: string, a: T[], b: T[]): T[] => {
    const excluidos = idsExcluidos(table)
    const locais = a.filter((x) => !excluidos.has(x.id))
    const remotos = b.filter((x) => !excluidos.has(x.id))
    if (!locais.length) return remotos
    const ids = new Set(locais.map((x) => x.id))
    return [...locais, ...remotos.filter((x) => !ids.has(x.id))]
  }
  const parcelasExcluidas = idsExcluidos('parcelas_exame')
  return {
    turmas: mesclar('turmas', local.turmas, remoto.turmas),
    alunos: mesclar('alunos', local.alunos, remoto.alunos),
    professores: mesclar('professores', local.professores, remoto.professores),
    presencas: mesclar('presencas', local.presencas, remoto.presencas),
    mensalidades: mesclar('mensalidades', local.mensalidades, remoto.mensalidades),
    exames: mesclar('exames_faixa', local.exames, remoto.exames).map((e) => {
      const parcelasDetalhe = e.parcelasDetalhe.filter(
        (p) => !parcelasExcluidas.has(p.id),
      )
      return {
        ...e,
        parcelasDetalhe,
        // Só ajusta a contagem se algum tombstone tirou parcela da lista.
        parcelas:
          parcelasDetalhe.length !== e.parcelasDetalhe.length
            ? parcelasDetalhe.length
            : e.parcelas,
      }
    }),
    convocacoes: mesclar('convocacoes', local.convocacoes, remoto.convocacoes),
    campeonatos: mesclar('campeonatos', local.campeonatos, remoto.campeonatos),
    etapasCampeonato: mesclar('etapas_campeonato', local.etapasCampeonato, remoto.etapasCampeonato),
    resultadosCampeonato: mesclar('resultados_campeonato', local.resultadosCampeonato, remoto.resultadosCampeonato),
    contasDiversas: mesclar('contas_diversas', local.contasDiversas, remoto.contasDiversas),
    usuariosRegistrados: mesclar('usuarios_registrados', local.usuariosRegistrados, remoto.usuariosRegistrados),
  }
}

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
 * Sincronização com Supabase (upload).
 * O app é local-first: tudo funciona em localStorage. Quando o Supabase
 * está configurado, esta função espelha TODAS as tabelas para o banco
 * (upsert por id). Antes só turmas/alunos/professores/mensalidades eram
 * enviados — exames, parcelas, convocações e presenças nunca chegavam ao
 * banco e sumiam ao trocar de aparelho. Se falhar (sem rede / RLS), o app
 * continua local.
 */
export async function syncToSupabase(db: DB) {
  if (!supabase) return
  try {
    const upsert = async (table: string, rows: unknown[]) => {
      if (!rows.length) return
      const { error } = await supabase.from(table).upsert(rows as never[])
      if (error) throw error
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
        cpf_imagem_data_url: a.cpfImagemDataUrl ?? null,
        rg_imagem_data_url: a.rgImagemDataUrl ?? null,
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
    await upsert(
      'presencas',
      db.presencas.map((p) => ({
        id: p.id,
        turma_id: p.turmaId || null,
        aluno_id: p.alunoId,
        data: p.data,
        presente: p.presente,
      })),
    )
    await upsert(
      'exames_faixa',
      db.exames.map((e) => ({
        id: e.id,
        aluno_id: e.alunoId,
        kyu: e.kyu,
        faixa: e.faixa,
        data_exame: e.dataExame,
        valor_total: e.valorTotal,
        parcelas: e.parcelas,
        primeiro_vencimento: e.primeiroVencimento,
      })),
    )
    await upsert(
      'parcelas_exame',
      db.exames.flatMap((e) =>
        e.parcelasDetalhe.map((p) => ({
          id: p.id,
          exame_id: e.id,
          numero: p.numero,
          valor: p.valor,
          vencimento: p.vencimento,
          status: p.status,
          pago_em: p.pagoEm ?? null,
        })),
      ),
    )
    await upsert(
      'convocacoes',
      db.convocacoes.map((c) => ({
        id: c.id,
        aluno_id: c.alunoId,
        kyu: c.kyu,
        faixa: c.faixa,
        data: c.data,
        horario: c.horario,
        local: c.local,
        observacoes: c.observacoes,
        imagem_data_url: c.imagemDataUrl ?? null,
        imagem_nome: c.imagemNome ?? null,
        convite_enviado: c.conviteEnviado,
        data_envio_convite: c.dataEnvioConvite || null,
        status_confirmacao: c.statusConfirmacao,
        info_confirmacao: c.infoConfirmacao,
        data_confirmacao: c.dataConfirmacao || null,
      })),
    )
    // Campeonatos: Estadual e Brasileiro, com até 6 etapas por ano.
    await upsert(
      'campeonatos',
      db.campeonatos.map((c) => ({
        id: c.id,
        tipo: c.tipo,
        ano: c.ano,
      })),
    )
    await upsert(
      'etapas_campeonato',
      db.etapasCampeonato.map((e) => ({
        id: e.id,
        campeonato_id: e.campeonatoId,
        numero: e.numero,
        nome: e.nome,
        data: e.data || null,
        local: e.local,
      })),
    )
    await upsert(
      'resultados_campeonato',
      db.resultadosCampeonato.map((r) => ({
        id: r.id,
        etapa_id: r.etapaId,
        aluno_id: r.alunoId,
        categoria: r.categoria,
        colocacao: r.colocacao,
      })),
    )
    // Contas diversas do Financeiro (receitas e despesas fora de
    // mensalidade e exame de faixa).
    await upsert(
      'contas_diversas',
      db.contasDiversas.map((c) => ({
        id: c.id,
        descricao: c.descricao,
        tipo: c.tipo,
        valor: c.valor,
        vencimento: c.vencimento,
        status: c.status,
        pago_em: c.pagoEm ?? null,
        observacao: c.observacao ?? '',
      })),
    )
    // Registro local dos usuários de login criados na seção Usuários.
    // O login em si vive no Supabase Auth; aqui vai só o registro que
    // libera a entrada no app (além dos ADMIN_EMAILS).
    await upsert(
      'usuarios_registrados',
      db.usuariosRegistrados.map((u) => ({
        id: u.id,
        email: u.email,
        nome: u.nome,
        papel: u.papel,
        criado_em: u.criadoEm || null,
        criado_por: u.criadoPor,
      })),
    )
    // Histórico de graduações dos alunos na tabela própria (além do jsonb
    // guardado em alunos.graduacoes, que o download usa como prioridade).
    await upsert(
      'graduacoes',
      db.alunos.flatMap((a) =>
        (a.graduacoes ?? []).map((g) => ({
          id: g.id,
          aluno_id: a.id,
          kyu: g.kyu,
          faixa: g.faixa,
          data: g.data,
        })),
      ),
    )
    // Exclusões (tombstones): o upsert acima nunca apaga nada, então os
    // registros excluídos no app são apagados aqui, DEPOIS dos upserts.
    // Os tombstones ficam na fila reaplicando o DELETE a cada sync
    // (autocura contra ressurreição) e só são podados com mais de 30
    // dias — e só os da tabela cujo DELETE deu certo. Se um DELETE
    // falhar, o erro cai no catch abaixo e a fila fica intacta para a
    // próxima sincronização tentar de novo.
    const fila = carregarExclusoesPendentes()
    if (fila.length) {
      const porTabela = new Map<string, ExclusaoPendente[]>()
      for (const e of fila) {
        if (!porTabela.has(e.table)) porTabela.set(e.table, [])
        porTabela.get(e.table)!.push(e)
      }
      // Parcelas antes dos exames: FK de parcelas_exame -> exames_faixa.
      const tabelas = [...porTabela.keys()].sort((a, b) =>
        a === 'parcelas_exame' ? -1 : b === 'parcelas_exame' ? 1 : 0,
      )
      const limite = Date.now() - EXCLUSAO_VALIDADE_MS
      for (const table of tabelas) {
        const entradas = porTabela.get(table)!
        const { error } = await supabase
          .from(table)
          .delete()
          .in('id', entradas.map((e) => e.id))
        if (error) throw error
        // Poda só os tombstones vencidos DESTA tabela, relendo a fila
        // para não apagar exclusões registradas durante este sync.
        const vencidos = new Set(
          entradas.filter((e) => e.em < limite).map((e) => e.id),
        )
        if (vencidos.size) {
          salvarExclusoesPendentes(
            carregarExclusoesPendentes().filter(
              (e) => !(e.table === table && vencidos.has(e.id)),
            ),
          )
        }
      }
    }
  } catch (e) {
    // Falha de sync não bloqueia o uso local.
    console.warn('[ACMK] syncToSupabase falhou:', e)
  }
}

type Row = Record<string, unknown>
const str = (v: unknown, fb = '') => (typeof v === 'string' ? v : fb)
const num = (v: unknown, fb = 0) => (typeof v === 'number' ? v : fb)
const bool = (v: unknown, fb = false) => (typeof v === 'boolean' ? v : fb)
const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : [])

/**
 * Download do Supabase (a função que o comentário antigo prometia e não
 * existia). Busca todas as tabelas, converte snake_case para o formato do
 * app e devolve um DB completo — ou null se o Supabase não estiver
 * configurado ou se a leitura falhar (nunca apaga o local nesse caso).
 * Graduações: usa o jsonb de alunos/professores quando houver; senão usa
 * as linhas da tabela graduacoes agrupadas por aluno.
 */
export async function syncFromSupabase(): Promise<DB | null> {
  if (!supabase) return null
  try {
    const [turmas, alunos, professores, mensalidades, presencas, exames, parcelas, convocacoes, graduacoes, campeonatos, etapasCampeonato, resultadosCampeonato, contasDiversas, usuariosRegistrados] =
      await Promise.all([
        supabase.from('turmas').select('*'),
        supabase.from('alunos').select('*'),
        supabase.from('professores').select('*'),
        supabase.from('mensalidades').select('*'),
        supabase.from('presencas').select('*'),
        supabase.from('exames_faixa').select('*'),
        supabase.from('parcelas_exame').select('*'),
        supabase.from('convocacoes').select('*'),
        supabase.from('graduacoes').select('*'),
        supabase.from('campeonatos').select('*'),
        supabase.from('etapas_campeonato').select('*'),
        supabase.from('resultados_campeonato').select('*'),
        supabase.from('contas_diversas').select('*'),
        supabase.from('usuarios_registrados').select('*'),
      ])
    for (const r of [turmas, alunos, professores, mensalidades, presencas, exames, parcelas, convocacoes, graduacoes, campeonatos, etapasCampeonato, resultadosCampeonato, contasDiversas, usuariosRegistrados]) {
      if (r.error) throw r.error
    }
    const gradsPorAluno = new Map<string, Row[]>()
    for (const g of (graduacoes.data ?? []) as Row[]) {
      const k = str(g.aluno_id)
      if (!gradsPorAluno.has(k)) gradsPorAluno.set(k, [])
      gradsPorAluno.get(k)!.push(g)
    }
    const parcelasPorExame = new Map<string, Row[]>()
    for (const p of (parcelas.data ?? []) as Row[]) {
      const k = str(p.exame_id)
      if (!parcelasPorExame.has(k)) parcelasPorExame.set(k, [])
      parcelasPorExame.get(k)!.push(p)
    }
    const db: DB = {
      turmas: ((turmas.data ?? []) as Row[]).map((t) => ({
        id: str(t.id),
        nome: str(t.nome),
        dias: str(t.dias),
        horarioInicio: str(t.horario_inicio),
        horarioFim: str(t.horario_fim),
        sensei: str(t.sensei),
        capacidade: num(t.capacidade, 30),
      })),
      alunos: ((alunos.data ?? []) as Row[]).map((a) => {
        const jsonb = arr(a.graduacoes)
        const tabela = (gradsPorAluno.get(str(a.id)) ?? []).map((g) => ({
          id: str(g.id),
          kyu: str(g.kyu),
          faixa: str(g.faixa) as never,
          data: str(g.data),
        }))
        return {
          id: str(a.id),
          nome: str(a.nome),
          dataNascimento: str(a.data_nascimento),
          telefone: str(a.telefone),
          whatsapp: str(a.whatsapp),
          email: str(a.email),
          endereco: str(a.endereco),
          cidade: str(a.cidade),
          cep: str(a.cep),
          cpfNumero: str(a.cpf_numero),
          rgNumero: str(a.rg_numero),
          fotoDataUrl: (a.foto_data_url as string) || undefined,
          cpfImagemDataUrl: (a.cpf_imagem_data_url as string) || undefined,
          rgImagemDataUrl: (a.rg_imagem_data_url as string) || undefined,
          turmaId: str(a.turma_id),
          kyuAtual: str(a.kyu_atual, '8º Kyu'),
          faixaAtual: str(a.faixa_atual, 'Branca') as never,
          dataGraduacaoAtual: str(a.data_graduacao_atual),
          graduacoes: (jsonb.length ? jsonb : tabela) as never,
          responsavel1: (a.responsavel1 as never) ?? { nome: '', parentesco: '', telefone: '', whatsapp: '', email: '' },
          responsavel2: (a.responsavel2 as never) ?? { nome: '', parentesco: '', telefone: '', whatsapp: '', email: '' },
          mensalidadeValor: num(a.mensalidade_valor, 150),
          ativo: bool(a.ativo, true),
          criadoEm: str(a.created_at, hojeISO()),
        }
      }),
      professores: ((professores.data ?? []) as Row[]).map((p) => ({
        id: str(p.id),
        nome: str(p.nome),
        telefone: str(p.telefone),
        whatsapp: str(p.whatsapp),
        email: str(p.email),
        kyuAtual: str(p.kyu_atual, '8º Kyu'),
        faixaAtual: str(p.faixa_atual, 'Branca') as never,
        dataGraduacaoAtual: str(p.data_graduacao_atual),
        graduacoes: arr(p.graduacoes) as never,
        papel: (str(p.papel, 'Professor') === 'Estagiário' ? 'Estagiário' : 'Professor') as never,
        ativo: bool(p.ativo, true),
        criadoEm: str(p.created_at, hojeISO()),
      })),
      presencas: ((presencas.data ?? []) as Row[]).map((p) => ({
        id: str(p.id),
        turmaId: str(p.turma_id),
        alunoId: str(p.aluno_id),
        data: str(p.data),
        presente: bool(p.presente, true),
      })),
      mensalidades: ((mensalidades.data ?? []) as Row[]).map((m) => ({
        id: str(m.id),
        alunoId: str(m.aluno_id),
        competencia: str(m.competencia),
        valor: num(m.valor),
        vencimento: str(m.vencimento),
        status: str(m.status, 'pendente') as never,
        pagoEm: (m.pago_em as string) || undefined,
      })),
      exames: ((exames.data ?? []) as Row[]).map((e) => ({
        id: str(e.id),
        alunoId: str(e.aluno_id),
        kyu: str(e.kyu),
        faixa: str(e.faixa) as never,
        dataExame: str(e.data_exame),
        valorTotal: num(e.valor_total),
        parcelas: num(e.parcelas, 1),
        primeiroVencimento: str(e.primeiro_vencimento),
        parcelasDetalhe: ((parcelasPorExame.get(str(e.id)) ?? [])
          .sort((x, y) => num(x.numero) - num(y.numero))
          .map((p) => ({
            id: str(p.id),
            exameId: str(e.id),
            numero: num(p.numero),
            valor: num(p.valor),
            vencimento: str(p.vencimento),
            status: str(p.status, 'pendente') as never,
            pagoEm: (p.pago_em as string) || undefined,
          })) ) as never,
        criadoEm: str(e.created_at, hojeISO()),
      })),
      convocacoes: ((convocacoes.data ?? []) as Row[]).map((c) => ({
        id: str(c.id),
        alunoId: str(c.aluno_id),
        kyu: str(c.kyu),
        faixa: str(c.faixa) as never,
        data: str(c.data),
        horario: str(c.horario),
        local: str(c.local, 'Dojo ACMK'),
        observacoes: str(c.observacoes),
        imagemDataUrl: (c.imagem_data_url as string) || undefined,
        imagemNome: (c.imagem_nome as string) || undefined,
        conviteEnviado: bool(c.convite_enviado),
        dataEnvioConvite: (c.data_envio_convite as string) || undefined,
        statusConfirmacao: str(c.status_confirmacao, 'aguardando') as never,
        infoConfirmacao: str(c.info_confirmacao),
        dataConfirmacao: (c.data_confirmacao as string) || undefined,
      })),
      campeonatos: ((campeonatos.data ?? []) as Row[]).map((c) => ({
        id: str(c.id),
        tipo: (str(c.tipo, 'Estadual') === 'Brasileiro' ? 'Brasileiro' : 'Estadual') as never,
        ano: num(c.ano, new Date().getFullYear()),
        criadoEm: str(c.created_at, hojeISO()),
      })),
      etapasCampeonato: ((etapasCampeonato.data ?? []) as Row[]).map((e) => ({
        id: str(e.id),
        campeonatoId: str(e.campeonato_id),
        numero: num(e.numero, 1),
        nome: str(e.nome),
        data: str(e.data),
        local: str(e.local),
        criadoEm: str(e.created_at, hojeISO()),
      })),
      resultadosCampeonato: ((resultadosCampeonato.data ?? []) as Row[]).map((r) => ({
        id: str(r.id),
        etapaId: str(r.etapa_id),
        alunoId: str(r.aluno_id),
        categoria: str(r.categoria),
        colocacao: num(r.colocacao, 1),
        criadoEm: str(r.created_at, hojeISO()),
      })),
      contasDiversas: ((contasDiversas.data ?? []) as Row[]).map((c) => ({
        id: str(c.id),
        descricao: str(c.descricao),
        tipo: (str(c.tipo, 'despesa') === 'receita' ? 'receita' : 'despesa') as never,
        valor: num(c.valor),
        vencimento: str(c.vencimento),
        status: (str(c.status, 'pendente') === 'pago' ? 'pago' : 'pendente') as never,
        pagoEm: (c.pago_em as string) || undefined,
        observacao: str(c.observacao) || undefined,
      })),
      usuariosRegistrados: ((usuariosRegistrados.data ?? []) as Row[]).map((u) => ({
        id: str(u.id),
        email: str(u.email),
        nome: str(u.nome),
        papel: (str(u.papel, 'Administrador') === 'Usuário comum' ? 'Usuário comum' : 'Administrador') as never,
        criadoEm: str(u.criado_em),
        criadoPor: str(u.criado_por),
      })),
    }
    // Aplica as mesmas normalizações do local (kyu + ids).
    normalizarIds(db)
    db.alunos.forEach((a) => {
      a.kyuAtual = normalizarKyu(a.kyuAtual, a.faixaAtual)
      a.graduacoes = normalizarGraduacoes(a.graduacoes) as typeof a.graduacoes
    })
    db.professores.forEach((p) => {
      p.kyuAtual = normalizarKyu(p.kyuAtual, p.faixaAtual)
      p.graduacoes = normalizarGraduacoes(p.graduacoes) as typeof p.graduacoes
    })
    db.exames.forEach((e) => { e.kyu = normalizarKyu(e.kyu, e.faixa) })
    db.convocacoes.forEach((c) => { c.kyu = normalizarKyu(c.kyu, c.faixa) })
    return db
  } catch (e) {
    console.warn('[ACMK] syncFromSupabase falhou:', e)
    return null
  }
}

/* ============ USUÁRIOS DE LOGIN (seção Usuários) ============ */

/** Client Supabase isolado, só para criar novos usuários (signUp).
 * Usa armazenamento apenas em memória e não persiste sessão: a criação
 * de um usuário NUNCA troca nem encerra a sessão do administrador logado.
 * NUNCA use o client principal nem a service_role key no frontend. */
let signupClient: SupabaseClient | null = null
export function getSignupClient(): SupabaseClient | null {
  if (!supabaseUrl || !supabaseAnonKey) return null
  if (!signupClient) {
    const memoria = new Map<string, string>()
    signupClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        storage: {
          getItem: (k: string) => memoria.get(k) ?? null,
          setItem: (k: string, v: string) => {
            memoria.set(k, v)
          },
          removeItem: (k: string) => {
            memoria.delete(k)
          },
        },
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    })
  }
  return signupClient
}

export interface ResultadoCriacaoUsuario {
  ok: boolean
  /** true quando o novo usuário já pode entrar (sem confirmar e-mail). */
  jaPodeEntrar: boolean
  erro?: string
}

/** Cria um usuário de login no Supabase Auth, com nome e papel guardados
 * em user_metadata. Não mexe na sessão do administrador logado. */
export async function criarUsuarioAuth(
  nome: string,
  email: string,
  senha: string,
  papel: 'Administrador' | 'Usuário comum',
): Promise<ResultadoCriacaoUsuario> {
  const client = getSignupClient()
  if (!client)
    return { ok: false, jaPodeEntrar: false, erro: 'Supabase não configurado neste aparelho.' }
  const { data, error } = await client.auth.signUp({
    email,
    password: senha,
    options: { data: { nome, papel } },
  })
  if (error) {
    const msg = error.message
    if (/already registered/i.test(msg))
      return { ok: false, jaPodeEntrar: false, erro: 'Este e-mail já está cadastrado.' }
    if (/at least 6|6 characters/i.test(msg))
      return { ok: false, jaPodeEntrar: false, erro: 'A senha precisa ter no mínimo 6 caracteres.' }
    if (/invalid.*email|email.*invalid/i.test(msg))
      return { ok: false, jaPodeEntrar: false, erro: 'E-mail inválido.' }
    return { ok: false, jaPodeEntrar: false, erro: `Não foi possível criar o usuário: ${msg}` }
  }
  // Proteção do Supabase contra enumeração de e-mails: quando a confirmação
  // por e-mail está ligada e o e-mail já existe, o signUp devolve um
  // usuário sem identidades em vez de erro.
  if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0)
    return { ok: false, jaPodeEntrar: false, erro: 'Este e-mail já está cadastrado.' }
  // Com sessão na resposta, o usuário já pode entrar; sem sessão, o
  // Supabase exigiu confirmação por e-mail antes do primeiro acesso.
  return { ok: true, jaPodeEntrar: Boolean(data.session) }
}

/** Envia o e-mail de redefinição de senha do Supabase para o usuário.
 * O usuário abre o link recebido para recuperar o acesso. */
export async function enviarRedefinicaoSenha(
  email: string,
): Promise<{ ok: boolean; erro?: string }> {
  if (!supabase)
    return { ok: false, erro: 'Supabase não configurado neste aparelho.' }
  const { error } = await supabase.auth.resetPasswordForEmail(email)
  if (error)
    return { ok: false, erro: `Não foi possível enviar o e-mail: ${error.message}` }
  return { ok: true }
}
