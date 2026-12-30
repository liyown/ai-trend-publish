import type React from "react";
import {
  Cable,
  CalendarDays,
  FileArchive,
  Fingerprint,
  Gauge,
  LayoutTemplate,
  ListChecks,
  ListTodo,
  Newspaper,
  LibraryBig,
  PackageOpen,
  PenLine,
  RadioTower,
  Settings,
} from "lucide-react";

export type DashboardRoute =
  | "/workspace"
  | "/automations"
  | "/identities"
  | "/knowledge"
  | "/sources"
  | "/content-plans"
  | "/publishing"
  | "/publishing/styles"
  | "/publishing/templates"
  | "/calendar"
  | "/jobs"
  | "/library"
  | "/connections"
  | "/settings";

export type NavItem = {
  to: DashboardRoute;
  label: string;
  description: string;
  detail: string;
  icon: React.ComponentType<{ className?: string }>;
  activePrefixes?: readonly string[];
};

export type NavDomain = {
  id: "today" | "content" | "publish" | "records" | "system";
  label: string;
  shortLabel: string;
  description: string;
  intent: string;
  icon: React.ComponentType<{ className?: string }>;
  items: readonly NavItem[];
};

export const navDomains = [
  {
    id: "today",
    label: "工作台",
    shortLabel: "台",
    description: "当前行动",
    intent: "开始内容任务。",
    icon: Gauge,
    items: [
      {
        to: "/automations",
        label: "任务",
        description: "内容与发布编排",
        detail: "选择内容方案、发布账号和触发方式。",
        icon: ListTodo,
      },
      {
        to: "/workspace",
        label: "今天",
        description: "下一步行动",
        detail: "查看准备度和最近运行。",
        icon: Gauge,
      },
    ],
  },
  {
    id: "content",
    label: "内容准备",
    shortLabel: "内容",
    description: "身份、素材与预设",
    intent: "维护稳定内容输入。",
    icon: Newspaper,
    items: [
      {
        to: "/identities",
        label: "内容身份",
        description: "定位与语气",
        detail: "维护定位、受众、语气和表达边界。",
        icon: Fingerprint,
      },
      {
        to: "/knowledge",
        label: "知识库",
        description: "参考资料",
        detail: "上传并维护内容生产所需的长期参考材料。",
        icon: LibraryBig,
      },
      {
        to: "/sources",
        label: "数据源",
        description: "追踪源与信号",
        detail: "维护独立可复用的 RSS、站点监控、榜单、频道与 Webhook 数据源。",
        icon: Newspaper,
      },
      {
        to: "/content-plans",
        label: "内容方案",
        description: "内容策略与工具",
        detail: "组合内容策略、身份、知识库、授权工具和发布配置。",
        icon: ListChecks,
      },
    ],
  },
  {
    id: "publish",
    label: "发布",
    shortLabel: "发布",
    description: "账号与目标",
    intent: "管理渠道和扇出关系。",
    icon: RadioTower,
    items: [
      {
        to: "/publishing",
        label: "发布账号",
        description: "身份 + 账号",
        detail: "维护渠道、接入方式与账号凭证。",
        icon: RadioTower,
      },
      {
        to: "/calendar",
        label: "内容日历",
        description: "排期与审批",
        detail: "查看月度排期、自动化触发与待审批的发布计划。",
        icon: CalendarDays,
      },
      {
        to: "/publishing/styles",
        label: "写作风格",
        description: "平台语感与结构",
        detail: "维护内置与自定义写作风格，在发布阶段按目标平台受控改写并保留证据引用。",
        icon: PenLine,
      },
      {
        to: "/publishing/templates",
        label: "排版模板",
        description: "渠道视觉布局",
        detail: "按渠道维护不可变排版模板版本与发布视觉规则。",
        icon: LayoutTemplate,
      },
    ],
  },
  {
    id: "records",
    label: "记录",
    shortLabel: "记录",
    description: "任务与成品",
    intent: "查看可靠执行和内容资产。",
    icon: PackageOpen,
    items: [
      {
        to: "/jobs",
        label: "运行记录",
        description: "执行状态与检查点",
        detail: "查看每次运行的状态、失败原因与恢复操作。",
        icon: PackageOpen,
      },
      {
        to: "/library",
        label: "内容包",
        description: "成品与发布",
        detail: "查看渠道无关的内容包并发布。",
        icon: FileArchive,
      },
    ],
  },
  {
    id: "system",
    label: "设置",
    shortLabel: "设置",
    description: "连接与架构",
    intent: "维护外部能力和扩展。",
    icon: Settings,
    items: [
      {
        to: "/connections",
        label: "连接",
        description: "外部服务能力",
        detail: "维护模型、图片、通知和渠道 API 连接。",
        icon: Cable,
      },
      {
        to: "/settings",
        label: "运行架构",
        description: "扩展注册",
        detail: "查看 Agent 策略、工具和渠道发布类型。",
        icon: Settings,
      },
    ],
  },
] as const satisfies readonly NavDomain[];

export const navItems: NavItem[] = navDomains.flatMap((domain) => [...domain.items]);

export function activeNavigation(pathname: string): { domain: NavDomain; item: NavItem } {
  const item =
    navItems
      .flatMap((candidate) =>
        [candidate.to, ...(candidate.activePrefixes ?? [])].map((prefix) => ({
          candidate,
          prefix,
        })),
      )
      .filter(
        ({ prefix }) =>
          pathname === prefix || pathname.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`),
      )
      .sort((left, right) => right.prefix.length - left.prefix.length)[0]?.candidate ?? navItems[0];
  const domain =
    navDomains.find((candidate) => candidate.items.some((value) => value.to === item.to)) ??
    navDomains[0];
  return { domain, item };
}
