// 後台名單的前端即時搜尋：只在已載入的名單上過濾，不會多打 Google Sheets / 資料庫。
// 可搜尋序號、姓名、戶號、年級以及所有詳細欄位（電話、小隊、家長姓名…）。
// 多個關鍵字以空白分隔時，需全部符合（AND）。電話可帶或不帶 - / 空白。

export interface SearchableAttendee {
  序號?: string;
  姓名?: string;
  戶號?: string;
  年級?: string;
  詳細欄位?: Array<{ 標題: string; 值: string }>;
}

function collectFields(a: SearchableAttendee): string[] {
  const values = [a.序號, a.姓名, a.戶號, a.年級];
  for (const f of a.詳細欄位 || []) values.push(f.值);
  return values.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
}

export function matchesAttendeeQuery(a: SearchableAttendee, query: string): boolean {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;

  const fields = collectFields(a).map((v) => v.toLowerCase());
  const digitFields = fields.map((v) => v.replace(/\D/g, '')).filter(Boolean);

  return terms.every((term) => {
    if (fields.some((v) => v.includes(term))) return true;
    // 電話號碼：忽略 - / 空白 / 括號等符號比對
    const digits = term.replace(/\D/g, '');
    return digits.length >= 3 && digits.length === term.replace(/[\s\-()+.]/g, '').length
      ? digitFields.some((v) => v.includes(digits))
      : false;
  });
}

export function filterAttendees<T extends SearchableAttendee>(list: T[], query: string): T[] {
  if (!query.trim()) return list;
  return list.filter((a) => matchesAttendeeQuery(a, query));
}
