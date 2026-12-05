import { expect, test } from "vitest";
import { TWITTER_API_IO_APP_REFERRAL_URL, TWITTER_API_IO_BENEFITS } from "./twitterapi-sponsor.tsx";

test("in-app twitterapi.io referral link uses required share code and UTM params", () => {
  expect(TWITTER_API_IO_APP_REFERRAL_URL).toBe(
    "https://twitterapi.io/?ref=0uos0u4v&utm_source=ai_trend_publish_app&utm_medium=config_badge&utm_campaign=ai_trend_publish",
  );
});

test("in-app twitterapi.io sponsor benefits copy matches exact figures", () => {
  expect(TWITTER_API_IO_BENEFITS).toEqual([
    "新用户免费 $0.10 启动额度 = 10,000 credits，约 660 条推文，免信用卡，机器人验证后即得。",
    "通过推荐链接注册的用户，首次充值额外 +10% credits，31 天内有效。",
  ]);
});
