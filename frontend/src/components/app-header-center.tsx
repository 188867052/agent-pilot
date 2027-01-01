import type { ReactNode } from "react";
import { isNavVisible, useNavVisibility } from "../lib/nav-visibility";
import GlobalStatusStats from "./global-status-stats";

/** AP-291：顶栏中部统一分组——视图导航在左、状态统计在右紧邻排列，整组在屏幕水平居中。 */
export default function AppHeaderCenter({ children }: { children?: ReactNode }) {
  const visibility = useNavVisibility();
  return (
    <div className="app-header-center">
      {children}
      {isNavVisible(visibility, "global:stats") ? <GlobalStatusStats /> : null}
    </div>
  );
}
