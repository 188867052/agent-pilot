import { describe, expect, it } from "vitest";
import { Avatar } from "./avatar";
import { PriorityBadge, TypeBadge } from "./badges";
import GlobalStatusStats, { StatIcon } from "./global-status-stats";
import { RelativeTime } from "./relative-time";

const REACT_MEMO = Symbol.for("react.memo");

/** AP-309：列表 / 看板高频叶子组件用 React.memo 包一层，父组件重渲染时 props 未变则跳过。 */
describe("AP-309 前端叶子组件 memo 化", () => {
  it("Avatar / RelativeTime / TypeBadge / PriorityBadge 均为 memo 包装组件", () => {
    for (const component of [Avatar, RelativeTime, TypeBadge, PriorityBadge]) {
      expect((component as unknown as { $$typeof: symbol }).$$typeof).toBe(REACT_MEMO);
    }
  });

  it("AP-315：顶栏状态统计与 StatIcon 已 memo 化", () => {
    for (const component of [GlobalStatusStats, StatIcon]) {
      expect((component as unknown as { $$typeof: symbol }).$$typeof).toBe(REACT_MEMO);
    }
  });
});
