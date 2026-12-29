const de = {
  title: 'Isolierte Sicherheitsprüfung',
  description:
    'Die Probe nutzt eine Sitzung im Arbeitsspeicher und temporäre Protokollziele. Die Ergebnisse beziehen sich auf diesen Testlauf.',
  run: 'Isolierte Prüfung starten',
  retry: 'Dieselbe Prüfung erneut abrufen',
  running: 'Isolierte Prüfung läuft …',
  loading: 'Prüfergebnis wird geladen …',
  unavailable: 'Prüfergebnis kann derzeit nicht abgerufen werden.',
  denied:
    'Die Prüfansicht ist für diese Sitzung nicht verfügbar. Anmeldung und Berechtigung für die Einstellungen prüfen.',
  runFailed: 'Die Prüfung konnte nicht bestätigt werden.',
  missing: 'Kein aktuelles Prüfergebnis vorhanden.',
  expired: 'Das Prüfergebnis ist abgelaufen.',
  unsupported:
    'Die Fassung des Prüfergebnisses ist unbekannt. Die Ansicht neu laden.',
  version: 'Fassung des Prüfverfahrens',
  started: 'Gestartet',
  completed: 'Abgeschlossen',
  validUntil: 'Abrufbar bis',
  expiry: 'Automatischer Ablauf der Testsitzung',
  technical: 'Technisches Testprotokoll',
  audit: 'Audit-Testprotokoll',
  retention: 'Aufbewahrung',
  recovery: 'Erkannter Schreibfehler und Wiederaufnahme',
  redaction: 'Maskierung',
  corrections: {
    unavailable:
      'Temporären Speicher und Zugriff des Anwendungsprozesses prüfen und die Probe erneut starten.',
    expiry:
      'Die Ablaufgrenze und das Entfernen abgelaufener Sitzungen im Sitzungsspeicher prüfen.',
    retention:
      'Aufbewahrungsfrist und Bereinigung der archivierten Segmente prüfen.',
    recovery:
      'Fehleranzeige, Schreibzugriff und Wiederanlauf des Testziels prüfen.',
    redaction: 'Die Maskierungsregeln mit synthetischen Testwerten prüfen.',
  },
  outcomes: {
    passed: 'Bestanden',
    failed: 'Fehlgeschlagen',
    unavailable: 'Nicht prüfbar',
  },
  operation: {
    title: 'Betriebsnachweis',
    pending: 'Offen',
    description:
      'Die folgenden Nachweise erfordern eine freigegebene Betriebsprüfung. Git-Stand, Umgebung, Prüfzeit und Ergebnis festhalten.',
    sessions: 'Anmeldung und Sitzungen',
    sessionsCheck:
      'Anmeldung und gegebenenfalls Rücksetzmail prüfen. Zwei Sitzungen über den vorgesehenen Proxy und Sitzungsspeicher öffnen. Ablauf, Kontosperre und Widerruf in der zweiten Sitzung prüfen.',
    logs: 'Protokollierung und Aufbewahrung',
    logsCheck:
      'Je konfiguriertem Ziel mit synthetischen Ereignissen prüfen, ob der Schreibausfall gemeldet wird, die Zustellung wieder anläuft und abgelaufene Einträge gelöscht werden.',
  },
};
const en: typeof de = {
  title: 'Isolated security check',
  description:
    'This check uses an in-memory session and temporary log destinations. Its results apply to this test run.',
  run: 'Run isolated check',
  retry: 'Retry the same check',
  running: 'Running isolated check…',
  loading: 'Loading check result…',
  unavailable: 'The check result is currently unavailable.',
  denied:
    'The proof view is unavailable for this session. Check the sign-in and the settings permission.',
  runFailed: 'The check could not be confirmed.',
  missing: 'No current check result is available.',
  expired: 'The check result has expired.',
  unsupported: 'The check result uses an unknown version. Reload the view.',
  version: 'Check procedure version',
  started: 'Started',
  completed: 'Completed',
  validUntil: 'Available until',
  expiry: 'Automatic test session expiration',
  technical: 'Technical test log',
  audit: 'Test audit log',
  retention: 'Retention',
  recovery: 'Write failure detection and recovery',
  redaction: 'Redaction',
  corrections: {
    unavailable:
      'Check temporary storage and application process access, then rerun the check.',
    expiry:
      'Check the expiry boundary and removal of expired sessions from the session store.',
    retention:
      'Check the retention period and the cleanup of archived segments.',
    recovery:
      'Check error reporting, write access and recovery at the test destination.',
    redaction: 'Check the redaction rules with synthetic values.',
  },
  outcomes: {
    passed: 'Passed',
    failed: 'Failed',
    unavailable: 'Unable to check',
  },
  operation: {
    title: 'Operational evidence',
    pending: 'Pending',
    description:
      'These checks require an authorized operational test. Record the Git revision, environment, test time and result.',
    sessions: 'Sign-in and sessions',
    sessionsCheck:
      'Check sign-in and the password reset email if enabled. Open two sessions through the intended proxy and session store. Check expiry, account disabling and revocation in the second session.',
    logs: 'Logging and retention',
    logsCheck:
      'Use synthetic events at each configured destination to verify write failure reporting, resumed delivery and deletion of expired entries.',
  },
};
const zh: typeof de = {
  title: '隔离安全检查',
  description: '此检查使用内存会话与临时日志目标。结果适用于本次测试。',
  run: '开始隔离检查',
  retry: '重试同一次检查',
  running: '正在进行隔离检查…',
  loading: '正在加载检查结果…',
  unavailable: '暂时无法获取检查结果。',
  denied: '当前会话无法查看检查证据。请检查登录状态和设置权限。',
  runFailed: '无法确认检查结果。',
  missing: '当前没有有效的检查结果。',
  expired: '检查结果已过期。',
  unsupported: '检查结果的版本未知。请重新加载页面。',
  version: '检查流程版本',
  started: '开始时间',
  completed: '完成时间',
  validUntil: '可查看至',
  expiry: '测试会话自动过期',
  technical: '技术测试日志',
  audit: '审计测试日志',
  retention: '保留策略',
  recovery: '写入失败检测与恢复',
  redaction: '敏感信息遮蔽',
  corrections: {
    unavailable: '检查临时存储及应用进程的访问权限，然后重新检查。',
    expiry: '检查过期边界以及会话存储是否移除过期会话。',
    retention: '检查保留期限以及归档日志分段的清理情况。',
    recovery: '检查测试目标的错误报告、写入权限与恢复情况。',
    redaction: '使用合成测试值验证遮蔽规则。',
  },
  outcomes: { passed: '通过', failed: '失败', unavailable: '无法验证' },
  operation: {
    title: '运行证据',
    pending: '待验证',
    description:
      '以下项目需要经过授权的运行测试。请记录 Git 修订版本、环境、测试时间和结果。',
    sessions: '登录和会话',
    sessionsCheck:
      '检查登录和已启用的密码重置邮件。通过预定代理和会话存储开启两个会话，检查第二个会话中的过期、账户停用及撤销。',
    logs: '日志和保留期限',
    logsCheck:
      '在每个已配置的目标使用合成事件，验证写入故障告警、恢复投递以及删除过期记录。',
  },
};

export function officeSecurityProofText(language: string) {
  return language.startsWith('de') ? de : language.startsWith('zh') ? zh : en;
}
