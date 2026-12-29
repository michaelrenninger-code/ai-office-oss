import fileUi from '../extensions/nocobase-file-component-ui/locales/zh-CN.js';
import type { AppResource } from './en-US.js';
import { crmZh } from './crm/index.js';
import systemZhCN from './system/zh-CN.js';

const zhCN: AppResource = {
  // The template's own copy; see `./en-US.ts`.
  ...systemZhCN,
  ...fileUi,
  officePageFeedback: {
    access: '请联系管理员获取此页面的访问权限。',
    retry: '请尝试重新打开此页面。',
  },
  roleOrigins: {
    title: '角色来源',
    loading: '正在加载角色分配…',
    error: '无法加载角色分配。',
    retry: '重试',
    empty: '未分配角色。',
    default: '默认角色',
    direct: '直接分配',
    everyone: '所有已登录用户',
    team: '继承自团队 {{id}}',
    inherited: '继承自 {{type}} · {{id}}',
  },
  crmViews: {
nextAction:'下一步',
late:'已逾期',
planned:'已计划',
none:'没有待办任务',
lastTouch:'最近联系',

    saved: '此浏览器中的我的视图',
    name: '视图名称',
    up: '上移',
    down: '下移',
    reset: '默认',
    from: '到期开始日',
    to: '到期结束日',
    unavailable: '存储不可用',
  },
  officeSecurity: {
    sampleConfirmationBlocked:
      '请在团队与权限中检查业务档案。确认样例需要团队或所有者身份，以及附件、读表、邮件正文、改表和审批权限。',
    title: '生效的服务器配置',
    checked: '配置读取时间 {{time}}',
    loading: '正在读取服务器配置…',
    failed: '无法读取服务器配置。',
    passwordLogin: '密码登录',
    selfRegistration: '自助注册',
    passwordReset: '密码重置',
    sessions: '会话存储',
    audit: '审计日志',
    technicalLogs: '技术日志',
    enabled: '已启用',
    disabled: '已禁用',
    database: '数据库',
    notConfigured: '尚未确认数据库存储',
    auditMissing: '请在 audit.transports 中配置存储目标',
    auditRemote: '在目标端检查保留期限',
    fileDays: '每个文件归档保留 {{days}} 天',
    technicalDays: '{{days}} 天',
    noFileRetention: '尚未确认文件保留期限',
    operationUnverified: '登录、密码重置邮件、日志写入和保留期限需要单独验证。',
  },
  settings: {
    ...systemZhCN.settings,
    // The CRM's own settings category (client/pages/settings/routes.ts);
    // the built-in ones are titled by @nocobase/app-client.
    categories: { business: '业务配置' },
    // The Users list's description (the list is a copy ejected from the Users plugin,
    // client/overrides/@nocobase/app-plugin-users/pages/users/users.tsx, its other
    // wording the plugin's): it says what a new account starts with.
    usersDescription:
      '管理账户、角色及登录会话。新账户默认选中成员角色，可替换或移除；没有角色的账户仅保留账户基础功能。',
  },
  // Application change: the in-app notification plugin's inbox page names
  // its views for what the CRM shows in them, its notifications and the AI's
  // suggestions waiting on the reader (client/pages/inbox.tsx), as the copy
  // of its block the CRM kept until template 2.0.0-beta.7 did.
  overrides: {
    '@nocobase/app-plugin-agents': {
      skills: {
        importVersion: "更新技能（ZIP）",
        delete: "删除技能",
        versions: { description: "后续智能体运行只使用最新版本。导入 ZIP 会更新此技能，而不是创建新技能；旧版本仍可比较、导出或恢复。" },
      },
    },
    '@nocobase/app-plugin-mail': {
      workspace: {
        advanced: '更多筛选与已保存搜索',
        office_sender: '发件人',
        office_recipient: '收件人、抄送或密送',
        office_subject: '主题',
        office_fromDay: '开始日期（本地时间）',
        office_toDay: '结束日期（本地时间）',
        office_attachment: '附件',
        office_newest: '最新优先',
        office_filters: '筛选',
        office_any: '全部',
        office_close: '关闭',
        office_results: '显示结果',
        office_order: '排序',
        office_label: '标签',
        office_status: '状态',
        office_yes: '有附件',
        office_no: '无附件',
        office_oldest: '最早优先',
        office_read: '已读',
        office_unread: '未读',
        office_starred: '已加星标',
        applySearch: '应用',
        clearSearch: '清空搜索',
        saveSearch: '保存搜索',
        deleteSearch: '删除搜索',
        searchName: '搜索名称',
        storageError: '存储不可用',
        syncAll: "同步",
        incrementalRefresh: "同步",
        search: "搜索姓名、地址或主题",
        participant: "精确参与者筛选（可选）",
        participantHint: "完整邮箱地址或 @domain · 发件人/收件人/抄送",
        participantInvalid: "搜索部分文字请使用普通搜索；此处输入完整邮箱地址或 @domain。",
      },
    },
    '@nocobase/app-plugin-notification-in-app': {
      inbox: {
        views: { all: '通知', todo: 'AI 建议' },
        readAll: '将通知标记为已读',
      },
    },
  },
  crm: crmZh,
  'navigation.brandHome': 'AI OFFICE 首页',
  'navigation.brandApps': 'NocoBase 应用',
  app: { ...systemZhCN.app, title: 'AI OFFICE' },
  // The account menu's Appearance entry (appearance-menu.tsx); the template
  // renamed its own entry Theme in 1.0.0-beta.92.
  appearance: { ...systemZhCN.appearance, title: '外观', dark: "深棕色", black: "黑色" },
  flowDiagram: {
    ...systemZhCN.flowDiagram,
    empty: '没有可显示的状态。',
    loading: '正在排布流程图…',
    failed: '无法排布这个流程图。',
    nodeHelp: '按回车或空格选中一个状态。',
    edgeHelp: '按回车或空格选中一个转换。',
  },
  loginActivity: {
    heading: '从一条线索，到一笔成交。',
    description:
      'AI 销售团队跟进每条线索和商机，备好每次见面和每个审批，由你拍板。',
    phases: { lead: '线索', deal: '商机', won: '成交' },
    participants: {
      rep: '王小芳',
      leadAgent: 'AI 线索跟进',
      prepAgent: 'AI 任务准备',
      dealAgent: 'AI 商机跟进',
      approvalAgent: 'AI 审批辅助',
      manager: '李明',
      customer: '周晓',
    },
    capabilities: {
      capture: 'AI 录入',
      followUp: 'AI 跟进',
      pipeline: '商机管道',
      prep: '任务准备',
      mail: '邮件',
      approval: '审批',
    },
    timeline: '动态',
    lead: {
      kind: '线索',
      title: '周晓 / 星海物流',
      need: '车队调度，200 辆车 · 来自邮件',
      grade: 'A 级',
    },
    deal: {
      kind: '商机',
      title: '车队调度平台（企业版）',
      company: '星海物流',
      amount: '¥320,000',
      owner: '王小芳',
      won: '赢单',
    },
    leadStatuses: { new: '新线索', working: '跟进中', converted: '已转化' },
    stages: {
      qualification: '需求确认',
      proposal: '方案报价',
      negotiation: '商务谈判',
      won: '赢单',
    },
    steps: {
      captured: { who: 'AI', what: '从一封邮件整理出这条线索' },
      leadFollowUp: { who: 'AI 跟进', what: 'A 级，今天 15:00 致电' },
      converted: { who: '王小芳', what: '把线索转化成商机' },
      prepared: { who: 'AI', what: '备好明天的演示，用客户自己的线路' },
      replied: { who: '周晓', what: '付款能否按开票后 60 天？' },
      dealFollowUp: {
        who: 'AI 跟进',
        what: '推进到商务谈判，60 天账期需要审批',
      },
      reviewed: { who: 'AI 审批建议', what: '有条件批准' },
      approved: { who: '李明', what: '批准了 60 天账期' },
      won: { who: '王小芳', what: '盖章合同已回签' },
    },
  },
  listToolbar: {
    filters: '筛选',
    filtersApplied: '筛选（已选 {{count}} 项）',
    removeFilter: '移除「{{name}}」筛选',
    clear: '清除筛选',
    keyword: '关键词',
    noMatches: '没有匹配项',
    searchPeople: '搜索人员',
  },
  navigation: {
    ...systemZhCN.navigation,
    home: '工作台',
    prospecting: '潜客开发',
    officeFlows: '流程与聊天',
    profilePreview: '工作配置',
    assignmentPreview: '待分配邮件',
  },
};

export default zhCN;
