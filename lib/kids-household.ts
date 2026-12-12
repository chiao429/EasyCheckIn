// 兒童名單「同戶」判斷與「待聯繫」代表人挑選（純函式，不讀 Google）
//
// 待聯繫（尚未報到、未標記不會出席、尚未聯繫）的孩子裡，同一戶只需要聯絡一次，
// 由年級最高的孩子代表（例如哥哥／妹妹都待聯繫時，只列哥哥）。
// 同戶的判斷與 /api/kids/manager/toggle-contact 標記已聯繫時連帶標記手足的規則一致：
// 手足序號互相對應、家長電話相同（至少 8 碼），或家長姓名相同且其中一方沒填電話。

const CN_DIGITS: Record<string, number> = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
};

function parseNumber(text: string): number | null {
  const arabic = text.match(/\d+/);
  if (arabic) return Number(arabic[0]);
  const cn = text.match(/十[一二]?|[一二三四五六七八九]/);
  if (!cn) return null;
  const s = cn[0];
  if (s.startsWith('十')) return 10 + (s.length > 1 ? CN_DIGITS[s[1]] : 0);
  return CN_DIGITS[s];
}

/**
 * 把年級文字換成可比較的數字，越大越高年級。
 * 支援：幼幼班/小班/中班/大班、小一/一年級/國小三年級/3、國一/國中二年級/七年級、高一。
 * 看不懂的年級回傳 -Infinity（排在最後）。
 */
export function gradeRank(grade: unknown): number {
  const g = String(grade ?? '').replace(/\s/g, '');
  if (!g) return -Infinity;
  if (g.includes('幼幼')) return -4;
  if (g.includes('小班')) return -3;
  if (g.includes('中班')) return -2;
  if (g.includes('大班')) return -1;
  if (/幼|托/.test(g)) return -2.5;
  const n = parseNumber(g);
  if (n === null) return -Infinity;
  if (/高中|高[一二三]/.test(g)) return 9 + n;
  if (/國中|國[一二三]|初中|初[一二三]/.test(g)) return n <= 3 ? 6 + n : n;
  return n;
}

export type KidsDivision = '幼兒園' | '國小' | '';

/** 依年級判斷學部：幼幼班～大班（含「幼」「托」）為幼兒園，其餘可辨識年級為國小；看不懂回傳 ''。 */
export function kidsDivision(grade: unknown): KidsDivision {
  const rank = gradeRank(grade);
  if (!Number.isFinite(rank)) return '';
  return rank < 0 ? '幼兒園' : '國小';
}

/** 國小、幼兒園分開點名時，兩位孩子能不能算同一戶；年級看不懂的一律視為同一部，不拆開。 */
export function sameKidsDivision(gradeA: unknown, gradeB: unknown): boolean {
  const a = kidsDivision(gradeA);
  const b = kidsDivision(gradeB);
  return !a || !b || a === b;
}

const digitsOf = (v: unknown) => String(v ?? '').replace(/\D/g, '').replace(/^0+/, '');

/**
 * 依整份兒童名單（不含標題列）算出每一列的戶號；同一戶的列會拿到相同的字串。
 * 空白列回傳 ''。家長姓名/電話若是合併儲存格（後面的列兩欄都空白），沿用上一列。
 * splitDivisions：國小與幼兒園分開點名時，同一家的幼兒園孩子另成一戶（戶號加上「-幼」）。
 */
export function assignKidsHouseholds(
  headerRow: unknown[],
  rows: unknown[][],
  opts: { splitDivisions?: boolean } = {},
): string[] {
  const header = headerRow.map((h) => String(h ?? '').trim());
  const gradeCol = header.indexOf('年級');
  let phoneCol = header.findIndex((h) => h.includes('家長') && h.includes('電話'));
  if (phoneCol === -1) phoneCol = header.findIndex((h, idx) => idx >= 6 && h.includes('電話'));
  const parentCol = header.findIndex((h) => h.includes('家長') && !h.includes('電話'));
  const siblingSerialCol = header.findIndex((h) => h === '手足序號');

  const hasKid = (row: unknown[]) => !!(String(row[4] ?? '').trim() || String(row[5] ?? '').trim());

  const phones: string[] = [];
  const parents: string[] = [];
  let lastPhone = '';
  let lastParent = '';
  rows.forEach((row) => {
    if (!hasKid(row)) {
      lastPhone = '';
      lastParent = '';
      phones.push('');
      parents.push('');
      return;
    }
    let phone = phoneCol === -1 ? '' : digitsOf(row[phoneCol]);
    let parent = parentCol === -1 ? '' : String(row[parentCol] ?? '').trim();
    if (!phone && !parent) {
      phone = lastPhone;
      parent = lastParent;
    }
    lastPhone = phone;
    lastParent = parent;
    phones.push(phone);
    parents.push(parent);
  });

  // union-find
  const parentOf = rows.map((_, i) => i);
  const find = (i: number): number => {
    while (parentOf[i] !== i) {
      parentOf[i] = parentOf[parentOf[i]];
      i = parentOf[i];
    }
    return i;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parentOf[Math.max(ra, rb)] = Math.min(ra, rb);
  };

  const byPhone = new Map<string, number>();
  const bySerial = new Map<string, number>();
  const byParentNoPhone = new Map<string, number[]>();
  const byParentAll = new Map<string, number[]>();
  rows.forEach((row, i) => {
    if (!hasKid(row)) return;
    const phone = phones[i];
    if (phone.length >= 7) {
      const first = byPhone.get(phone);
      if (first === undefined) byPhone.set(phone, i);
      else union(first, i);
    }
    const serial = String(row[4] ?? '').trim();
    if (serial) bySerial.set(serial, i);
    const parent = parents[i];
    if (parent) {
      byParentAll.set(parent, [...(byParentAll.get(parent) ?? []), i]);
      if (!phone) byParentNoPhone.set(parent, [...(byParentNoPhone.get(parent) ?? []), i]);
    }
  });

  // 手足序號（可填多個，以頓號、逗號或空白分隔）
  if (siblingSerialCol !== -1) {
    rows.forEach((row, i) => {
      if (!hasKid(row)) return;
      String(row[siblingSerialCol] ?? '')
        .split(/[、,，;；\s]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .forEach((s) => {
          const j = bySerial.get(s);
          if (j !== undefined && j !== i) union(i, j);
        });
    });
  }

  // 家長姓名相同且其中一方沒填電話
  byParentNoPhone.forEach((noPhone, parent) => {
    const all = byParentAll.get(parent) ?? [];
    noPhone.forEach((i) => all.forEach((j) => union(i, j)));
  });

  return rows.map((row, i) => {
    if (!hasKid(row)) return '';
    const key = `H${find(i) + 2}`;
    return opts.splitDivisions && gradeCol !== -1 && kidsDivision(row[gradeCol]) === '幼兒園' ? `${key}-幼` : key;
  });
}

export interface ContactCandidate {
  戶號?: string;
  年級?: string;
}

/**
 * 在「待聯繫」名單裡，每戶挑一位代表（年級最高；同年級取名單中較前面的）。
 * 回傳 Map：被收起來的孩子 → 代表他聯繫的手足。代表本人不在 Map 裡。
 */
export function householdContactCovers<T extends ContactCandidate>(pool: T[]): Map<T, T> {
  const best = new Map<string, T>();
  for (const kid of pool) {
    const key = kid.戶號;
    if (!key) continue;
    const current = best.get(key);
    if (!current || gradeRank(kid.年級) > gradeRank(current.年級)) best.set(key, kid);
  }
  const covered = new Map<T, T>();
  for (const kid of pool) {
    const rep = kid.戶號 ? best.get(kid.戶號) : undefined;
    if (rep && rep !== kid) covered.set(kid, rep);
  }
  return covered;
}
