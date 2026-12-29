// Application-owned display copy for the suggestion list. No provider locale is modified.
type Copy = readonly [filter: string, all: string, sort: string, newest: string, oldest: string, byType: string, open: string, noOpenMatch: string, partial: string, outside: string];
const copies: Readonly<Record<string, Copy | undefined>> = {
  "de": [
    "Typ",
    "Alle Typen",
    "Sortieren",
    "Neueste zuerst",
    "Älteste zuerst",
    "Typ (A–Z)",
    "Offene KI-Vorschläge",
    "Keine passenden offenen Vorschläge.",
    "Filter und Sortierung gelten nur für geladene Vorschläge.",
    "Der geöffnete Vorschlag liegt außerhalb des Filters."
  ],
  "en": [
    "Type",
    "All types",
    "Sort",
    "Newest first",
    "Oldest first",
    "Type (A–Z)",
    "Open AI suggestions",
    "No matching open suggestions.",
    "Filtering and sorting apply only to loaded suggestions.",
    "The open suggestion is outside the filter."
  ],
  "es": [
    "Tipo",
    "Todos los tipos",
    "Ordenar",
    "Más recientes primero",
    "Más antiguos primero",
    "Tipo (A–Z)",
    "Sugerencias de IA abiertas",
    "No hay sugerencias abiertas que coincidan.",
    "El filtro y el orden solo se aplican a las sugerencias cargadas.",
    "La sugerencia abierta queda fuera del filtro."
  ],
  "fr": [
    "Type",
    "Tous les types",
    "Trier",
    "Plus récents d’abord",
    "Plus anciens d’abord",
    "Type (A–Z)",
    "Suggestions IA ouvertes",
    "Aucune suggestion ouverte correspondante.",
    "Le filtre et le tri concernent uniquement les suggestions chargées.",
    "La suggestion ouverte est hors du filtre."
  ],
  "id": [
    "Jenis",
    "Semua jenis",
    "Urutkan",
    "Terbaru dahulu",
    "Terlama dahulu",
    "Jenis (A–Z)",
    "Saran AI terbuka",
    "Tidak ada saran terbuka yang cocok.",
    "Filter dan urutan hanya berlaku untuk saran yang dimuat.",
    "Saran yang dibuka berada di luar filter."
  ],
  "ja": [
    "種類",
    "すべての種類",
    "並べ替え",
    "新しい順",
    "古い順",
    "種類順",
    "未処理のAI提案",
    "一致する未処理の提案はありません。",
    "絞り込みと並べ替えは読み込み済みの提案にのみ適用されます。",
    "開いている提案は絞り込みの対象外です。"
  ],
  "ko": [
    "유형",
    "모든 유형",
    "정렬",
    "최신순",
    "오래된순",
    "유형순",
    "미처리 AI 제안",
    "일치하는 미처리 제안이 없습니다.",
    "필터와 정렬은 불러온 제안에만 적용됩니다.",
    "열린 제안은 필터 범위 밖에 있습니다."
  ],
  "pt": [
    "Tipo",
    "Todos os tipos",
    "Ordenar",
    "Mais recentes primeiro",
    "Mais antigos primeiro",
    "Tipo (A–Z)",
    "Sugestões de IA abertas",
    "Nenhuma sugestão aberta correspondente.",
    "O filtro e a ordenação aplicam-se apenas às sugestões carregadas.",
    "A sugestão aberta está fora do filtro."
  ],
  "ru": [
    "Тип",
    "Все типы",
    "Сортировка",
    "Сначала новые",
    "Сначала старые",
    "По типу",
    "Открытые предложения ИИ",
    "Нет подходящих открытых предложений.",
    "Фильтрация и сортировка применяются только к загруженным предложениям.",
    "Открытое предложение не соответствует фильтру."
  ],
  "vi": [
    "Loại",
    "Tất cả loại",
    "Sắp xếp",
    "Mới nhất trước",
    "Cũ nhất trước",
    "Theo loại",
    "Đề xuất AI đang mở",
    "Không có đề xuất đang mở phù hợp.",
    "Bộ lọc và sắp xếp chỉ áp dụng cho đề xuất đã tải.",
    "Đề xuất đang mở nằm ngoài bộ lọc."
  ],
  "zh-cn": [
    "类型",
    "所有类型",
    "排序",
    "最新优先",
    "最早优先",
    "按类型",
    "待处理的 AI 建议",
    "没有匹配的待处理建议。",
    "筛选和排序仅适用于已加载的建议。",
    "当前打开的建议不在筛选范围内。"
  ],
  "zh-tw": [
    "類型",
    "所有類型",
    "排序",
    "最新優先",
    "最早優先",
    "依類型",
    "待處理的 AI 建議",
    "沒有符合的待處理建議。",
    "篩選和排序僅適用於已載入的建議。",
    "目前開啟的建議不在篩選範圍內。"
  ]
};
export function decisionListCopy(language: string): Copy {
  const key = language.toLowerCase();
  const normalized = key.startsWith('zh-tw') || key.startsWith('zh-hant') ? 'zh-tw' : key.startsWith('zh') ? 'zh-cn' : key.split('-')[0];
  return copies[normalized ?? ''] ?? copies.en!;
}
