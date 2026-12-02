/**
 * Datas e horas em America/Sao_Paulo sem biblioteca externa.
 *
 * Tudo que e gravado no banco usa epoch em SEGUNDOS (nao milissegundos), igual
 * ao `unixepoch()` do SQLite. `local_date`/`local_hour` saem daqui para o
 * heatmap nao precisar de GROUP BY com fuso.
 */

export function agoraSeg(): number {
  return Math.floor(Date.now() / 1000);
}

export interface PartesLocais {
  data: string; // YYYY-MM-DD
  hora: number; // 0..23
  minuto: number; // 0..59
}

export function partesLocais(epochSeg: number, tz: string): PartesLocais {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const p: Record<string, string> = {};
  for (const parte of fmt.formatToParts(new Date(epochSeg * 1000))) {
    p[parte.type] = parte.value;
  }
  return {
    data: `${p.year}-${p.month}-${p.day}`,
    hora: Number(p.hour),
    minuto: Number(p.minute),
  };
}

export function horaLocal(epochSeg: number, tz: string): string {
  const p = partesLocais(epochSeg, tz);
  return `${String(p.hora).padStart(2, "0")}:${String(p.minuto).padStart(2, "0")}`;
}

/** "09:00" -> minutos desde a meia-noite. */
export function slotEmMinutos(slot: string): number {
  const [h, m] = slot.split(":");
  return Number(h) * 60 + Number(m);
}

/** Dia da semana ISO: 1 = segunda ... 7 = domingo. */
export function diaDaSemana(epochSeg: number, tz: string): number {
  const [ano, mes, dia] = partesLocais(epochSeg, tz).data.split("-").map(Number);
  const js = new Date(Date.UTC(ano, mes - 1, dia)).getUTCDay(); // 0 = domingo
  return js === 0 ? 7 : js;
}

/** Segunda e domingo da semana ISO que contem `localDate` ("YYYY-MM-DD"). */
export function semanaLocal(localDate: string): { inicio: string; fim: string } {
  const [ano, mes, dia] = localDate.split("-").map(Number);
  const base = new Date(Date.UTC(ano, mes - 1, dia));
  const dow = base.getUTCDay(); // 0 = domingo
  const recuo = dow === 0 ? -6 : 1 - dow;
  const inicio = new Date(base);
  inicio.setUTCDate(base.getUTCDate() + recuo);
  const fim = new Date(inicio);
  fim.setUTCDate(inicio.getUTCDate() + 6);
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  return { inicio: iso(inicio), fim: iso(fim) };
}

/** Numero da semana ISO, para a chave do resumo semanal ('2026-W49'). */
export function semanaIso(localDate: string): string {
  const [ano, mes, dia] = localDate.split("-").map(Number);
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  const dow = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dow); // quinta da semana ISO
  const inicioAno = Date.UTC(d.getUTCFullYear(), 0, 1);
  const semana = Math.ceil(((d.getTime() - inicioAno) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(semana).padStart(2, "0")}`;
}

/** Quanto o fuso esta a frente de UTC naquele instante, em segundos. */
function deslocamento(epochSeg: number, tz: string): number {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const p: Record<string, string> = {};
  for (const parte of fmt.formatToParts(new Date(epochSeg * 1000))) {
    p[parte.type] = parte.value;
  }
  const comoUtc =
    Date.UTC(
      Number(p.year),
      Number(p.month) - 1,
      Number(p.day),
      Number(p.hour),
      Number(p.minute),
      Number(p.second)
    ) / 1000;
  return comoUtc - epochSeg;
}

/**
 * `data` + `slot` locais -> epoch em segundos.
 *
 * Usado pelo disparo manual do scheduler, para fingir que agora e outro
 * horario sem mexer no relogio da maquina. Duas passadas cobrem ate fuso com
 * mudanca de horario de verao (Sao Paulo nao tem mais, mas o helper nao assume).
 */
export function epochDoSlot(data: string, slot: string, tz: string): number {
  const [ano, mes, dia] = data.split("-").map(Number);
  const [h, m] = slot.split(":").map(Number);
  const alvo = Date.UTC(ano, mes - 1, dia, h, m, 0) / 1000;
  let t = alvo;
  for (let i = 0; i < 2; i++) {
    t = alvo - deslocamento(t, tz);
  }
  return t;
}
