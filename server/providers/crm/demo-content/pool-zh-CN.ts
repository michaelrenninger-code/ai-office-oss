import type { DemoLead } from './types.js';

// The dataset's third round of leads (pool-en-US.ts tells the same story in
// English, the same people in the same order): the lead pool's. Two new
// leads nobody has been given yet, two the daily recall took back to the
// pool after they went quiet, and two quiet long enough that their owners
// were warned this morning they go back tomorrow (populateDemo).
export const zhPool: { readonly leads: readonly DemoLead[] } = {
  leads: [
    {
      name: 'Demo Person 147',
      mailbox: 'tang.siyu',
      company: 'Demo Company 19',
      message:
        '官网留言：\n\n您好，我在Demo Company 19华南区的售后服务中心。我们的工程师负责医院设备的安装、预防性维护和维修，现在上门安排靠表格和工作群。\n\n希望把工程师上门、备件和服务报告放进一套系统，每家医院的服务记录随时能查。能否安排人介绍一下？大约 40 名工程师会用。',
      companyDescription:
        'Demo Company 19总部在深圳，是知名的医疗器械企业，产品涵盖生命信息与支持、体外诊断和医学影像，销往多个国家。\n\nDemo Person 147在华南区售后服务中心，负责安排约 40 名工程师在医院的安装、维护和维修。',
      address: 'Demo address, Test City',
    },
    {
      name: 'Demo Person 148',
      mailbox: 'han.zixuan',
      company: 'Demo Prospect 101',
      message:
        '下载了差旅管理白皮书，留言希望联系。\n\n他在Demo Prospect 101商旅业务的客户上线团队：新企业客户的合同、差旅政策和审批人都靠人工配置，上线进度记在一张共享表里。想了解能不能把客户上线做成带任务和提醒的流程。',
      companyDescription:
        'Demo Prospect 101集团总部在上海，是知名的在线旅行服务公司，业务包括酒店、机票、火车票和企业商旅。\n\nDemo Person 148在商旅业务，负责新企业客户的上线、差旅政策和审批人配置。',
      address: 'Demo address, Test City',
    },
    {
      name: 'Demo Person 149',
      mailbox: 'xu.jiayi',
      company: 'Demo Company 18',
      message:
        '展会到访：Demo Company 18一个区域项目交付团队的项目协调员，关注安装项目和验收管理。\n\n她的团队同时跑几十个安装项目，每个都有现场勘查、合作方的安装人员和最后的客户验收，资料靠邮件来回传。拿了资料，希望约个电话。',
      companyDescription:
        'Demo Company 18总部在杭州，是知名的视频监控和物联网产品企业，项目遍布国内外。\n\nDemo Person 149在区域项目交付团队做项目协调，负责现场勘查、合作方安装和客户验收。',
      address: 'Demo address, Test City',
    },
    {
      name: 'Demo Person 150',
      mailbox: 'liang.haoran',
      company: 'Demo Prospect 102',
      message:
        '搜索商户签约工具时找到我们，填了联系表单。\n\n他在Demo Prospect 102一个城市的商户拓展团队，商户拜访、合同和商户提交的资料由每个销售自己记，经理每周要的数据靠人工汇总。想看演示，但说预算要明年才能定。',
      companyDescription:
        'Demo Prospect 102总部在北京，是知名的本地生活服务平台，业务包括外卖、到店餐饮、酒店和旅游。\n\nDemo Person 150在城市商户拓展团队，希望把商户拜访、合同和资料放到一处。',
      address: 'Demo address, Test City',
    },
    {
      name: 'Demo Person 151',
      mailbox: 'shen.yaqi',
      company: 'Demo Prospect 103',
      message:
        '合作伙伴介绍：Demo Prospect 103一个经销商支持团队的 IT 负责人。\n\n团队帮经销商处理展厅系统、培训和各种问题，问题从电话、邮件和工作群进来，哪些还没解决没人说得清。她想要一个面向经销商的服务台，最好经销商能在门户里看到自己提的问题。',
      companyDescription:
        'Demo Prospect 103总部在深圳，是知名的新能源汽车和电池企业。\n\nDemo Person 151是经销商支持团队的 IT 负责人，团队为经销商提供展厅系统、培训和问题处理。',
      address: 'Demo address, Test City',
    },
    {
      name: 'Demo Person 152',
      mailbox: 'cheng.liwei',
      company: 'Demo Prospect 104',
      message:
        '电话拓展：联系上Demo Prospect 104深圳一家分行的运营小组负责人。\n\n小组用表格管理分行的设施、负责维护的外包单位和巡检记录。他对搬到线上有兴趣，但要先问清楚行里信息科技部门允许怎么部署。',
      companyDescription:
        'Demo Prospect 104总部在深圳，是知名的商业银行，分行遍布全国。\n\nDemo Person 152负责一家分行的运营小组，管理分行设施、维护外包单位和巡检。',
      address: 'Demo address, Test City',
    },
  ],
};
