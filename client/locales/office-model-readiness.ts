import type { OfficeModelReadiness } from '../../server/providers/crm/office-model-readiness.js';

type Reason = Extract<OfficeModelReadiness, { status: 'blocked' }>['reason'];
const de = {
  disconnected: 'Modell nicht verbunden',
  manual: 'Du kannst die Angaben weiterhin von Hand bearbeiten.',
  title: 'Modellverbindung für diesen Auftrag',
  description:
    'Prüft die vorhandene Konfiguration für einen persönlichen Textvorschlag aus CRM-Daten.',
  select: 'Zuerst einen manuellen Textvorschlag öffnen.',
  check: 'Modellbereitschaft prüfen',
  checking: 'Modellbereitschaft wird geprüft …',
  denied: 'Anmeldung und persönliche Berechtigung unter Einstellungen prüfen.',
  configured: 'Konfiguration geprüft',
  blocked: 'Klärung erforderlich',
  checkedAt: 'Prüfzeit',
  region: 'Region laut Serverrichtlinie',
  price: 'Preisversion',
  data: 'Datenarten',
  dataValue: 'CRM und Text',
  tools: 'Werkzeuge',
  toolsValue: 'Keine Werkzeuge für diesen Textvorschlag',
  budget: 'Budget',
  budgetValue:
    'Zum Prüfzeitpunkt innerhalb der Freigabe. Die Reservierung erfolgt bei einem späteren Start.',
  provider: 'Reale Anbieterprüfung steht aus',
  providerHelp:
    'Die Konfigurationsprüfung löst keinen Modellaufruf aus. Ob Anbieter, Zugang und Region im Betrieb wie vorgesehen funktionieren, separat prüfen. Für Mail, Kalender und Dateien gelten eigene Verbindungen und Freigaben.',
  servicesLink: 'Modelldienste öffnen',
  reasons: {
    runUnavailable:
      'Den eigenen manuellen Textvorschlag mit seiner aktuellen Fassung erneut öffnen.',
    modelGrant:
      'Die Modell- und Preisfreigabe für diese Person, den Mandanten und das Fachprofil prüfen lassen.',
    destinationPolicy:
      'Die Serverrichtlinie muss Modell, Anbieter, Region und CRM-Text für diesen manuellen Auftrag eindeutig zuordnen.',
    inputSize:
      'Die Eingabe für den geöffneten Textvorschlag kürzen und erneut prüfen.',
    budgetCheck:
      'Preisversion und Budgetgrenzen prüfen lassen. Eine laufende Abrechnung zuerst klären.',
    servicesUnavailable:
      'Die native KI-Modellverwaltung in der Servereinrichtung prüfen lassen.',
    modelUnavailable:
      'Das freigegebene Chatmodell und den aktivierten Dienst abgleichen. Auch den Widerruf in der Serverkonfiguration prüfen.',
    connectionUnavailable:
      'Anbieter, gespeichertes Ziel und erforderlichen Schlüssel im nativen Modelldienst prüfen lassen.',
    metadataUnavailable:
      'Region und Preisversion in der Serverrichtlinie als kurze Bezeichnungen hinterlegen.',
    changed:
      'Die Datenbasis, Freigabe oder Verbindung hat sich während der Prüfung geändert. Erneut prüfen.',
    unavailable:
      'Die Prüfung konnte nicht abgeschlossen werden. Erneut prüfen.',
  } satisfies Record<Reason, string>,
};
const en: typeof de = {
  disconnected: 'Model not connected',
  manual: 'You can still edit the details manually.',
  title: 'Model connection for this task',
  description:
    'Check the existing configuration for a personal text proposal based on CRM data.',
  select: 'Open a manual text proposal first.',
  check: 'Check model readiness',
  checking: 'Checking model readiness…',
  denied: 'Check your sign-in and personal settings permission.',
  configured: 'Configuration checked',
  blocked: 'Action required',
  checkedAt: 'Checked at',
  region: 'Region declared in server policy',
  price: 'Price version',
  data: 'Data types',
  dataValue: 'CRM and text',
  tools: 'Tools',
  toolsValue: 'No tools for this text proposal',
  budget: 'Budget',
  budgetValue:
    'Within the approved limits at the time of check. The budget is reserved if the task is started later.',
  provider: 'Live provider verification is pending',
  providerHelp:
    'The configuration check makes no model call. Verify the provider, connection and region separately in operation. Mail, calendar and files have their own connections and grants.',
  servicesLink: 'Open model services',
  reasons: {
    runUnavailable:
      'Reopen your own manual text proposal at its current revision.',
    modelGrant:
      'Ask an administrator to check the model and pricing grant for this person, mandate and profile.',
    destinationPolicy:
      'Check the server policy for an unambiguous model, provider, region and CRM text mapping for this manual task.',
    inputSize: 'Shorten the input for the open proposal and check again.',
    budgetCheck:
      'Check the price version and budget limits. Reconcile any pending charge first.',
    servicesUnavailable:
      'Ask an administrator to check the native model management setup on the server.',
    modelUnavailable:
      'Check that the approved chat model is offered by the enabled service. Check revocation in the server configuration as well.',
    connectionUnavailable:
      'Check the provider, saved destination and required credential in the native model service.',
    metadataUnavailable:
      'Use short region and price version labels in the server policy.',
    changed:
      'The underlying data, grant or connection changed during the check. Check again.',
    unavailable: 'The check could not be completed. Check again.',
  },
};
const zh: typeof de = {
  disconnected: '模型未连接',
  manual: '你仍然可以手动编辑详细信息。',
  title: '此任务的模型连接',
  description: '检查基于 CRM 数据的个人文本建议所用的现有配置。',
  select: '请先打开一项手动文本建议。',
  check: '检查模型准备情况',
  checking: '正在检查模型准备情况…',
  denied: '请检查登录状态和个人设置权限。',
  configured: '已检查配置',
  blocked: '需要处理',
  checkedAt: '检查时间',
  region: '服务器策略声明的地区',
  price: '价格版本',
  data: '数据类型',
  dataValue: 'CRM 和文本',
  tools: '工具',
  toolsValue: '此文本建议不使用工具',
  budget: '预算',
  budgetValue: '检查时符合已批准的限额。以后启动任务时才预留预算。',
  provider: '服务商的实际运行验证待完成',
  providerHelp:
    '配置检查不会调用模型。请另行验证实际运行中的服务商、连接和地区。邮件、日历和文件使用各自的连接和权限。',
  servicesLink: '打开模型服务',
  reasons: {
    runUnavailable: '请重新打开您自己的手动文本建议的当前版本。',
    modelGrant: '请管理员检查此人员、业务委托和配置对应的模型及价格授权。',
    destinationPolicy:
      '请检查服务器策略是否为此手动任务明确指定模型、服务商、地区和 CRM 文本。',
    inputSize: '缩短当前建议的输入后重新检查。',
    budgetCheck: '请检查价格版本和预算限额，并先处理尚未结算的费用。',
    servicesUnavailable: '请管理员检查服务器上的原生模型管理配置。',
    modelUnavailable:
      '请确认已启用的服务提供获批的聊天模型，并检查服务器配置中的撤销状态。',
    connectionUnavailable:
      '请在原生模型服务中检查服务商、保存的目标和所需凭据。',
    metadataUnavailable: '请在服务器策略中使用简短的地区和价格版本标签。',
    changed: '检查期间数据、授权或连接发生变化。请重新检查。',
    unavailable: '无法完成检查。请重新检查。',
  },
};

export function officeModelReadinessText(language: string) {
  return language.startsWith('de') ? de : language.startsWith('zh') ? zh : en;
}
