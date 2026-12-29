const labels = {
  de: ['Wirksame Einstellungen', 'Datenbereiche', 'Zeitplanung'],
  en: ['Effective settings', 'Data areas', 'Scheduling'],
  'zh-CN': ['生效设置', '数据区域', '日程安排'],
  'zh-TW': ['生效設定', '資料區域', '排程'],
  ja: ['有効な設定', 'データ領域', 'スケジュール'],
  es: ['Configuración efectiva', 'Áreas de datos', 'Programación'],
  pt: ['Configurações efetivas', 'Áreas de dados', 'Agendamento'],
  fr: ['Paramètres effectifs', 'Espaces de données', 'Planification'],
  vi: ['Cài đặt có hiệu lực', 'Vùng dữ liệu', 'Lập lịch'],
  id: ['Pengaturan yang berlaku', 'Area data', 'Penjadwalan'],
  ko: ['적용 중인 설정', '데이터 영역', '일정 관리'],
  ru: ['Действующие настройки', 'Области данных', 'Расписание'],
} as const;

const summaries = {
  de: [
    'Konten, Kontakte und Aufgaben',
    'Automatisierungen und Fachchats',
    'Aktive Regeln und Zuständigkeiten',
  ],
  en: [
    'Accounts, contacts and tasks',
    'Automations and specialist chats',
    'Active rules and responsibilities',
  ],
  'zh-CN': ['账户、联系人和任务', '自动化与专业对话', '生效规则与职责'],
  'zh-TW': ['帳戶、聯絡人和工作', '自動化與專業對話', '生效規則與職責'],
  ja: [
    'アカウント、連絡先、タスク',
    '自動化と専門チャット',
    '有効なルールと担当',
  ],
  es: [
    'Cuentas, contactos y tareas',
    'Automatizaciones y chats especializados',
    'Reglas activas y responsables',
  ],
  pt: [
    'Contas, contatos e tarefas',
    'Automações e chats especializados',
    'Regras ativas e responsáveis',
  ],
  fr: [
    'Comptes, contacts et tâches',
    'Automatisations et discussions spécialisées',
    'Règles actives et responsabilités',
  ],
  vi: [
    'Tài khoản, liên hệ và nhiệm vụ',
    'Tự động hóa và trò chuyện chuyên môn',
    'Quy tắc đang áp dụng và trách nhiệm',
  ],
  id: [
    'Akun, kontak, dan tugas',
    'Otomatisasi dan obrolan khusus',
    'Aturan aktif dan tanggung jawab',
  ],
  ko: ['계정, 연락처 및 작업', '자동화 및 전문 채팅', '활성 규칙과 담당자'],
  ru: [
    'Аккаунты, контакты и задачи',
    'Автоматизация и профильные чаты',
    'Действующие правила и обязанности',
  ],
} satisfies Record<keyof typeof labels, [string, string, string]>;

export function officeSettingsEntry(language: string) {
  const [base] = language.split('-');
  const key =
    language === 'zh-TW'
      ? 'zh-TW'
      : base === 'zh'
        ? 'zh-CN'
        : Object.hasOwn(labels, base)
          ? (base as keyof typeof labels)
          : 'en';
  const [effective, data, schedules] = labels[key];
  const [profiles, flows, control] = summaries[key];
  return { effective, data, schedules, profiles, flows, control };
}
