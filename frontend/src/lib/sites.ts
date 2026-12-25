export interface SsoSite {
  label: string;
  description: string;
  url: string;
  mark: string;
  current?: boolean;
}

/** 共用同一套 SSO 登录的站点。Agent Pilot 为当前站点，使用站内路由。 */
export const SSO_SITES: SsoSite[] = [
  {
    label: "Agent Pilot",
    description: "问题与项目管理",
    url: "/",
    mark: "AP",
    current: true
  },
  {
    label: "Quant Hub",
    description: "量化数据工作台",
    url: "http://agentpilot.ink:8080",
    mark: "QF"
  },
  {
    label: "收支账簿",
    description: "收支对账与账目管理",
    url: "http://agentpilot.ink:8081",
    mark: "LG"
  },
  {
    label: "Folio",
    description: "个人文档与知识管理",
    url: "http://agentpilot.ink:8085",
    mark: "FO"
  },
  {
    label: "Workspace",
    description: "定时任务管理（本机服务）",
    url: "http://localhost:8000",
    mark: "WS"
  },
  {
    label: "统一身份认证",
    description: "SSO 登录与管理",
    url: "http://agentpilot.ink:8083",
    mark: "SSO"
  }
];
