import {
  ContentStrategyId,
  DefaultContentStrategyId,
  type ContentStrategyDefinition,
} from "@trendpublish/contracts";

export interface ContentStrategy {
  definition: ContentStrategyDefinition;
  titleRules: string[];
  writingStandards: string[];
}

export const CONTENT_STRATEGIES: readonly ContentStrategy[] = [
  {
    definition: {
      id: ContentStrategyId.DailyBrief,
      name: "每日资讯解读",
      description: "从当天材料提炼变化、影响和行动建议，适合稳定日更。",
      titleRange: { minLength: 8, maxLength: 40 },
    },
    titleRules: ["突出核心变化和读者影响", "避免夸张、悬念和泛泛速递"],
    writingStandards: ["区分已知事实与编辑判断", "优先说明影响、限制和下一步"],
  },
  {
    definition: {
      id: ContentStrategyId.DeepAnalysis,
      name: "深度分析",
      description: "围绕一个主题形成完整论点、背景、影响与边界。",
      titleRange: { minLength: 10, maxLength: 46 },
    },
    titleRules: ["标题表达明确判断", "避免把推测写成结论"],
    writingStandards: ["论点、证据和结论保持一致", "说明反例、限制和适用范围"],
  },
  {
    definition: {
      id: ContentStrategyId.PracticalGuide,
      name: "实用指南",
      description: "把主题整理成可执行步骤、注意事项与适用条件。",
      titleRange: { minLength: 8, maxLength: 42 },
    },
    titleRules: ["明确读者能完成什么", "避免空泛的大全和终极指南"],
    writingStandards: ["步骤可以直接执行", "明确前置条件、风险和失败处理"],
  },
];

export function resolveContentStrategy(strategyId: string | undefined): ContentStrategy {
  const id = strategyId ?? DefaultContentStrategyId;
  return (
    CONTENT_STRATEGIES.find((strategy) => strategy.definition.id === id) ?? CONTENT_STRATEGIES[0]!
  );
}
