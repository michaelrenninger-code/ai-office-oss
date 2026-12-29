const lines = {
  name: [
    'Wie soll dieser Entwurf heißen?',
    'What should this draft be called?',
    '草稿应该叫什么？',
  ],
  time: [
    'Zu welcher Uhrzeit soll der Zeitplan gelten?',
    'What time should the schedule use?',
    '计划使用什么时间？',
  ],
  logic: [
    'Müssen alle Bedingungen oder mindestens eine zutreffen?',
    'Must all conditions match or just one?',
    '是否需要满足全部条件，还是至少一个条件？',
  ],
  result: [
    'Welche Ausgabe soll der Entwurf vorbereiten?',
    'Which output should the draft prepare?',
    '草稿应准备什么输出？',
  ],
  agent: [
    'Welcher verfügbare Agent soll diesen Schritt bearbeiten?',
    'Which available agent should handle this step?',
    '哪个可用智能体应处理此步骤？',
  ],
  days: [
    'Wie viele Tage soll dieser Schritt warten?',
    'How many days should this step wait?',
    '此步骤应等待多少天？',
  ],
  test: [
    'Soll diese Fassung mit ihren Abhängigkeiten geprüft werden?',
    'Check this version and its dependencies?',
    '是否检查此版本及其依赖项？',
  ],
  any: [
    'Eine einzelne passende Bedingung genügt. Dadurch können mehr Treffer entstehen.',
    'One matching condition is enough. This can include more records.',
    '只需满足一个条件，可能包含更多记录。',
  ],
  every: [
    'Nur Einträge, die alle Bedingungen erfüllen, kommen infrage.',
    'Only records matching every condition qualify.',
    '仅包含满足所有条件的记录。',
  ],
  timing: [
    'Ändert nur den geplanten Zeitpunkt. Es wird kein Start eingerichtet.',
    'Only the planned time changes. No trigger is registered.',
    '仅更改计划时间，不会注册触发器。',
  ],
  output: [
    'Das bisherige Ausgabeziel wird ersetzt. Keine Ausführung und kein Versand.',
    'Replaces the previous output. Nothing runs or is sent.',
    '替换原来的输出目标。不会运行或发送。',
  ],
  model: [
    'Die Zuordnung ändert sich nur für diesen Schritt. Modell und Werkzeuge bleiben zu prüfen.',
    'Only this step is reassigned. Model and tools still require review.',
    '仅重新分配此步骤。仍需检查模型和工具。',
  ],
  stale: [
    'Die Prüffassung hat sich geändert. Bitte neu öffnen und prüfen.',
    'The version under review has changed. Reopen and check again.',
    '待检查的版本已变更，请重新打开并检查。',
  ],

  local: [
    'Lokale Führung ohne KI. Nur der Entwurf ändert sich. Speichern und Start bleiben getrennt.',
    'Local guidance without AI. Only the draft changes. Saving and starting are separate.',
    '本地引导不使用 AI。仅修改草稿，保存和启动需另行操作。',
  ],
  audit: [
    'Der Auditor prüft nur. Du entscheidest über Korrekturen am Entwurf.',
    'The auditor only checks. You decide which draft corrections to accept.',
    '审核员仅检查。草稿修正由你决定。',
  ],
  guide: ['Schritt für Schritt', 'Step by step', '逐步操作'],
  overview: ['Übersicht', 'Overview', '概览'],
  back: ['Zurück', 'Back', '上一步'],
  next: ['Weiter', 'Next', '下一步'],
  cancel: ['Abbrechen', 'Cancel', '取消'],
  cancelled: [
    'Auswahl verworfen. Entwurf unverändert.',
    'Selection discarded. Draft unchanged.',
    '已放弃选择，草稿未更改。',
  ],
  edit: ['Ändern', 'Edit', '修改'],
  confirm: ['Bestätigen', 'Confirm', '确认'],
  reject: ['Ablehnen', 'Reject', '拒绝'],
  details: ['Details prüfen', 'Inspect details', '查看详情'],
  all: ['Alle anzeigen', 'Show all', '显示全部'],
  only: ['Nur offene', 'Show pending', '仅显示待处理项'],
  open: ['Offen', 'Pending', '待处理'],
  question: [
    'Welcher Wert soll für „{field}“ gelten?',
    'Which value should apply to “{field}”?',
    '“{field}”应使用哪个值？',
  ],
  fixed: [
    'Stimmt diese Angabe für „{field}“?',
    'Is this correct for “{field}”?',
    '“{field}”的内容是否正确？',
  ],
  correct: [
    'Ändere diese Angabe bei Bedarf im Ausgangsentwurf und prüfe erneut.',
    'If needed, edit this in the original draft and check again.',
    '如需修改，请在原草稿中编辑并重新检查。',
  ],
  downstream: ['Danach erneut prüfen', 'Then recheck', '随后重新检查'],
  type: ['Antwort eingeben', 'Type answer', '输入答案'],
  choose: ['Auswahl anzeigen', 'Show choices', '显示选项'],
  invalid: [
    'Bitte einen angebotenen Wert wählen.',
    'Choose an available value.',
    '请选择可用值。',
  ],
  changed: ['Änderungen am Entwurf', 'Draft changes', '草稿更改'],
  same: [
    'Keine Feldänderungen ausgewählt.',
    'No field changes selected.',
    '未选择字段更改。',
  ],

  unknown: ['Bisheriger Wert unbekannt', 'Previous value unknown', '原值未知'],
  before: ['Bisher', 'Before', '之前'],
  after: ['Gewählt', 'Selected', '已选'],
  extra: ['Zusatzauftrag', 'Additional request', '补充要求'],
  note: [
    'Nur als Text im Entwurf und ggf. im letzten Agentenschritt. Filter, Rechte und Aktionen ändern sich dadurch nicht.',
    'Text only in the draft and last agent step, if present. Filters, permissions and actions stay unchanged.',
    '仅作为草稿和最后一个智能体步骤的文字。筛选、权限和操作不变。',
  ],
  verifyNote: [
    'Der Zusatz wird nur mit der Auswahl abgeglichen.',
    'The request is only checked against the selection.',
    '补充要求仅用于核对选择。',
  ],
  reset: [
    'Zusatz geändert. Antworten erneut bestätigen.',
    'Request changed. Reconfirm answers.',
    '补充要求已修改，请重新确认答案。',
  ],
  review: ['Entwurf prüfen', 'Check draft', '检查草稿'],
  human: [
    'Geprüften Entwurf übernehmen',
    'Accept checked draft',
    '采用已检查的草稿',
  ],
  ready: [
    'Prüfung bestanden. Vergleiche die Auswahl vor der Übernahme.',
    'Check passed. Compare your choices before accepting.',
    '检查通过。采用前请核对选择。',
  ],
  busy: ['Prüfung läuft …', 'Checking …', '正在检查…'],
  legacy: ['Alles freigeben', 'Confirm all', '全部确认'],
  failed: [
    'Prüfung fehlgeschlagen. Die Auswahl ist erhalten. Bitte erneut versuchen.',
    'Check failed. Your choices are retained. Try again.',
    '检查失败。已保留选择，请重试。',
  ],
  pending: [
    'Bitte die offenen Zeilen bestätigen oder ablehnen.',
    'Confirm or reject the pending items.',
    '请确认或拒绝待处理项。',
  ],
  missing: [
    'Bitte zuerst einen Vorschlag auswählen und bestätigen.',
    'Select and confirm a suggestion first.',
    '请先选择并确认建议。',
  ],
  unresolved: [
    'Abgelehnt. Bitte eine andere Lösung wählen.',
    'Rejected. Choose another solution.',
    '已拒绝，请选择其他方案。',
  ],
  retry: [
    'Offene Punkte erneut prüfen.',
    'Recheck outstanding items.',
    '请重新检查待处理项。',
  ],
  done: [
    'Auswahl in den Entwurf übernommen. Noch nicht gespeichert oder aktiviert.',
    'Selection applied to draft. Not saved or activated.',
    '已应用到草稿，尚未保存或启用。',
  ],
  dictate: ['Diktieren', 'Dictate', '听写'],
  keyboard: [
    'Starte das Diktat deiner Tastatur und prüfe anschließend den Text.',
    'Start keyboard dictation and then check the text.',
    '请启动键盘听写，然后检查文字。',
  ],
  blocked: [
    'Prüfung derzeit gesperrt. Bitte Zugriff und aktuellen Stand prüfen.',
    'Checking unavailable. Verify access and current version.',
    '暂时无法检查，请核对权限和当前版本。',
  ],
  conflict: ['Konflikt', 'Conflict', '冲突'],
  proposal: ['Vorschlag', 'Suggestion', '建议'],
  alternative: ['Alternative', 'Alternative', '其他选项'],
  unavailable: [
    'Auswahl nicht mehr verfügbar.',
    'Selection no longer available.',
    '选项已不可用。',
  ],
  impact: [
    'Treffer, Kosten und Wissensstand werden hier nicht ermittelt. Es werden keine neuen Rechte erteilt.',
    'Matches, cost and knowledge versions are not calculated here. No new permissions are granted.',
    '此处不计算匹配项、成本和知识版本，也不会授予新权限。',
  ],
  scope: [
    'Nur bestätigte Antworten werden übernommen. Offene Prüfpunkte bleiben bestehen.',
    'Only confirmed answers are applied. Pending findings remain open.',
    '仅采用已确认的答案。待处理问题仍然保留。',
  ],
  assignment: [
    'Bitte den Wunsch zuerst einem konkreten Feld zuordnen. Eine Textnotiz richtet keinen Filter ein.',
    'Map the request to a specific field first. A text note cannot configure a filter.',
    '请先将要求对应到具体字段。文字备注不能配置筛选。',
  ],
} as const;
export function guidedText(language = 'de') {
  const index = language.startsWith('zh')
    ? 2
    : language.startsWith('de')
      ? 0
      : 1;
  return (key: keyof typeof lines) => lines[key][index];
}
